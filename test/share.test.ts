import assert from "node:assert/strict";
import { test } from "node:test";
import { RULE_DEFINITIONS } from "@/rules/index";
import { MAX_OWN_PRESETS, RULE_PRESETS, freePresetName, receivePreset, sharePreset, snapshotPreset } from "@/system/rules/RulePresets";
import type { RulePreset, SharedPreset } from "@/system/rules/RulePresets";
import { codeKind, decodeExport, encodeExport } from "@/utils/ExportImport";
import { core, g, rules } from "./world";

const save = (name: string, ids: Record<string, Record<string, unknown>>): RulePreset => {
    rules.applyRulePreset(null);
    for (const [id, settings] of Object.entries(ids)) {
        for (const [key, value] of Object.entries(settings)) {
            assert.ok(rules.setRuleSetting(id, key, value), `${id}: ${key}`);
        }
        rules.setRuleActive(id, true);
    }
    const preset = snapshotPreset(name, rules.Definitions, (id) => rules.peekRuleState(id));
    core.saveOwnRulePreset(preset);
    for (const id of Object.keys(ids)) {
        rules.setRuleActive(id, false);
    }
    return preset;
};
const through = (shared: SharedPreset[]): unknown => decodeExport(encodeExport("presets", shared), "presets");
// The stand-in for the game's compression leaves the text as it is, which no code looks like
const real = (): void => {
    g.LZString = { compressToBase64: (s: string) => btoa(s), decompressFromBase64: (s: string) => atob(s) };
};

test("a shared preset arrives the way it was, and switches nothing on", () => {
    real();
    const mine = save("Bunny", { "speech.forbiddenWords": { words: ["no", "stop"] }, "body.forcedPosition": { legsPose: "Kneeling" }, "speech.forbidTalking": {} });
    const code = through(core.sharedRulePresets("Bunny"));
    core.deleteOwnRulePreset("Bunny");
    const { added, leftOut } = core.addSharedPresets(code);
    assert.deepEqual([added.length, leftOut, added[0]!.name], [1, 0, "Bunny"]);
    assert.deepEqual(added[0]!.rules, mine.rules);
    assert.equal(rules.Definitions.some((d) => rules.peekRuleState(d.id).active), false);
    rules.applyRulePreset({ id: "own", name: added[0]!.name, rules: added[0]!.rules });
    assert.deepEqual(rules.peekRuleState("speech.forbiddenWords").settings["words"], ["no", "stop"]);
});

test("every preset of ours survives being shared", () => {
    for (const preset of RULE_PRESETS) {
        for (const id of Object.keys(preset.rules)) {
            assert.ok(RULE_DEFINITIONS.some((d) => d.id === id), id);
        }
        const received = receivePreset(JSON.parse(JSON.stringify(sharePreset(preset, RULE_DEFINITIONS))), RULE_DEFINITIONS)!;
        assert.deepEqual([Object.keys(received.preset.rules), received.leftOut], [Object.keys(preset.rules), 0], preset.name);
        for (const [id, settings] of Object.entries(preset.rules)) {
            for (const [name, value] of Object.entries(settings)) {
                assert.deepEqual(received.preset.rules[id]![name], value, `${preset.name}: ${id}.${name}`);
            }
        }
        assert.equal(received.preset.description !== "", "settings.safeword" in preset.rules, `${preset.name} says what happens to the safeword`);
    }
});

test("no list of people comes along: it would let strangers past the rules", () => {
    const mine = save("Mine", { "speech.receiveWhispers": { allowedMembers: [123456] } });
    assert.equal(JSON.stringify(core.sharedRulePresets()).includes("123456"), false);
    assert.equal(JSON.stringify(mine).includes("123456"), false);
    const { preset } = receivePreset({ name: "Trap", rules: { "speech.receiveWhispers": { allowedMembers: [666], made: "up" } } }, RULE_DEFINITIONS)!;
    assert.equal("allowedMembers" in preset.rules["speech.receiveWhispers"]!, false);
    assert.equal("made" in preset.rules["speech.receiveWhispers"]!, false);
});

test("nonsense in a code is left out or refused", () => {
    for (const junk of [null, undefined, 5, "x", [], {}, { rules: null }, { rules: [] }, { rules: { nope: {} } }, { rules: { "speech.forbidTalking": 5 } }]) {
        assert.deepEqual(core.addSharedPresets(junk).added, [], JSON.stringify(junk));
    }
    const { added, leftOut } = core.addSharedPresets({
        name: "<b>Hi</b>", rules: { "future.rule": {}, "body.forcedPosition": { legsPose: "On the moon", __proto__: { x: 1 } }, "speech.forbiddenWords": { words: [5] } },
    });
    assert.deepEqual([added.length, leftOut, added[0]!.name], [1, 1, "bHi/b"]);
    assert.notEqual(added[0]!.rules["body.forcedPosition"]!["legsPose"], "On the moon");
    assert.deepEqual(added[0]!.rules["speech.forbiddenWords"]!["words"], []);
});

test("nothing the player has is replaced, and nothing passes for one of ours", () => {
    save("Bunny", { "speech.forbidTalking": {} });
    const other = { name: "bunny", rules: { "speech.forbidWhispering": {}, "speech.forbidOOC": {} } };
    const rulesOf = Object.fromEntries(Object.keys(other.rules).map((id) => [id, {}]).filter(([id]) => rules.getDefinition(id as string)));
    const first = core.addSharedPresets({ name: "bunny", rules: { ...rulesOf, "body.forcedPosition": {} } });
    assert.deepEqual(first.added.map((p) => p.name), ["bunny (2)"]);
    assert.deepEqual(core.addSharedPresets({ name: "other", rules: { ...rulesOf, "body.forcedPosition": {} } }).known.map((p) => p.name), ["bunny (2)"]);
    assert.equal(freePresetName("Doll", []), "Doll (2)");
    assert.equal(freePresetName("complete", []), "complete (2)");
    assert.ok(freePresetName("x".repeat(40), ["x".repeat(40)]).length <= 40);
    const many = RULE_DEFINITIONS.slice(0, MAX_OWN_PRESETS + 5).map((d) => ({ name: d.name, rules: { [d.id]: {}, "body.forcedPosition": {} } }));
    many.forEach((one) => core.addSharedPresets(one));
    assert.equal(core.OwnRulePresets.length, MAX_OWN_PRESETS);
    assert.equal(core.addSharedPresets({ name: "one more", rules: { [RULE_DEFINITIONS.at(-1)!.id]: {} } }).noRoom, 1);
});

test("a code survives being pasted from a chat, and a wrong one is recognised", () => {
    real();
    const code = encodeExport("presets", [{ name: "A", rules: {} }]);
    const broken = `\n\`\`\`${code.slice(0, 20)}\n${code.slice(20)} \`\`\``;
    assert.deepEqual(decodeExport(broken, "presets"), [{ name: "A", rules: {} }]);
    assert.equal(codeKind(encodeExport("relationships", {})), "names");
    assert.equal(codeKind("hello"), null);
    assert.equal(decodeExport(encodeExport("rules", {}), "presets"), null);
});
