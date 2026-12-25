import assert from "node:assert/strict";
import { test } from "node:test";
import { COMMAND_DEFINITIONS } from "@/system/commands/CommandTypes";
import { rememberTyped } from "@/rules/speechUtils";
import { g, rules, runHook } from "./world";

const muffled = (typed: string): { Type: string; Content: string } => {
    const message = { Type: "Chat", Content: "mmph mmph" };
    rememberTyped(message, typed);
    return message;
};

test("a gag does not make rules about words impossible to follow", () => {
    g.SpeechGetOOCRanges = () => [];
    rules.setRuleActive("speech.mandatoryWords", true);
    rules.setRuleSetting("speech.mandatoryWords", "words", ["miss"]);
    assert.equal(runHook("ServerSend", ["ChatRoomChat", muffled("yes miss")]), true);
    assert.equal(runHook("ServerSend", ["ChatRoomChat", muffled("yes")]), false);
    rules.setRuleActive("speech.mandatoryWords", false);

    rules.setRuleActive("speech.restrainedSpeech", true);
    rules.setRuleSetting("speech.restrainedSpeech", "phrases", ["Yes Miss"]);
    assert.equal(runHook("ServerSend", ["ChatRoomChat", muffled("yes miss.")]), true);
    assert.equal(runHook("ServerSend", ["ChatRoomChat", muffled("no")]), false);
});

test("an order to say something gets through a rule against talking, but not through a gag", () => {
    g.SpeechGetOOCRanges = () => [];
    g.ServerPlayerIsInChatRoom = () => true;
    g.ChatRoomGenerateChatRoomChatMessage = (Type: string) => ({ Type, Content: "mmph" });
    rules.setRuleActive("speech.forbidTalking", true);
    const said: boolean[] = [];
    g.ServerSend = (event: string, data: unknown) => { said.push(runHook("ServerSend", [event, data])); };
    assert.equal(COMMAND_DEFINITIONS.find((d) => d.id === "say")!.execute("hello", "Owner"), true);
    assert.deepEqual(said, [true]);
    assert.equal(runHook("ServerSend", ["ChatRoomChat", { Type: "Chat", Content: "hello" }]), false, "their own words still do not");
});
