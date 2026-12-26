import { test } from "node:test";
import assert from "node:assert/strict";
import { RULE_DEFINITIONS } from "@/rules/index";
import { OWNER, STRANGER, SUMMON, TALK, core, openToAll, person, rules } from "./world";

type Receiver = Record<"onRuleCommand" | "onRuleCommandBatch", (sender: Character, content: unknown) => void>;
const receive = async (kind: keyof Receiver, member: number, content: unknown): Promise<void> => {
    (rules as unknown as Receiver)[kind](person(member), content);
    await new Promise((resolve) => setImmediate(resolve));
};
const doll = { action: "applyPreset", rule: "", value: { id: "doll" } };
const switchOn = (count: number) => RULE_DEFINITIONS.slice(0, count).map((d) => ({ action: "setActive", rule: d.id, value: true }));

/** Answers every question the same way and keeps them. */
function answer(yes: boolean): string[] {
    const asked: string[] = [];
    core.askPlayer = (text) => { asked.push(text); return Promise.resolve(yes); };
    return asked;
}

test("a preset from someone else waits for a yes", async () => {
    openToAll();
    const asked = answer(true);
    await receive("onRuleCommand", STRANGER, doll);
    assert.equal(asked.length, 1);
    assert.match(asked[0]!, /Doll/);
    assert.equal(rules.ActivePreset?.id, "doll");
});

test("a no holds, and the same person cannot keep asking", async () => {
    openToAll();
    const asked = answer(false);
    await receive("onRuleCommand", STRANGER, doll);
    await receive("onRuleCommand", STRANGER, doll);
    await receive("onRuleCommandBatch", STRANGER, { commands: [doll] });
    assert.equal(asked.length, 1);
    assert.equal(rules.ActivePreset, null);
});

test("the owner never has to ask, and nobody does when it is switched off", async () => {
    const asked = answer(false);
    await receive("onRuleCommand", OWNER, doll);
    assert.equal(rules.ActivePreset?.id, "doll");
    rules.applyRulePreset(null);
    openToAll();
    core.setSetting("askPresets", false);
    await receive("onRuleCommand", STRANGER, doll);
    assert.equal(rules.ActivePreset?.id, "doll");
    assert.equal(asked.length, 0);
});

test("many rules at once are asked about, a few are not", async () => {
    openToAll();
    const asked = answer(false);
    await receive("onRuleCommandBatch", STRANGER, { commands: switchOn(4) });
    assert.equal(asked.length, 0);
    assert.equal(rules.peekRuleState(RULE_DEFINITIONS[0]!.id).active, true);
    await receive("onRuleCommandBatch", STRANGER, { commands: switchOn(12) });
    assert.equal(asked.length, 1);
    assert.equal(rules.peekRuleState(RULE_DEFINITIONS[11]!.id).active, false);
});

test("people without permission cannot even make the question appear", async () => {
    const asked = answer(true);
    await receive("onRuleCommand", STRANGER, doll);
    await receive("onRuleCommandBatch", STRANGER, { commands: switchOn(12) });
    assert.equal(asked.length, 0);
    assert.equal(rules.ActivePreset, null);
});

test("a rule's timer ends with the rule", () => {
    rules.setRuleActive(TALK, true);
    rules.setRuleConditions(TALK, { timerEnd: Date.now() + 60_000, timerAction: "deactivate" });
    assert.equal(typeof rules.peekRuleState(TALK).conditions?.timerEnd, "number");
    rules.setRuleActive(TALK, false);
    rules.setRuleActive(TALK, true);
    assert.equal(rules.peekRuleState(TALK).conditions?.timerEnd, undefined);
});

test("a timed rule switches itself off, also while it follows the global conditions; others stay", (t) => {
    t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_800_000_000_000 });
    const listen = rules as unknown as { addSyncListener: () => void };
    listen.addSyncListener = () => {};
    rules.Load();
    for (const id of [TALK, SUMMON]) {
        rules.setRuleActive(id, true);
        rules.setRuleUseGlobal(id, true);
    }
    rules.setRuleConditions(TALK, { timerEnd: Date.now() + 60_000, timerAction: "deactivate" });
    t.mock.timers.tick(50_000);
    assert.equal(rules.peekRuleState(TALK).active, true);
    t.mock.timers.tick(20_000);
    assert.equal(rules.peekRuleState(TALK).active, false);
    assert.equal(rules.peekRuleState(SUMMON).active, true, "no timer, no end");
    rules.Unload();
});

test("the question says when the safeword goes, also for a single rule and a saved preset", async () => {
    openToAll();
    for (const id of ["doll", "complete", "unheard"]) {
        core.askPlayer = () => Promise.resolve(true);
        const asked = answer(true);
        await receive("onRuleCommand", STRANGER, { action: "applyPreset", rule: "", value: { id } });
        assert.match(asked[0]!, /safeword off/, id);
    }
    rules.applyRulePreset(null);
    const asked = answer(true);
    await receive("onRuleCommand", STRANGER, { action: "applyPreset", rule: "", value: { id: "immersive" } });
    await receive("onRuleCommand", STRANGER, { action: "applyPreset", rule: "", value: { id: "own", name: "Mine", rules: { "settings.safeword": {} } } });
    rules.applyRulePreset(null);
    await receive("onRuleCommand", STRANGER, { action: "setActive", rule: "settings.safeword", value: true });
    assert.deepEqual(asked.map((text) => /safeword off/.test(text)), [false, true, true]);
    await receive("onRuleCommand", OWNER, { action: "setActive", rule: "settings.safeword", value: true });
    assert.equal(asked.length, 3, "the owner still never asks");
});
