import assert from "node:assert/strict";
import { test } from "node:test";
import { OWNER, STRANGER, TALK, command, core, g, modules, openToAll, person, rules, sent } from "./world";

/** Whispers to the player as someone without BCS, and returns what comes back. */
async function whisper(member: number, text: string): Promise<string[]> {
    g.ServerPlayerIsInChatRoom = () => true;
    g.ChatRoomCharacter = [person(OWNER), person(STRANGER)];
    const from = sent.length;
    const seen = (modules.commands as unknown as { onWhisper(d: unknown): boolean }).onWhisper({ Type: "Whisper", Content: text, Sender: member });
    assert.equal(seen, true, "never shown, and never left to BCX");
    await new Promise((resolve) => setImmediate(resolve));
    return sent.slice(from).flatMap(({ data }) => {
        const { Content, Target, Dictionary } = data as { Content?: string; Target?: number; Dictionary?: { Text: string }[] };
        if (Content !== "BCSAction") {
            return [];
        }
        assert.equal(Target, member, "only the one who whispered hears it");
        return [Dictionary![0]!.Text];
    });
}

test("the owner whispers a preset on and off, by id or by name", async () => {
    assert.match((await whisper(OWNER, "!bcs doll")).join(), /Doll is on/);
    assert.equal(rules.ActivePreset?.id, "doll");
    assert.match((await whisper(OWNER, "(!bcs Owner's Property)")).join(), /Owner's property is on/);
    assert.equal(rules.ActivePreset?.id, "owned");
    assert.match((await whisper(OWNER, "!bcs OFF")).join(), /Owner's property is off\.$/);
    assert.equal(rules.ActivePreset, null);
    assert.match((await whisper(OWNER, "!bcs off")).join(), /No preset is on/);
});

test("rules from outside the preset stay on, and the answer says so", async () => {
    command(OWNER, "setActive", "speech.faltering", true);
    await whisper(OWNER, "!bcs doll");
    assert.match((await whisper(OWNER, "!bcs off")).join(), /1 other rule is still on/);
    assert.equal(rules.peekRuleState(TALK).active, false);
});

test("a whisper opens no way around permission or the question", async () => {
    let asked = 0;
    core.askPlayer = () => { asked++; return Promise.resolve(false); };
    assert.match((await whisper(STRANGER, "!bcs doll")).join(), /no permission/);
    assert.match((await whisper(STRANGER, "!bcs off")).join(), /no permission/);
    assert.equal(asked, 0);
    openToAll();
    assert.match((await whisper(STRANGER, "!bcs doll")).join(), /gets to choose first.*they said no/);
    assert.match((await whisper(STRANGER, "!bcs doll")).join(), /^Not done|: Not done/);
    assert.equal(asked, 1);
    assert.equal(rules.ActivePreset, null);
    core.askPlayer = () => Promise.resolve(true);
    assert.match((await whisper(OWNER, "!bcs doll")).join(), /Doll is on/);
});

test("saved presets work too, commands go first, nonsense is told", async () => {
    core.Data.rulePresets = [{ id: "own", name: "Kneel", rules: { [TALK]: {} } }, { id: "own", name: "Quiet time", rules: { [TALK]: {} } }];
    assert.match((await whisper(OWNER, "!bcs quiet time")).join(), /Quiet time is on/);
    assert.match((await whisper(OWNER, "!bcs preset kneel")).join(), /Kneel is on/);
    assert.match((await whisper(OWNER, "!bcs blah")).join(), /Unknown command/);
    assert.match((await whisper(OWNER, "!bcs help")).join(), /!bcs doll.*!bcs quiet time.*!bcs off/);
});
