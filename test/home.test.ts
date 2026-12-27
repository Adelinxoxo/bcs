import assert from "node:assert/strict";
import { test } from "node:test";
import { onlyAllowed } from "@/rules/RestrainedSpeech";
import { RULE_DEFINITIONS } from "@/rules/index";
import { HARDCORE_RULE } from "@/modules/Core";
import { RULE_PRESETS, presetPayload } from "@/system/rules/RulePresets";
import { RemoteRuleAccess } from "@/system/rules/RuleAccess";
import { describeRule } from "@/system/rules/RuleTypes";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import { ME, OWNER, STRANGER, TALK, authority, command, core, g, openToAll, person, rules, runHook } from "./world";
import { answeringDocument } from "./dom";

const state = (id: string) => rules.peekRuleState(id);
const say = (text: string, Type = "Chat"): boolean => runHook("ServerSend", ["ChatRoomChat", { Type, Content: text }]);

test("a pet says what pets say, as often and as long as it likes, and nothing else", () => {
    g.SpeechGetOOCRanges = () => [];
    rules.applyRulePreset({ id: "pet" });
    for (const fine of ["Woof", "woof woof!", "Meeeooow~", "Grrrr... bark, bark!", "*purr*", "Awoooo"]) {
        assert.equal(say(fine), true, fine);
        assert.equal(say(fine, "Whisper"), true, fine);
    }
    for (const not of ["hello", "woof hello", "Meow, let me go", "w o o f please"]) {
        assert.equal(say(not), false, not);
    }
    assert.equal(state("body.forcedPosition").settings.fullPose, "All fours");
});

test("sentences may follow each other, but no words may slip in between", () => {
    const phrases = ["Yes Miss", "Thank you Miss", "No"];
    assert.equal(onlyAllowed("Yes Miss. Thank you Miss!", phrases), true);
    assert.equal(onlyAllowed("yes, miss", phrases), true);
    assert.equal(onlyAllowed("Yes my Miss", phrases), false);
    assert.equal(onlyAllowed("Miss", phrases), false);
    assert.equal(onlyAllowed("Thank you", phrases), false);
    assert.equal(onlyAllowed("...", phrases), false);
    assert.equal(onlyAllowed("...", ["..."]), true, "exactly what was allowed always works");
});

test("good manners: a polite word gets a sentence through, shouting comes out calm", () => {
    g.SpeechGetOOCRanges = () => [];
    rules.applyRulePreset({ id: "manners" });
    assert.equal(say("give me that"), false);
    assert.equal(say("give me that, please"), true);
    assert.equal(say("Thank you for that"), true);
    assert.equal(say("pleased to meet you"), false, "only the whole word counts");
    for (const id of ["settings.safeword", "speech.forbidEmotes", "chat.forbidLeaving"]) {
        assert.equal(state(id).active, false, id);
    }
});

test("every preset says in a few words what it is, and warns when it takes the safeword", () => {
    for (const preset of RULE_PRESETS) {
        assert.ok(preset.tagline.length > 0 && preset.tagline.length <= 28, preset.id);
        assert.equal(/safeword off/.test(preset.description), "settings.safeword" in preset.rules, preset.id);
    }
});

test("a rule that nobody can break has nothing that could log or announce it, all others do", () => {
    for (const d of RULE_DEFINITIONS) {
        const code = d.load.toString();
        if (d.unbreakable) {
            assert.doesNotMatch(code, /\.trigger(Attempt)?\(/, d.id);
            assert.equal(d.announceAttempt ?? d.announceViolation, undefined, d.id);
        }
    }
    assert.equal(RULE_DEFINITIONS.find((d) => d.id === TALK)!.unbreakable, undefined);
});

test("rule texts are about the person, not about \"the player\"", () => {
    for (const d of RULE_DEFINITIONS) {
        const text = describeRule(d, "Mika $&");
        assert.doesNotMatch(text, /the player/i, d.id);
        assert.match(d.description, /\.$/, d.id);
    }
    assert.match(describeRule(RULE_DEFINITIONS.find((d) => d.id === TALK)!, "Mika $&"), /^Mika \$& cannot/);
});

test("the hardcore switch: both halves at once, only one while somebody is in charge, and a rule keeps it on", async () => {
    g.document = answeringDocument();
    core.Data.firstRun = false;
    assert.equal(core.Hardcore, false);
    await core.flipHardcore();
    assert.deepEqual([core.getSetting("hardcoreSelf"), core.getSetting("hardcoreOthers")], [true, true]);
    await core.flipHardcore();
    assert.deepEqual([core.getSetting("hardcoreSelf"), core.getSetting("hardcoreOthers")], [false, false]);
    // The keys are with somebody who keeps everyone else out
    authority.giveKeys(STRANGER, "Stranger");
    authority.Data.keys = { ...(authority.Data.keys as object), only: true };
    assert.equal(core.isHeld(), true);
    await core.flipHardcore();
    assert.deepEqual([core.getSetting("hardcoreSelf"), core.getSetting("hardcoreOthers")], [true, false]);
    await core.flipHardcore();
    assert.equal(command(OWNER, "setActive", HARDCORE_RULE, true).ok, true);
    assert.equal(core.Hardcore, true);
    await core.flipHardcore();
    assert.equal(core.Hardcore, true, "the player's switch does not lift the rule");
    assert.equal(command(OWNER, "setActive", HARDCORE_RULE, false).ok, true);
    assert.equal(core.Hardcore, false, "and their own choice is back afterwards");
});

test("others put someone in the new presets like in the old ones", () => {
    openToAll();
    assert.equal(command(STRANGER, "applyPreset", "", { id: "pet" }).ok, true);
    assert.equal(rules.ActivePreset?.id, "pet");
    assert.equal(command(STRANGER, "applyPreset", "", { id: "manners" }).ok, true);
    assert.equal(state("speech.restrainedSpeech").active, false);
});

test("what was on before a preset is back as it was when the preset ends", () => {
    rules.setRuleActive("speech.restrainedSpeech", true);
    rules.setRuleSetting("speech.restrainedSpeech", "phrases", ["Yes Miss"]);
    rules.setRuleEnforce("speech.restrainedSpeech", false);
    rules.setRuleActive("rooms.maidRescue", true);
    rules.setRuleActive("other.summon", true);
    rules.applyRulePreset({ id: "pet" });
    assert.notDeepEqual(state("speech.restrainedSpeech").settings.phrases, ["Yes Miss"]);
    rules.applyRulePreset({ id: "pet" });
    rules.setRuleActive("other.summon", false);
    rules.applyRulePreset({ id: "manners" });
    assert.deepEqual([state("speech.restrainedSpeech").active, state("speech.restrainedSpeech").enforce], [true, false]);
    assert.deepEqual(state("speech.restrainedSpeech").settings.phrases, ["Yes Miss"]);
    assert.equal(state("other.summon").active, false, "switched off by hand, it stays off");
    rules.applyRulePreset(null);
    assert.equal(state("rooms.maidRescue").active, true, "through two presets");
    assert.equal(state("speech.restrainedSpeech").active, true);
    assert.equal(state("speech.mandatoryWords").active, false);
    // The next preset does not remember anything of this
    rules.setRuleActive("rooms.maidRescue", false);
    rules.applyRulePreset({ id: "pet" });
    rules.applyRulePreset(null);
    assert.equal(state("rooms.maidRescue").active, false);
});

test("text a rule stopped is back in the chat box, text it only changed is not", () => {
    g.SpeechGetOOCRanges = () => [];
    g.InputEvent = class {};
    const input = { value: "", dispatchEvent: () => true };
    g.document = { ...(g.document as object), getElementById: (id: string) => (id === "InputChat" ? input : null) };
    // The game empties the box either way
    const send = (text: string): string => {
        input.value = text;
        const inner = rules as unknown as { keepStoppedText(send: () => unknown): unknown; noteSent(args: unknown[]): void };
        const args = ["ChatRoomChat", { Type: "Chat", Content: text }];
        inner.keepStoppedText(() => { runHook("ServerSend", args, () => inner.noteSent(args)); input.value = ""; });
        return input.value;
    };
    rules.setRuleActive("speech.forbidShouting", true);
    assert.equal(send("STOP THAT NOW"), "", "it went out, only quieter");
    rules.setRuleActive("speech.mandatoryWords", true);
    rules.setRuleSetting("speech.mandatoryWords", "words", ["miss"]);
    assert.equal(send("stop that now"), "stop that now");
    assert.equal(send("stop that now, miss"), "");
});

test("switching a rule on is told in one line", () => {
    const told: string[] = [];
    g.ChatRoomSendLocal = (text: string) => { told.push(text); };
    const batch = (commands: object[]): void => (rules as unknown as { runCommandBatch(s: Character, n: number, c: object[]): void }).runCommandBatch(person(OWNER), OWNER, commands);
    batch([{ action: "setEnforce", rule: TALK, value: true }, { action: "setActive", rule: TALK, value: true }]);
    assert.equal(state(TALK).active, true);
    batch([{ action: "setActive", rule: TALK, value: false }]);
    batch([{ action: "setEnforce", rule: TALK, value: false }]);
    const lines = told.join("\n");
    assert.match(lines, /switched 1 rule on: /);
    assert.match(lines, /switched 1 rule off: /);
    assert.match(lines, /changed rules: /);
});

test("changes for somebody else that wait for Send survive picking a preset", () => {
    g.ChatRoomCharacter = [g.Player, { ...person(STRANGER), Ownership: { MemberNumber: ME, Name: "Sub", Stage: 1 }, BCS: true }];
    const them = getChatroomCharacter(STRANGER)!;
    them.BCSVersion = "0.2.0";
    them.BCSData = { rules: { rules: {}, preset: null } } as never;
    const access = new RemoteRuleAccess(rules, authority, them);
    const [pet, manners] = ["pet", "manners"].map((id) => RULE_PRESETS.find((p) => p.id === id)!);
    access.setActive(TALK, true);
    access.setActive("body.forcedPosition", true);
    access.applyPreset(pet!);
    assert.equal(access.pendingCount(), 1, "the one the preset does not have");
    assert.equal(access.state(TALK).active, true);
    access.applyPreset(manners!);
    assert.equal(access.pendingCount(), 1);
    (them.BCSData as unknown as { rules: object }).rules = {
        preset: { id: "manners" }, rules: Object.fromEntries(Object.keys(manners!.rules).map((id) => [id, { active: true, enforce: true, settings: {} }])),
    };
    access.applyPreset(manners!);
    assert.equal(access.pendingCount(), 0, "the same preset again undoes everything");
});

test("somebody with an older BCS gets a new preset with all its rules, because they do not know its name", () => {
    openToAll();
    for (const preset of RULE_PRESETS) {
        const known = !["manners", "pet"].includes(preset.id);
        assert.equal("rules" in presetPayload(preset, "0.1.7"), !known, preset.id);
        assert.equal("rules" in presetPayload(preset, "0.2.0"), false);
        assert.equal("rules" in presetPayload(preset), false, "never in the own save");
        assert.equal(command(STRANGER, "applyPreset", "", presetPayload(preset, "0.1.7")).ok, true);
        assert.equal(rules.ActivePreset?.name, preset.name);
        assert.equal(rules.ActivePreset?.id, preset.id, "known by its name again after the update");
        assert.deepEqual(Object.keys(preset.rules).filter((id) => !state(id).active), []);
    }
});
