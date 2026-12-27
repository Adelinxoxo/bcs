import assert from "node:assert/strict";
import process from "node:process";
import { afterEach, test } from "node:test";
import { DispatchBCSMessage, ListSyncListeners, RemoveSyncListeners } from "@/utils/Messaging";
import type { BCSMessageContent } from "@/utils/Messaging";
import type { ModuleInstance } from "@/system/module/ModuleInstance";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import { dice, settle } from "./dom";
import { SCREENS, WindowFrame, broken, open } from "./window";
import { ME, OWNER, STRANGER, authority, bets, core, g, modules, openToAll, person, strict } from "./world";
import RuleConfig from "@/ui/screens/RuleConfig.vue";
import type Rules from "@/modules/Rules";
import DataSync from "@/modules/DataSync";

const JUNK: unknown[] = [null, undefined, 0, -1, 1e99, Number.NaN, true, "", "x", "<img src=x>", "__proto__", [], [null], [[]], {}, { a: null }, { active: true }, { __proto__: null }];

/** Puts junk in some places of it. */
function spoil(value: unknown, roll: (sides: number) => number, chance: number): unknown {
    if (roll(100) < chance) {
        return structuredClone(JUNK[roll(JUNK.length)]);
    }
    if (Array.isArray(value)) {
        return value.map((entry) => spoil(entry, roll, chance));
    }
    if (typeof value === "object" && value !== null) {
        return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, spoil(entry, roll, chance)]));
    }
    return value;
}

test("somebody whose BCS sends nonsense breaks no page", async () => {
    core.Data.firstRun = false;
    const roll = dice(Number(process.env["CLICKS"] ?? 7));
    const good = structuredClone(getChatroomCharacter(STRANGER)!.BCSData!);
    Object.assign(good, {
        rules: { ...good["rules"], rules: Object.fromEntries((modules["rules"] as unknown as Rules).Definitions.map((d) => [d.id, {
            active: true, enforce: true, log: true, announce: false, settings: structuredClone((modules["rules"] as unknown as Rules).peekRuleState(d.id).settings),
            conditions: { timerEnd: 5 }, addedBy: { member: ME, name: "S" },
        }])), preset: { id: "doll", name: "Doll", rules: {} } },
        curses: { ...good["curses"], slots: { ItemArms: { group: "ItemArms", active: true, items: [{ asset: "Rope", strict: false }], lock: "", allowEmpty: false, conditions: {}, addedBy: { member: ME, name: "S" } } } },
        bets: { dominant: false, ask: true, table: "X", debts: [{ id: "a", winner: ME, winnerName: "S", text: "t", since: 5, until: null, pieces: ["ItemArms:Rope"] }] },
        roles: { ...good["roles"], owners: [ME], mistresses: [5], customRoles: { custom1: { id: "custom1", name: "R", members: [ME], grants: ["rules.edit:a"] } } },
        strict: { strict: { since: 5, by: ME, name: "S", permanent: true }, resetAsked: 5 },
        authority: { ...good["authority"], keys: { member: ME, name: "S", only: false }, ownerOnly: null },
        eternal: { collar: { owner: ME, ownerName: "S", since: 5, witness: "W" } },
        hardcore: { others: false },
    });
    const sync = new (DataSync as unknown as new (p: unknown) => DataSync)((core as unknown as { core: unknown }).core);
    const take = sync as unknown as { onSettingSync(sender: unknown, content: unknown): void; onCategorySync(sender: unknown, content: unknown): void };
    const them = (g.ChatRoomCharacter as unknown[])[1];
    const failed = new Map<string, string>();
    for (let round = 0; round < 60; round++) {
        const bad = spoil(good, roll, 1 + roll(12)) as Record<string, unknown>;
        if (round % 2 === 0) {
            take.onSettingSync(them, { message: "SettingSync", version: "0.2.0", settings: bad });
        } else {
            take.onSettingSync(them, { message: "SettingSync", version: "0.2.0", settings: structuredClone(good) });
            Object.entries(bad ?? {}).forEach(([category, value]) => take.onCategorySync(them, { message: "CategorySync", category, value }));
        }
        const rule = Object.keys(good["rules"]!["rules"] as object)[roll(80)]!;
        const pages: [string, Parameters<typeof open>[0], Record<string, unknown>][] = [["Window", WindowFrame, { member: STRANGER }], ["RuleConfig", RuleConfig, { ruleId: rule, member: STRANGER }],
            ...Object.entries(SCREENS).flatMap(([name, cases]) => cases.map(([component, props]) => [name, component, props] as (typeof pages)[number]))];
        for (const [name, component, props] of pages) {
            if (name === "BetTable" || name === "AddStake") {
                continue;
            }
            broken.length = 0;
            const { close } = open(component, props);
            await settle();
            close();
            for (const error of broken) {
                failed.set(`${name}: ${error.split("\n").slice(0, 3).map((line) => line.trim().replace(/\(?file.*mjs:/, "")).join(" | ")}`, name);
            }
        }
        try {
            bets.tick();
            authority.tick();
        } catch (error) {
            failed.set(`tick: ${String((error as Error).stack).slice(0, 200)}`, "tick");
        }
    }
    broken.length = 0;
    assert.deepEqual([...failed.keys()], []);
});

const RULE = "speech.forbidBeepMessages";
/** One proper message of every kind, to be spoiled. */
const messages = (roll: (sides: number) => number): BCSMessageContent[] => {
    const table = { id: "t", seats: [{ member: STRANGER, name: "S" }, { member: ME, name: "Sub" }], game: "coin", aloud: true, rev: 1,
        stakes: [{ id: "s", by: STRANGER, who: ME, kind: "rules", rules: { [RULE]: {} }, minutes: 5 }] };
    const rule = (action: string, value: unknown, name?: string): Record<string, unknown> => ({ action, rule: RULE, value, name });
    const rules = [rule("setActive", true), rule("setActive", false), rule("setEnforce", false), rule("setOwnerLock", true), rule("setConditions", { timerEnd: Date.now() + 5e6 }),
        rule("setGlobalConditions", { roomType: "public" }), rule("setUseGlobal", true), rule("applyPreset", { id: "doll", name: "Doll", rules: {} }), rule("setSetting", "x", "whitelist")];
    const curse = (action: string, value?: unknown): Record<string, unknown> => ({ action, group: "ItemArms", value, index: 0 });
    return [
        { message: "OnlyMe", value: true }, { message: "OnlyMe", value: false }, { message: "KeysAsk" }, { message: "KeysBack" }, { message: "KeysAnswer", ok: true },
        { message: "ControlAsk" }, { message: "ControlBack" }, { message: "ControlAnswer", ok: true, back: true, reason: "x" },
        ...["ask", "collar", "letOff", "stopAll", "leave", "join", "table", "edit", "note", "agree", "notYet", "think", "secret"].map((action) => ({
            message: "Bet", action, id: "t", table: action === "agree" ? "abc" : table, edit: { add: table.stakes[0] }, text: "x", commit: "x", secret: "x", debt: "d", reason: "r",
        })),
        { message: "CommandInvoke", command: ["say", "kneel", "typeLine", "leash"][roll(4)], argument: "x" }, { message: "CommandInvokeResult", ok: false, reason: "x" },
        { message: "Asked" }, { message: "SaidYes" },
        ...["addCurse", "removeCurse", "setActive", "setAllowEmpty", "setStrict", "removeItem", "addCurrentItem", "addCatalogItem", "setLock", "setConditions"]
            .map((action) => ({ message: "CurseCommand", ...curse(action, [true, "Rope", { timerEnd: Date.now() + 5e6 }][roll(3)]) })),
        { message: "CurseCommandResult", ok: false, reason: "x" },
        { message: "SettingCommand", module: ["authority", "typing", "core", "rules"][roll(4)], name: "rules.edit.role", value: "Public" }, { message: "SettingCommandResult", ok: false },
        { message: "SettingsRequest", module: "typing" }, { message: "SettingsResponse", module: "typing", values: { a: 1 } },
        ...["on", "off", "wish"].map((action) => ({ message: "Eternal", action, witness: OWNER })), { message: "EternalWitness", action: "ask", owner: "x" }, { message: "EternalNo", reason: "x" },
        { message: "LogRequest" }, { message: "LogClear" }, { message: "LogClearResult", ok: false }, { message: "LogAdd", kind: "praise", text: "x" }, { message: "LogAddResult", ok: false },
        { message: "LogResponse", entries: [{ time: 5, message: "x", category: "rule" }] },
        { message: "RelationshipsRequest" }, { message: "RelationshipsResponse", entries: { 5: { nickname: "x", enforce: true } } },
        { message: "RelationshipCommand", action: "set", member: 5, nickname: "x", enforce: true }, { message: "RelationshipCommandResult", ok: false },
        ...["assign", "revoke"].map((action) => ({ message: "RoleCommand", action, role: "owners", member: STRANGER })), { message: "RoleCommandResult", ok: false },
        ...rules.map((command) => ({ message: "RuleCommand", ...command })), { message: "RuleCommandBatch", commands: rules },
        { message: "RuleCommandResult", ok: false, rule: RULE, reason: "x" }, { message: "RuleCommandBatchResult", ok: false, applied: 1, failures: [{ rule: RULE, reason: "x" }] },
        { message: "StatsRequest" }, { message: "StatsResponse", stats: { since: 5, play: 5, states: { a: 5 }, items: {}, rules: {}, counters: {} } }, { message: "StatsReset" }, { message: "StatsResetResult", ok: false },
        ...["on", "off", "permanent", "denyReset"].map((action) => ({ message: "Strict", action })), { message: "StrictAnswer", ok: true, action: "on", strict: { since: 5, by: ME, name: "x" } },
        { message: "Unwatched", minutes: 5, ago: 5 }, { message: "SettingSync", version: "0.2.0", settings: {}, reply: true }, { message: "CategorySync", category: "rules", value: { rules: {} } },
    ];
};

/** Everything BCS keeps, except what people hear and see. */
const kept = (): string => JSON.stringify(Object.values(modules).filter((module) => !["logging"].includes(module.Slug))
    .map((module) => [module.Slug, module.Data]), (key, value: unknown) => (key === "knownMembers" ? undefined : value));

async function throwAt(sender: Character, chance: number, rounds: number, each?: (message: BCSMessageContent) => void): Promise<void> {
    const errors: string[] = [], real = console.error;
    console.error = (...args: unknown[]) => { errors.push(args.map((arg) => (arg instanceof Error ? String(arg.stack).split("\n").slice(0, 4).join(" | ") : String(arg))).join(" ").slice(0, 500)); };
    const unhandled = (error: unknown): void => { errors.push(`unhandled: ${String((error as Error)?.stack).slice(0, 400)}`); };
    process.on("unhandledRejection", unhandled);
    try {
        const roll = dice(Number(process.env["CLICKS"] ?? 7));
        for (let round = 0; round < rounds; round++) {
            for (const message of messages(roll)) {
                const { message: kind, ...rest } = message;
                const bad = { ...(chance === 0 ? rest : spoil(rest, roll, roll(chance)) as object), message: kind };
                DispatchBCSMessage(sender, bad);
                await settle();
                await bets.settled();
                each?.(bad);
            }
        }
    } finally {
        console.error = real;
        process.off("unhandledRejection", unhandled);
    }
    assert.deepEqual([...new Set(errors)], []);
}

/** Everything runs, as in the club; whoever plays says no to every question. */
function start(): void {
    core.Data.firstRun = false;
    modules["data-sync"] = new (DataSync as unknown as new (p: unknown) => ModuleInstance)((core as unknown as { core: unknown }).core);
    authority.Unload();
    for (const module of Object.values(modules)) {
        module.Load();
    }
    core.askPlayer = () => Promise.resolve(false);
    bets.askStart = () => Promise.resolve(false);
    for (const name of GAME) {
        g[name] = () => {};
    }
    Object.assign(g, {
        ServerPlayerIsInChatRoom: () => true, ChatRoomData: { Name: "Room", Admin: [], Private: false }, ChatRoomGenerateChatRoomChatMessage: (Type: string, Content: string) => ({ Type, Content }),
        InventoryWear: () => null, ChatRoomDataIsPrivate: () => false,
    });
}
/** What commands use of the game. */
const GAME = ["ChatRoomCharacterUpdate", "ChatRoomCharacterItemUpdate", "CharacterRefresh", "ServerPlayerAppearanceSync", "InventoryRemove", "ServerBeep", "CharacterLoadCanvas", "PoseSetByItems"];
afterEach(() => {
    for (const module of Object.values(modules)) {
        module.Unload();
        RemoveSyncListeners(module.Slug);
    }
});

test("nothing a stranger sends changes anything on the player", async () => {
    start();
    const heard = new Set(ListSyncListeners().map((listener) => listener.split(": ")[1]!));
    assert.deepEqual([...heard].filter((kind) => !messages(() => 0).some((message) => message.message === kind)), [], "messages this test does not know");
    const them = (g.ChatRoomCharacter as Character[])[1]!;
    // As it is right after the first start
    authority.setSetting("rules.edit.role", "Mistress");
    strict.tick();
    const before = kept();
    for (const chance of [0, 12]) {
        await throwAt(them, chance, chance === 0 ? 1 : 8, (message) => { assert.equal(kept(), before, JSON.stringify(message)); });
    }
});

test("nonsense from people who may do everything breaks nothing", async () => {
    start();
    openToAll();
    const owner = person(OWNER);
    Object.assign(owner, { ID: 9, IsPlayer: () => false, CanInteract: () => true, Appearance: [], Nickname: "", AssetFamily: "Female3DCG" });
    (g.ChatRoomCharacter as Character[]).push(owner);
    for (const [sender, yes] of [[owner, false], [(g.ChatRoomCharacter as Character[])[1]!, true]] as const) {
        core.askPlayer = () => Promise.resolve(yes);
        bets.askStart = () => Promise.resolve(yes);
        await throwAt(sender, 15, 8);
        for (const [name, cases] of Object.entries(SCREENS)) {
            for (const [component, props] of name === "BetTable" || name === "AddStake" ? [] : cases) {
                broken.length = 0;
                const { close } = open(component, props);
                await settle();
                close();
                assert.deepEqual(broken, [], `${name} is broken afterwards`);
            }
        }
    }
});
