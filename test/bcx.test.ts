import assert from "node:assert/strict";
import { test } from "node:test";
import { OWNER, bcx, authority, command, rules } from "./world";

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
