import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import type { TestContext } from "node:test";
import { OWNER, STRANGER, command, g, openToAll, parent, runHook } from "./world";

// How much a player hears, and the room with them, while rules keep stopping them.

let chat: string[];
let room: string[];
/** When something went into the log: each of these moments saves everything. */
let saves: Set<number>;
let counted: number;

beforeEach(() => {
    chat = [];
    room = [];
    saves = new Set();
    counted = 0;
    g.ServerPlayerIsInChatRoom = () => true;
    g.ChatRoomSendLocal = (html: string) => { chat.push(html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/^BCS: /, "")); };
    g.ServerSend = (_event: string, data: unknown) => { room.push(JSON.stringify(data)); };
    g.SpeechGetOOCRanges = (text: string) => (text.startsWith("(") ? [{ start: 0, length: text.length }] : []);
    g.InventoryGet = () => null;
    (parent.Events as { emit: unknown }).emit = (name: string, data: { times: number }) => {
        if (name === "ruleTriggered") { saves.add(Date.now()); counted += data.times; }
    };
});

const say = (Type: string, Content: string): boolean => runHook("ServerSend", ["ChatRoomChat", { Type, Content, Target: Type === "Whisper" ? STRANGER : undefined }]);
const menu = (buttons: string[]): boolean => {
    g.DialogMenuButton = [];
    return runHook("DialogMenuButtonBuild", [{ ID: 0, IsPlayer: () => true, FocusGroup: { Name: "ItemArms" } }], () => { g.DialogMenuButton = [...buttons]; });
};
/** Everything somebody tries who wants to know what the preset does. */
const TRIES: (() => unknown)[] = [
    () => say("Chat", "hello"), () => say("Emote", "waves"), () => say("Whisper", "help"), () => say("Chat", "(ooc)"),
    () => runHook("ServerSendBeepMessage", [STRANGER, "help"]), () => runHook("ChatRoomFocusCharacter", [{ IsPlayer: () => false, MemberNumber: STRANGER }]),
    () => runHook("CommandExecute", ["/wardrobe"]), () => menu(["Exit", "Remove"]), () => menu(["Exit", "Unlock"]), () => menu(["Exit", "Remote"]),
    () => menu(["Exit", "PickLock"]), () => menu(["Exit", "Lock"]),
];

/** Lets the club's clock run, with everything that waits for it. */
async function pass(t: TestContext, ms: number): Promise<void> {
    await Promise.resolve();
    t.mock.timers.tick(ms);
}

test("ten minutes of trying everything stay readable, and nothing is lost from the count", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
    command(OWNER, "applyPreset", "", { id: "doll" });
    chat = [];
    for (let i = 0; i < 120; i++) {
        TRIES[i % TRIES.length]!();
        await pass(t, 5000);
    }
    await pass(t, 60_000);
    assert.ok(chat.length <= 30, chat.join("\n"));
    assert.ok(room.length <= 15, String(room.length));
    assert.ok(saves.size <= 25, String(saves.size));
    assert.equal(counted, 70);
    assert.equal(chat.filter((line) => line.includes("put it on you")).length, 1, "whose it is, once for the whole preset");
});

test("hammering one thing says it once", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
    command(OWNER, "applyPreset", "", { id: "doll" });
    chat = [];
    for (let i = 0; i < 100; i++) {
        say("Chat", "hello");
        await pass(t, 500);
    }
    assert.equal(chat.length, 1);
    assert.equal(room.length, 1);
});

test("a leash that slips again and again does not fill the room", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
    openToAll();
    command(OWNER, "setActive", "control.leash", true);
    room = [];
    for (let i = 0; i < 20; i++) {
        runHook("ChatRoomCanBeLeashedBy", [STRANGER, { IsPlayer: () => true }]);
        await pass(t, 3000);
    }
    assert.equal(room.filter((line) => line.includes("leash slips")).length, 1);
});

test("the menu of a right click is no way around \"Forbid touching others\", but the owner may be touched", () => {
    command(OWNER, "applyPreset", "", { id: "doll" });
    const other = (member: number): unknown => ({ IsPlayer: () => false, MemberNumber: member });
    for (const what of ["ChatRoomHoldLeash", "ChatRoomKneelStandAssist", "ChatRoomStruggleAssist", "ChatRoomOnlineStruggleInterrupt", "ChatRoomStopLeave"]) {
        assert.equal(runHook(what, [other(STRANGER)]), false, what);
        assert.equal(runHook(what, [other(OWNER)]), true, what);
    }
});
