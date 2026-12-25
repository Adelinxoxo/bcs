import { beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import Authority from "@/modules/Authority";
import Contracts from "@/modules/Contracts";
import Core from "@/modules/Core";
import Punishments from "@/modules/Punishments";
import Roles from "@/modules/Roles";
import Rules from "@/modules/Rules";
import Welding from "@/modules/Welding";
import type { ModuleInstance } from "@/system/module/ModuleInstance";

// The real modules on a stand-in game: permissions, rules and contracts run
// exactly as in the club, only the game around them is missing.

const ME = 100, OWNER = 1, CO_OWNER = 2, STRANGER = 9;
const TALK = "speech.forbidOOC", SUMMON = "other.summon";

type Hook = (args: unknown[], next: (args: unknown[]) => unknown) => unknown;
const g = globalThis as Record<string, unknown>;
let hooks: Record<string, Hook[]>;
let sent: { event: string; data: { Dictionary?: unknown } }[];
let modules: Record<string, ModuleInstance>;
let rules: Rules, authority: Authority, contracts: Contracts, core: Core;

const person = (member: number, canInteract = true) =>
    ({ MemberNumber: member, Name: `M${member}`, CanInteract: () => canInteract }) as unknown as Character;

/** Sends one rule command as `member` and returns whether it was refused. */
function command(member: number, action: string, rule: string, value: unknown, name?: string): { ok: boolean; reason?: string } {
    return (rules as unknown as {
        applyRemoteCommand(s: Character, n: number, c: unknown): { ok: boolean; reason?: string };
    }).applyRemoteCommand(person(member), member, { action, rule, value, name });
}

function runHook(name: string, args: unknown[]): boolean {
    let reached = false;
    const chain = (hooks[name] ?? []).reduceRight<(a: unknown[]) => unknown>(
        (next, hook) => (a) => hook(a, next), () => { reached = true; });
    chain(args);
    return reached;
}

beforeEach(async () => {
    hooks = {};
    sent = [];
    const data: Record<string, Record<string, unknown>> = {};
    g.window = globalThis;
    g.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    g.Player = {
        MemberNumber: ME, Name: "Sub", Nickname: "", BlackList: [], GhostList: [], WhiteList: [], FriendList: [], Lovership: [],
        Ownership: { MemberNumber: OWNER, Name: "Owner", Stage: 1, Start: 0 },
    };
    g.ChatRoomCharacter = [];
    g.ChatRoomData = null;
    g.ServerPlayerIsInChatRoom = () => false;
    g.ServerIsConnected = true;
    g.LZString = { compressToBase64: (s: string) => s, decompressFromBase64: (s: string) => s };
    g.ServerSend = (event: string, d: { Dictionary?: unknown }) => { sent.push({ event, data: d }); };
    g.ChatRoomSendLocal = () => {};
    const parent = {
        Storage: {
            getModuleData: (slug: string, defaults: Record<string, unknown>) => (data[slug] ??= structuredClone(defaults)),
        },
        SDK: {
            addHook: (_owner: string, name: string, _priority: number, hook: Hook) => { (hooks[name] ??= []).push(hook); return () => {}; },
            removeHooks: () => {}, patchFunction: () => {}, bcxInstalled: () => false, bcxAPI: () => null,
        },
        Events: { emit: () => {}, on: () => () => {} },
        ModuleManager: {
            getModule: (slug: string) => modules[slug],
            get Modules() { return Object.values(modules); },
        },
    };
    modules = {};
    for (const Module of [Roles, Authority, Rules, Punishments, Contracts, Welding, Core]) {
        const module = new (Module as unknown as new (p: unknown) => ModuleInstance)(parent);
        modules[module.Slug] = module;
    }
    rules = modules.rules as Rules;
    authority = modules.authority as Authority;
    contracts = modules.contracts as Contracts;
    core = modules.core as Core;
    for (const module of Object.values(modules)) {
        if (module.Slug !== "core") {
            await module.Init();
        }
        authority.registerPermissions(module.Permissions);
    }
    authority.Load();
});

/** Opens rule editing to everyone, as a submissive's add-on may be. */
function openToAll(): void {
    authority.setSetting("rules.edit.role", "Public");
}

test("the owner passes every permission, whatever the settings and lists say", () => {
    const player = g.Player as { BlackList: number[]; GhostList: number[] };
    player.BlackList.push(OWNER);
    player.GhostList.push(OWNER);
    for (const def of authority.PermissionDefs) {
        assert.equal(authority.hasPermission(OWNER, def.id), true, def.id);
    }
    assert.equal(authority.hasPermission(STRANGER, "rules.edit"), false);
});

test("the owner cannot be blacklisted or ghosted; others can, and it lifts with the ownership", () => {
    const player = g.Player as { BlackList: number[]; GhostList: number[]; Ownership: unknown };
    assert.equal(runHook("ChatRoomListUpdate", [player.BlackList, true, OWNER]), false);
    assert.equal(runHook("ChatRoomListUpdate", [player.GhostList, true, OWNER]), false);
    assert.equal(runHook("ChatRoomListUpdate", [player.BlackList, true, STRANGER]), true);
    player.Ownership = null;
    assert.equal(runHook("ChatRoomListUpdate", [player.BlackList, true, OWNER]), true);
});

test("a rule the owner locked refuses everyone else, also with everything open", () => {
    openToAll();
    (modules.roles as Roles).Data.owners = [CO_OWNER];
    assert.equal(command(STRANGER, "setActive", SUMMON, true).ok, true, "open before the lock");
    assert.equal(command(OWNER, "setOwnerLock", SUMMON, true).ok, true);
    for (const member of [STRANGER, CO_OWNER]) {
        assert.equal(command(member, "setActive", SUMMON, false).ok, false);
        assert.equal(command(member, "setEnforce", SUMMON, false).ok, false);
        assert.equal(command(member, "setSetting", SUMMON, "x", "summonText").ok, false);
        assert.equal(command(member, "setConditions", SUMMON, {}).ok, false);
        assert.equal(command(member, "setOwnerLock", SUMMON, false).ok, false, "nobody else unlocks it");
    }
    assert.equal(command(STRANGER, "setActive", TALK, true).ok, true, "other rules stay open");
    assert.equal(rules.peekRuleState(SUMMON).active, true);
});

test("nobody else can lock a rule", () => {
    openToAll();
    assert.equal(command(STRANGER, "setOwnerLock", TALK, true).ok, false);
    assert.equal(rules.isRuleOwnerLocked(TALK), false);
});

test("the owner still changes and unlocks what they locked", () => {
    command(OWNER, "setOwnerLock", TALK, true);
    assert.equal(command(OWNER, "setActive", TALK, true).ok, true);
    assert.equal(rules.peekRuleState(TALK).active, true);
    assert.equal(command(OWNER, "setEnforce", TALK, false).ok, true);
    assert.equal(rules.peekRuleState(TALK).enforce, false);
    command(OWNER, "setOwnerLock", TALK, false);
    assert.equal(rules.isRuleOwnerLocked(TALK), false);
});

test("the wearer cannot get around a lock: directly, by import, by reset or by switching rules off", async () => {
    command(OWNER, "setActive", TALK, true);
    command(OWNER, "setOwnerLock", TALK, true);
    rules.setRuleActive(TALK, false);
    rules.setRuleEnforce(TALK, false);
    assert.equal(rules.setRuleConditions(TALK, {}), false);
    rules.setRuleUseGlobal(TALK, false);
    assert.equal(rules.peekRuleState(TALK).active, true);
    assert.equal(rules.peekRuleState(TALK).enforce, true);
    assert.equal(rules.peekRuleState(TALK).useGlobal, true);
    // an import of a save in which the rule was off
    rules.Data.ownerLocks = [];
    rules.setRuleActive(TALK, false);
    const off = rules.exportCode();
    rules.setRuleActive(TALK, true);
    rules.Data.ownerLocks = [TALK];
    rules.importCode(off);
    assert.equal(rules.peekRuleState(TALK).active, true);
    assert.equal(core.canFactoryReset(), false);
    assert.equal(core.isModuleEnabled("rules"), true);
    core.setSetting("module.rules", false);
    assert.equal(core.isModuleEnabled("rules"), true);
});

test("shared conditions cannot be used to switch a locked rule off", () => {
    openToAll();
    command(OWNER, "setActive", TALK, true);
    command(OWNER, "setOwnerLock", TALK, true);
    assert.equal(command(STRANGER, "setGlobalConditions", "", {}).ok, false);
    assert.equal(rules.setGlobalConditions({}), false);
    assert.equal(command(OWNER, "setGlobalConditions", "", {}).ok, true);
});

test("a contract never stops the owner, and cannot take a locked rule", () => {
    const payload = {
        title: "T", text: "", author: STRANGER, authorName: "S", policy: "author", durationMin: 0,
        rules: { [TALK]: { active: true, enforce: true, log: true, announce: true, useGlobal: true, settings: {} } },
    } as unknown as Parameters<Contracts["sign"]>[0];
    assert.equal(contracts.sign(payload), true);
    assert.equal(command(CO_OWNER, "setActive", TALK, false).ok, false);
    assert.equal(command(OWNER, "setActive", TALK, false).ok, true);
    assert.equal(rules.peekRuleState(TALK).active, false);
    const id = Object.keys(contracts.Signed)[0]!;
    rules.setRuleActive(TALK, true);
    contracts.endContract(id, "released");
    assert.equal(rules.peekRuleState(TALK).active, true, "ending the contract no longer touches the owner's rule");
    command(OWNER, "setOwnerLock", TALK, true);
    assert.match(String(contracts.sign(payload)), /owner has locked/);
});

test("the owner can end anyone's contract", () => {
    contracts.sign({
        title: "T", text: "", author: STRANGER, authorName: "S", policy: "author", durationMin: 0,
        rules: { [TALK]: { active: true, enforce: true, log: true, announce: true, useGlobal: true, settings: {} } },
    } as unknown as Parameters<Contracts["sign"]>[0]);
    const id = Object.keys(contracts.Signed)[0]!;
    const release = (member: number) => (contracts as unknown as { onContractCommand(s: Character, c: unknown): void })
        .onContractCommand(person(member), { action: "release", id });
    release(CO_OWNER);
    assert.ok(contracts.Signed[id]);
    release(OWNER);
    assert.equal(contracts.Signed[id], undefined);
});

test("the Dominant preset and bound hands do not stop the owner", () => {
    core.setSetting("preset", "Dominant");
    assert.equal(command(OWNER, "setActive", TALK, true).ok, true);
    assert.equal(rules.peekRuleState(TALK).active, true);
    core.setSetting("hardcoreOthers", true);
    g.ChatRoomCharacter = [person(OWNER, false), person(STRANGER, false)];
    assert.equal(core.hardcoreSenderBlock(OWNER), null);
    assert.notEqual(core.hardcoreSenderBlock(STRANGER), null);
    (g.Player as { Ownership: unknown }).Ownership = null;
    assert.equal(rules.Preset, "Dominant", "without an owner Dominant refuses rules again");
});

test("locks sleep when the ownership ends", () => {
    command(OWNER, "setOwnerLock", TALK, true);
    (g.Player as { Ownership: unknown }).Ownership = null;
    assert.equal(rules.isRuleOwnerLocked(TALK), false);
    assert.equal(core.canFactoryReset(), true);
    assert.equal(authority.hasPermission(OWNER, "rules.edit"), false);
});

test("a timer the owner set still ends a locked rule", () => {
    command(OWNER, "setActive", TALK, true);
    command(OWNER, "setUseGlobal", TALK, false);
    assert.equal(command(OWNER, "setConditions", TALK, { timerEnd: Date.now() + 60_000 }).ok, true);
    command(OWNER, "setOwnerLock", TALK, true);
    mock.timers.enable({ apis: ["setInterval", "Date"], now: Date.now() });
    try {
        rules.Load();
        mock.timers.tick(30_000);
        assert.equal(rules.peekRuleState(TALK).active, true);
        mock.timers.tick(40_000);
        assert.equal(rules.peekRuleState(TALK).active, false);
        assert.equal(rules.isRuleOwnerLocked(TALK), true, "it stays locked: nobody else may switch it on again");
    } finally {
        rules.Unload();
        mock.timers.reset();
    }
});

test("the owner's summons always count", () => {
    command(OWNER, "setActive", SUMMON, true);
    command(OWNER, "setOwnerLock", SUMMON, true);
    let summoned = false;
    g.ServerPlayerIsInChatRoom = () => { summoned = true; return false; };
    g.ServerBeep = {};
    g.ChatSelectGendersAllowed = () => true;
    const beep = (member: number) => {
        summoned = false;
        try {
            runHook("ServerAccountBeep", [{ MemberNumber: member, MemberName: "x", Message: "summon", ChatRoomName: "R", ChatRoomSpace: "" }]);
        } catch {
            // showing the summons needs the real game; reaching it is what counts
        }
        return summoned;
    };
    (Player as unknown as { GetGenders: () => string[] }).GetGenders = () => ["F"];
    assert.equal(beep(OWNER), true, "no list entry needed");
    assert.equal(beep(STRANGER), false);
});
