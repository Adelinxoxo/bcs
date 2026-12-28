import assert from "node:assert/strict";
import { test } from "node:test";
import { RULE_DEFINITIONS } from "@/rules/index";
import { RULE_PRESETS } from "@/system/rules/RulePresets";
import { unfinished } from "@/system/rules/Unfinished";

const rule = (id: string) => RULE_DEFINITIONS.find((d) => d.id === id)!;

test("rules that do nothing yet say what is missing", () => {
    assert.match(unfinished(rule("speech.forbiddenWords"), {})!, /word/);
    assert.equal(unfinished(rule("speech.forbiddenWords"), { words: ["no"] }), null);
    assert.equal(unfinished(rule("speech.restrainedSpeech"), undefined), null, "it brings sentences along");
    assert.match(unfinished(rule("control.commands"), { commands: [], blockAll: false })!, /command/);
    assert.equal(unfinished(rule("control.commands"), { blockAll: true }), null);
    assert.equal(unfinished(rule("body.forcedPosition"), { legsPose: "Kneel" }), null);
    assert.equal(unfinished(rule("speech.forbidTalking"), {}), null);
});

test("no list that starts empty is forgotten, and presets are complete", () => {
    // Fine without entries: they only name exceptions
    const optional = ["social.forbidBeeps", "other.summon", "speech.receiveWhispers", "social.receiveBeeps"];
    for (const d of RULE_DEFINITIONS) {
        const empty = (d.settings ?? []).some((s) => Array.isArray((s as { default?: unknown }).default) && ((s as { default: unknown[] }).default).length === 0);
        assert.equal(unfinished(d, {}) !== null, (empty && !optional.includes(d.id)) || d.id === "body.forcedPosition", d.id);
    }
    for (const preset of RULE_PRESETS) {
        for (const [id, settings] of Object.entries(preset.rules)) {
            assert.equal(unfinished(rule(id), settings as Record<string, unknown>), null, `${preset.name}: ${id}`);
        }
    }
});
