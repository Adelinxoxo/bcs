import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { ME, OWNER, SUMMON, TALK, beeps, command, g, hookResult, openToAll, rules, runHook } from "./world";

const FREE = "items.freeingSelf", KEYS = "locks.keysSelf", ROOM = "control.roomButtons";
const flush = (): Promise<void> => new Promise((done) => setTimeout(done, 200));
let chat: string[];
let inRoom: boolean;

beforeEach(() => {
    chat = [];
    inRoom = true;
    g.ServerPlayerIsInChatRoom = () => inRoom;
    // As in the game: outside a room there is no chat to write to
    g.ChatRoomSendLocal = (html: string) => { if (inRoom) { chat.push(html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&")); } };
    g.SpeechGetOOCRanges = (text: string) => [{ start: 0, length: text.length }];
    g.InventoryGet = () => null;
});
const talk = (): boolean => runHook("ServerSend", ["ChatRoomChat", { Type: "Chat", Content: "((help)" }]);
/** Opens the menu of an item with these buttons and says which are left. */
function menu(buttons: string[]): string[] {
    g.DialogMenuButton = [];
    runHook("DialogMenuButtonBuild", [{ ID: 0, IsPlayer: () => true, FocusGroup: { Name: "ItemArms" } }], () => { g.DialogMenuButton = buttons; });
    return g.DialogMenuButton as string[];
}

test("the first time a rule stops the player it says which one, whose it is and who can lift it", async () => {
    command(OWNER, "setActive", TALK, true);
    assert.equal(talk(), false);
    await flush();
    assert.match(chat.at(-1)!, /A rule .* It is "Forbid OOC messages": M1 put it on you\./);
    const before = chat.length;
    talk();
    await flush();
    assert.equal(chat.length, before, "not every time");
    const real = Date.now;
    Date.now = () => real() + 200_000;
    talk();
    await flush();
    Date.now = real;
    assert.equal(chat.length, before + 1);
    assert.doesNotMatch(chat.at(-1)!, /put it on you/, "they know that already");
});

test("the way out it names is the real one", () => {
    rules.setRuleActive(TALK, true, { member: ME, name: "Sub" });
    assert.match(rules.reasonFor(TALK), /you put it on yourself\. You can switch it off/);
    command(OWNER, "setOwnerLock", TALK, true);
    assert.match(rules.reasonFor(TALK), /Only your owner can switch it off/);
    assert.match(rules.reasonFor(SUMMON), /yourself/);
});

test("buttons that vanish are explained in one message, and only when they would have been there", async () => {
    command(OWNER, "setActive", FREE, true);
    command(OWNER, "setActive", KEYS, true);
    chat = [];
    assert.deepEqual(menu(["Exit", "Use"]), ["Exit", "Use"]);
    await flush();
    assert.equal(chat.length, 0, "nothing was taken away");
    assert.deepEqual(menu(["Exit", "Remove", "Unlock", "Use"]), ["Exit", "Use"]);
    menu(["Exit", "Remove", "Unlock", "Use"]);
    await flush();
    assert.equal(chat.length, 1);
    assert.match(chat[0]!, /missing because of the rules "Forbid \w[^"]+" and "Forbid [^"]+"/);
    menu(["Exit", "Remove"]);
    await flush();
    assert.equal(chat.length, 1, "not again right away");
});

test("the buttons above the room are explained once until the next login", async () => {
    command(OWNER, "setActive", ROOM, true);
    chat = [];
    const build = (): void => { runHook("ChatRoomMenuBuild", [], () => { g.ChatRoomMenuButtons = ["Exit", "Profile"]; }); };
    g.ChatRoomMenuButtons = [];
    build();
    await flush();
    assert.deepEqual(g.ChatRoomMenuButtons, ["Profile"]);
    const real = Date.now;
    Date.now = () => real() + 3_600_000;
    build();
    await flush();
    Date.now = real;
    assert.equal(chat.length, 1);
});

test("options about owners, lovers and submissives go away with a word, but only if they were there", async () => {
    command(OWNER, "setActive", "protect.disowning", true);
    command(OWNER, "setActive", "protect.newLovers", true);
    chat = [];
    const asked = (there: boolean): boolean[] => [
        hookResult("ChatRoomIsOwnedByPlayer", [], there),
        hookResult("ChatRoomLovershipOptionIs", ["CanOfferBeginDating"], there),
    ];
    assert.deepEqual(asked(false), [false, false]);
    await flush();
    assert.equal(chat.length, 0);
    assert.deepEqual(asked(true), [false, false]);
    assert.equal(hookResult("ChatRoomLovershipOptionIs", ["CanBeginWedding"], true), true, "with the lovers they have");
    await flush();
    assert.equal(chat.length, 1);
});

test("without a chat in sight the message is a pop-up", async () => {
    openToAll();
    command(OWNER, "setActive", TALK, true);
    talk();
    await flush();
    assert.equal(beeps.length, 0, "in the room the chat is enough");
    g.CurrentCharacter = {};
    talk();
    await flush();
    assert.equal(beeps.length, 1, "a menu covers the chat");
    g.CurrentCharacter = null;
    inRoom = false;
    const real = Date.now;
    Date.now = () => real() + 200_000;
    talk();
    await flush();
    Date.now = real;
    assert.equal(beeps.length, 2);
});
