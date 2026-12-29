import { afterEach, beforeEach } from "node:test";
import Authority from "@/modules/Authority";
import Bets from "@/modules/Bets";
import Commands from "@/modules/Commands";
import Core from "@/modules/Core";
import Overlap from "@/modules/Overlap";
import Reports from "@/modules/Reports";
import Roles from "@/modules/Roles";
import Rules from "@/modules/Rules";
import Strict from "@/modules/Strict";
import Watch from "@/modules/Watch";
import Eternal from "@/modules/Eternal";
import type { ModuleInstance } from "@/system/module/ModuleInstance";

// The real modules on a stand-in game: permissions, rules and bets run
// exactly as in the club, only the game around them is missing.

export const ME = 100, OWNER = 1, CO_OWNER = 2, STRANGER = 9;
export const TALK = "speech.forbidOOC", SUMMON = "other.summon";

type Hook = (args: unknown[], next: (args: unknown[]) => unknown) => unknown;
export const g = globalThis as Record<string, unknown>;
let hooks: Record<string, Hook[]>;
/** What the modules and the window get to work with. */
export let parent: {
    Storage: { getModuleData(slug: string, defaults: Record<string, unknown>): Record<string, unknown> };
    SDK: Record<string, unknown>; Events: Record<string, unknown>;
    ModuleManager: { getModule(slug: string): ModuleInstance | undefined; readonly Modules: ModuleInstance[] };
};
export let sent: { event: string; data: { Dictionary?: unknown } }[];
/** Pop-ups, for when the chat is not in sight */
export const beeps: string[] = [];
export let modules: Record<string, ModuleInstance>;
export let rules: Rules, authority: Authority, bets: Bets, core: Core, strict: Strict, watch: Watch, overlap: Overlap, eternal: Eternal;

/** What BCX says about every rule; null = BCX is not there. */
export const bcx: {
    rule: { inEffect: boolean; isEnforced: boolean } | null;
    /** Or a BCX with rules of its own: which are there and on, and which it lets nobody change */
    own: { on: Record<string, boolean>; refuses: string[]; enforced: boolean; answers: boolean } | null;
} = { rule: null, own: null };

const ownBCX = {
    // Like the real one: what it hands out stays up to date
    getRuleState: (id: string) => ({
        get inEffect() { return bcx.own?.on[id] === true; },
        get isEnforced() { return bcx.own?.on[id] === true && bcx.own.enforced; },
        get condition() { return bcx.own?.on[id] === undefined ? undefined : { active: bcx.own.on[id] }; },
    }),
    getCurseInfo: () => null,
    sendQuery: async (_type: string, { conditions, data }: { conditions: string[]; data: { active: boolean } }) => {
        if (!bcx.own!.answers) {
            throw new Error("no answer");
        }
        for (const id of conditions) {
            if (id in bcx.own!.on && !bcx.own!.refuses.includes(id)) {
                bcx.own!.on[id] = data.active;
            }
        }
        return true;
    },
};

export const person = (member: number, canInteract = true) =>
    ({ MemberNumber: member, Name: `M${member}`, CanInteract: () => canInteract }) as unknown as Character;

/** Sends one rule command as `member` and returns whether it was refused. */
export function command(member: number, action: string, rule: string, value: unknown, name?: string): { ok: boolean; reason?: string } {
    return (rules as unknown as {
        applyRemoteCommand(s: Character, n: number, c: unknown): { ok: boolean; reason?: string };
    }).applyRemoteCommand(person(member), member, { action, rule, value, name });
}

export function runHook(name: string, args: unknown[], game: () => void = () => {}): boolean {
    let reached = false;
    const chain = (hooks[name] ?? []).reduceRight<(a: unknown[]) => unknown>(
        (next, hook) => (a) => hook(a, next), () => { reached = true; game(); });
    chain(args);
    return reached;
}

/** What the game gets for an answer when its own would be `answer`. */
export function hookResult<T>(name: string, args: unknown[], answer: T): T {
    return (hooks[name] ?? []).reduceRight<(a: unknown[]) => unknown>((next, hook) => (a) => hook(a, next), () => answer)(args) as T;
}

beforeEach(async () => {
    bcx.rule = null;
    bcx.own = null;
    hooks = {};
    sent = [];
    const data: Record<string, Record<string, unknown>> = {};
    g.window = globalThis;
    g.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    g.Player = {
        MemberNumber: ME, Name: "Sub", Nickname: "", ExtensionSettings: {}, BlackList: [], GhostList: [], WhiteList: [], FriendList: [], Lovership: [],
        Ownership: { MemberNumber: OWNER, Name: "Owner", Stage: 1, Start: 0 },
    };
    g.ChatRoomCharacter = [];
    g.ChatRoomData = null;
    g.ServerPlayerIsInChatRoom = () => false;
    g.ServerPlayerExtensionSettingsSync = () => {};
    g.ServerIsConnected = true;
    g.CurrentTime = 1_800_000_000_000;
    g.LZString = { compressToBase64: (s: string) => s, decompressFromBase64: (s: string) => s };
    g.ServerSend = (event: string, d: { Dictionary?: unknown }) => { sent.push({ event, data: d }); };
    g.ChatRoomSendLocal = () => {};
    g.ChatRoomMessageHandlers = [];
    g.ChatRoomRegisterMessageHandler = (handler: unknown) => { (g.ChatRoomMessageHandlers as unknown[]).push(handler); };
    g.ServerShowBeep = (text: string) => { beeps.push(text); };
    g.CurrentScreen = "ChatRoom";
    g.CurrentCharacter = null;
    beeps.length = 0;
    g.document ??= { addEventListener: () => {}, removeEventListener: () => {}, getElementById: () => null };
    // The game hides data of its own behind a beep's text and has this to read it
    g.FriendListBeepParseMessage = (raw: string) => ({ text: raw.split("\n")[0], metadata: null });
    parent = {
        Storage: {
            getModuleData: (slug: string, defaults: Record<string, unknown>) => (data[slug] ??= structuredClone(defaults)),
        },
        SDK: {
            addHook: (_owner: string, name: string, _priority: number, hook: Hook) => { (hooks[name] ??= []).push(hook); return () => {}; },
            otherMods: () => ["Other 1.2.3"], removeHooks: () => {}, patchFunction: () => {}, bcxInstalled: () => bcx.rule !== null || bcx.own !== null,
            bcxAPI: () => (bcx.own ? ownBCX : { getRuleState: () => bcx.rule }),
        },
        Events: { emit: () => {}, on: () => () => {} },
        ModuleManager: {
            getModule: (slug: string) => modules[slug],
            get Modules() { return Object.values(modules); },
        },
    };
    modules = {};
    for (const Module of [Roles, Authority, Rules, Bets, Eternal, Strict, Watch, Overlap, Reports, Commands, Core]) {
        const module = new (Module as unknown as new (p: unknown) => ModuleInstance)(parent);
        modules[module.Slug] = module;
    }
    // No test ever writes to the real mailbox
    (modules.reports as Reports).mailbox = "";
    rules = modules.rules as Rules;
    authority = modules.authority as Authority;
    bets = modules.bets as Bets;
    core = modules.core as Core;
    strict = modules.strict as Strict;
    watch = modules.watch as Watch;
    overlap = modules.overlap as Overlap;
    eternal = modules.eternal as Eternal;
    for (const module of Object.values(modules)) {
        if (module.Slug !== "core") {
            await module.Init();
        }
        authority.registerPermissions(module.Permissions);
    }
    authority.Load();
});

/** Opens rule editing to everyone, as a submissive's add-on may be. */
export function openToAll(): void {
    authority.setSetting("rules.edit.role", "Public");
}

// Rules that are on keep timers running, which would keep the test program alive
afterEach(() => { rules.Unload(); authority.Unload(); });
