import assert from "node:assert/strict";
import { test } from "node:test";
import { RULE_DEFINITIONS } from "@/rules/index";
import Logging from "@/modules/Logging";
import { OWNER, bcx, authority, command, core, overlap, rules } from "./world";

const RULE = "speech.forbidTalking";

test("a rule is left to BCX only when BCX really blocks", () => {
    assert.equal(command(OWNER, "setActive", RULE, true).ok, true);
    assert.equal(rules.ruleInEffect(RULE), true);
    bcx.rule = { inEffect: true, isEnforced: true };
    assert.equal(rules.ruleInEffect(RULE), false, "BCX has it covered");
    bcx.rule.isEnforced = false;
    assert.equal(rules.ruleInEffect(RULE), true, "BCX only watches");
});

test("nobody gets around their holder with their own BCX", () => {
    assert.equal(command(OWNER, "setActive", RULE, true).ok, true);
    (authority.Data as Record<string, unknown>).ownerOnly = OWNER;
    bcx.rule = { inEffect: true, isEnforced: true };
    assert.equal(rules.ruleInEffect(RULE), true);
});

const TWIN = RULE_DEFINITIONS.find((d) => d.id === RULE)!.bcxEquivalent!;
const OTHER = RULE_DEFINITIONS.find((d) => d.bcxEquivalent && d.id !== RULE)!.bcxEquivalent!;

function bcsLeads(): void {
    bcx.own = { on: { [TWIN]: true, [OTHER]: true }, refuses: [], enforced: true, answers: true };
    core.setSetting("leader", "BCS leads");
}

test("BCS leads: the BCX rule is off exactly as long as the BCS one is on", async () => {
    bcsLeads();
    await overlap.sync();
    assert.deepEqual(bcx.own!.on, { [TWIN]: true, [OTHER]: true }, "nothing is on in BCS yet");
    command(OWNER, "setActive", RULE, true);
    assert.equal(rules.ruleInEffect(RULE), true, "BCS does not wait for BCX");
    await overlap.sync();
    assert.deepEqual(bcx.own!.on, { [TWIN]: false, [OTHER]: true });
    command(OWNER, "setActive", RULE, false);
    await overlap.sync();
    assert.deepEqual(bcx.own!.on, { [TWIN]: true, [OTHER]: true });
});

test("a rule that was already off in BCX is not switched on", async () => {
    bcsLeads();
    bcx.own!.on[TWIN] = false;
    command(OWNER, "setActive", RULE, true);
    await overlap.sync();
    command(OWNER, "setActive", RULE, false);
    await overlap.sync();
    assert.equal(bcx.own!.on[TWIN], false);
});

test("letting BCX lead again, or a reset, gives BCX its rules back", async () => {
    for (const end of [() => { core.setSetting("leader", "BCX leads"); return overlap.sync(); }, () => overlap.giveBack()]) {
        bcsLeads();
        command(OWNER, "setActive", RULE, true);
        await overlap.sync();
        assert.equal(bcx.own!.on[TWIN], false);
        await end();
        assert.equal(bcx.own!.on[TWIN], true);
    }
});

test("BCX keeps what it does not let the player change", async () => {
    bcsLeads();
    bcx.own!.refuses = [TWIN];
    command(OWNER, "setActive", RULE, true);
    await overlap.sync();
    assert.equal(bcx.own!.on[TWIN], true);
    assert.deepEqual(overlap.Data.rules, []);
});

test("no answer from BCX: the rule still comes back later", async () => {
    bcsLeads();
    command(OWNER, "setActive", RULE, true);
    await overlap.sync();
    bcx.own!.answers = false;
    command(OWNER, "setActive", RULE, false);
    await overlap.sync();
    assert.equal(bcx.own!.on[TWIN], false);
    bcx.own!.answers = true;
    await overlap.sync();
    assert.equal(bcx.own!.on[TWIN], true);
});

test("a rule that only records does not switch off one that blocks", async () => {
    bcsLeads();
    command(OWNER, "setActive", RULE, true);
    command(OWNER, "setEnforce", RULE, false);
    assert.equal(rules.peekRuleState(RULE).enforce, false);
    await overlap.sync();
    assert.equal(bcx.own!.on[TWIN], true);
});

const NICK = "control.nickname", NICK_TWIN = "alt_set_nickname";

test("rules that would undo each other never run in both, whoever leads", async () => {
    for (const leader of ["BCX leads", "BCS leads"]) {
        bcx.own = { on: { [NICK_TWIN]: true }, refuses: [NICK_TWIN], enforced: true, answers: true };
        core.setSetting("leader", leader);
        command(OWNER, "setActive", NICK, true);
        command(OWNER, "setOwnerLock", NICK, true);
        await overlap.sync();
        assert.equal(bcx.own.on[NICK_TWIN], true, "BCX said no");
        assert.equal(rules.ruleInEffect(NICK), false, `${leader}: so BCS waits`);
        assert.equal(rules.bcxEquivalentStatus(NICK), "inEffect");
        bcx.own.on[NICK_TWIN] = false;
        assert.equal(rules.ruleInEffect(NICK), true, "and takes over once BCX lets go");
    }
});

test("held by someone: BCS takes over from BCX without the setting, and says so when it cannot", async () => {
    bcx.own = { on: { [TWIN]: true }, refuses: [], enforced: true, answers: true };
    command(OWNER, "setActive", RULE, true);
    await overlap.sync();
    assert.equal(bcx.own.on[TWIN], true, "nobody holds them, BCX leads");
    (authority.Data as Record<string, unknown>).ownerOnly = OWNER;
    await overlap.sync();
    assert.equal(bcx.own.on[TWIN], false);
    bcx.own.on[TWIN] = true;
    assert.equal(rules.bcxEquivalentStatus(RULE), "both");
    assert.equal(rules.ruleInEffect(RULE), true);
});

test("the log follows BCX even when BCX starts after BCS, and only once", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    let there = false;
    const listeners: ((data: unknown) => void)[] = [];
    let saved: Record<string, unknown> | undefined;
    const logging = new (Logging as unknown as new (p: unknown) => Logging)({
        Storage: { getModuleData: (_slug: string, defaults: Record<string, unknown>) => (saved ??= structuredClone(defaults)) },
        SDK: {
            addHook: () => () => {}, removeHooks: () => {},
            bcxInstalled: () => there,
            bcxAPI: () => ({ getRuleState: () => ({ isLogged: true, ruleDefinition: { name: "No talking", triggerTexts: { attempt_log: "x" } } }) }),
            onBCX: (_event: string, listener: (data: unknown) => void) => { listeners.push(listener); return true; },
        },
        Events: { emit: () => {}, on: () => () => {} },
        ModuleManager: { getModule: () => undefined, Modules: [] },
    });
    await logging.Init();
    logging.Load();
    t.mock.timers.tick(30_000);
    assert.equal(listeners.length, 0);
    there = true;
    t.mock.timers.tick(30_000);
    assert.equal(listeners.length, 1);
    listeners[0]!({ rule: "speech_forbid", triggerType: "triggerAttempt" });
    assert.match(JSON.stringify(logging.Entries.at(-1)), /BCX rule \\"No talking\\" blocked an action/);
    logging.Unload();
});
