import assert from "node:assert/strict";
import { test } from "node:test";
import { OWNER, TALK, command, g, rules, runHook } from "./world";

/** Tries to talk out of character and says whether the room was told. */
function roomHears(): boolean {
    const told: unknown[] = [];
    g.ServerPlayerIsInChatRoom = () => true;
    g.SpeechGetOOCRanges = (text: string) => [{ start: 0, length: text.length }];
    g.ServerSend = (_event: string, data: unknown) => { told.push(data); };
    const sent = runHook("ServerSend", ["ChatRoomChat", { Type: "Chat", Content: "((help)" }]);
    assert.equal(sent, false, "the rule blocks it either way");
    return told.some((d) => JSON.stringify(d).includes("tried to"));
}
const struggles = (content: string): boolean => runHook("ServerSend", ["ChatRoomChat", { Type: "Action", Content: content }]);

test("the room is told about attempts, except in Unheard", () => {
    assert.equal(command(OWNER, "applyPreset", "", { id: "complete" }).ok, true);
    assert.equal(rules.ruleInEffect(TALK), true);
    assert.equal(roomHears(), true);
    assert.equal(struggles("ChatRoomStruggleStart"), true);

    assert.equal(command(OWNER, "applyPreset", "", { id: "unheard" }).ok, true);
    assert.equal(roomHears(), false);
    assert.equal(struggles("ChatRoomStruggleStart"), false);
    assert.equal(struggles("ActionInterruptedRemove"), false);
    assert.equal(struggles("ChatRoomStruggleSuccess"), true, "getting out is still seen");
});
