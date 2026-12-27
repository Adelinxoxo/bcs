import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { COLLAR_RULES, STOPPED, collarLine } from "@/modules/Eternal";
import type { CollarCommand } from "@/modules/Eternal";
import { DAY, lasted } from "@/utils/Duration";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import { ME, OWNER, STRANGER, command, core, eternal, g, person, rules, hookResult, runHook, sent, watch } from "./world";

const [RULE] = COLLAR_RULES as [string];
const send = (member: number, action: CollarCommand, sender = person(member), witness: number | null = null): Promise<string | null> => (eternal as unknown as {
    onCommand(s: Character, n: number, a: CollarCommand, w: number | null): Promise<string | null>;
}).onCommand(sender, member, action, witness);

/** The warnings in red that came up, and the words that had to be typed. */
let warned: string[], typed: string[];

/** Both in one room, with a third one, and the answer to every question. */
function together(yes: boolean): string[] {
    core.Data.firstRun = false;
    g.ChatRoomCharacter = [g.Player, person(OWNER), person(STRANGER)];
    getChatroomCharacter(OWNER)!.BCSVersion = "0.1.6";
    getChatroomCharacter(STRANGER)!.BCSVersion = null;
    getChatroomCharacter(STRANGER)!.BCSData = null;
    g.ServerPlayerIsInChatRoom = () => true;
    const asked: string[] = [];
    core.askPlayer = (text) => { asked.push(text); return Promise.resolve(yes); };
    warned = [];
    typed = [];
    eternal.confirm = (text) => { warned.push(text); return Promise.resolve(yes); };
    eternal.typeWord = (text, word) => { warned.push(text); typed.push(word); return Promise.resolve(yes); };
    return asked;
}
/** Fresh again, without the way there. */
const bare = (): void => { eternal.Data.collar = null; };
type Listener = (sender: Character, content: object) => void;
/** Starts the module for one test, so it hears what others send. */
function listen(t: TestContext): Record<string, Listener> {
    const listeners: Record<string, Listener> = {};
    (eternal as unknown as { addSyncListener(name: string, run: Listener): void }).addSyncListener = (name, run) => { listeners[name] = run; };
    eternal.Load();
    t.after(() => eternal.Unload());
    return listeners;
}
const tick = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
const ownership = () => (g.Player as { Ownership: { MemberNumber: number; Stage: number } }).Ownership;
const roomHeard = (text: string) => sent.some((m) => JSON.stringify(m).includes(text));

test("the owner locks it, the wearer says yes and types the word, and nobody opens it", async () => {
    const asked = together(true);
    assert.equal(await send(OWNER, "on"), null);
    assert.equal(asked.length, 1);
    assert.match(asked[0]!, /nobody can take it off again.*releases.*in the game.*no time limit.*no witness/s);
    assert.deepEqual(typed, ["FOREVER"]);
    assert.equal(eternal.Collar?.owner, OWNER);
    assert.equal(eternal.Collar.witness, null);
    assert.ok(roomHeard("locks an eternal collar"));
    assert.notEqual(core.resetRefusal(), null);
    assert.equal(rules.peekRuleState(RULE).active, true);
    // Nobody gets at the rule, not even the owner, as long as the collar is on
    for (const member of [ME, STRANGER, OWNER]) {
        assert.equal(command(member, "setActive", RULE, false).ok, false, String(member));
    }
    for (const member of [ME, STRANGER, OWNER]) {
        assert.notEqual(await send(member, "off"), null, String(member));
    }
    assert.match((await send(OWNER, "off"))!, /release them in the game/);
    assert.match((await send(OWNER, "on"))!, /on already/);
    assert.notEqual(eternal.Collar, null);
    assert.equal(rules.peekRuleState(RULE).active, true);
});

test("a collar from before version 0.1.6 stays on just the same", async () => {
    together(true);
    eternal.Data.collar = { owner: OWNER, ownerName: "Owner", since: 5000 };
    assert.deepEqual(eternal.Collar, { owner: OWNER, ownerName: "Owner", since: 5000, witness: null });
    assert.notEqual(await send(OWNER, "off"), null);
    assert.notEqual(eternal.Collar, null);
});

test("stopping at any of the warnings stops all of it, on both sides", async () => {
    // Whoever starts it: at the first and at the last warning nothing is sent
    for (const stopAt of [0, 1]) {
        together(true);
        let step = 0;
        const answer = (): Promise<boolean> => Promise.resolve(step++ !== stopAt);
        eternal.confirm = answer;
        eternal.typeWord = answer;
        assert.equal(await eternal.wish(), STOPPED);
        assert.equal(sent.some((m) => JSON.stringify(m).includes("wish")), false);
    }
    // Whoever is asked: a yes alone is not enough
    const asked = together(true);
    eternal.typeWord = () => Promise.resolve(false);
    assert.equal(await send(OWNER, "on"), "they said no");
    assert.equal(asked.length, 1);
    assert.equal(eternal.Collar, null);
    // A wish that was stopped is no yes
    together(true);
    assert.equal(await send(OWNER, "on"), null);
    assert.equal(warned.length, 1);
});

test("nobody gets into it with a version that has no warnings", async () => {
    const asked = together(true);
    for (const version of [null, "0.1.5"]) {
        getChatroomCharacter(OWNER)!.BCSVersion = version;
        assert.match((await send(OWNER, "on"))!, /too old/);
        assert.match((await eternal.wish())!, /too old/);
    }
    assert.deepEqual([asked, warned], [[], []]);
    const theirs = getChatroomCharacter(STRANGER)!;
    Object.assign(theirs.Character, { Ownership: { MemberNumber: ME, Stage: 1 } });
    theirs.BCSVersion = "0.1.5";
    assert.match((await eternal.offer(theirs))!, /too old/);
    theirs.BCSVersion = "0.1.6";
    assert.equal(await eternal.offer(theirs), null);
    assert.equal(warned.length, 2);
    assert.ok(roomHeard('"action":"on"'));
    assert.match((await eternal.offer(getChatroomCharacter(OWNER)!))!, /not fully collared/);
});

// --- The witness ---

const whisper = (Sender: number, Content: string): boolean => runHook("ChatRoomMessage", [{ Type: "Whisper", Sender, Content }]);

test("a witness is asked last, by whisper without BCS, and their name stays", async (t) => {
    listen(t);
    const asked = together(true);
    const way = send(OWNER, "on", undefined, STRANGER);
    await tick();
    assert.match(asked[0]!, /The witness is M9/);
    assert.equal(eternal.Collar, null, "not before the witness has said yes");
    assert.ok(roomHeard("(!bcs yes)"));
    // Others, and other words, are not for this
    whisper(OWNER, "!bcs yes");
    assert.equal(whisper(STRANGER, "yes"), true);
    await tick();
    assert.equal(eternal.Collar, null);
    assert.equal(whisper(STRANGER, "(!bcs yes)"), false);
    assert.equal(await way, null);
    assert.equal(eternal.Collar!.witness, "M9");
    assert.ok(roomHeard("M9 is the witness"));
    whisper(STRANGER, "!bcs no");
    assert.equal(eternal.Collar!.witness, "M9");
});

test("a no from the witness, or none who fits, means no collar", async (t) => {
    listen(t);
    const asked = together(true);
    for (const [who, why] of [[OWNER, /somebody else/], [ME, /somebody else/], [77, /not in this room/]] as const) {
        assert.match((await send(OWNER, "on", undefined, who))!, why);
        assert.match((await eternal.wish(who))!, why);
    }
    assert.equal(asked.length, 0);
    const way = send(OWNER, "on", undefined, STRANGER);
    await tick();
    assert.equal(await send(OWNER, "on"), "they are still being asked");
    whisper(STRANGER, "!bcs no");
    assert.equal(await way, "the witness said no");
    assert.equal(eternal.Collar, null);
    // And if the owner is gone by then, it does not lock either
    const again = send(OWNER, "on", undefined, STRANGER);
    await tick();
    g.ChatRoomCharacter = [g.Player, person(STRANGER)];
    whisper(STRANGER, "!bcs yes");
    assert.match((await again)!, /owner is not in this room/);
    assert.equal(eternal.Collar, null);
});

test("a witness who does not answer in 2 minutes means no collar", async (t) => {
    together(true);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const way = send(OWNER, "on", undefined, STRANGER);
    await tick();
    t.mock.timers.tick(2 * 60_000);
    assert.equal(await way, "the witness did not answer");
    assert.equal(eternal.Collar, null);
});

test("a wish with a witness is a yes to this witness only", async () => {
    const asked = together(true);
    assert.equal(await eternal.wish(STRANGER), null);
    assert.equal(warned.length, 2);
    assert.ok(roomHeard(`"witness":${STRANGER}`));
    // The owner sends it back without the witness: that is something else
    assert.equal(await send(OWNER, "on"), null);
    assert.equal(asked.length, 1);
});

test("a witness with BCS gets a question on their screen", async (t) => {
    const asked = together(true);
    const listeners = listen(t);
    getChatroomCharacter(STRANGER)!.BCSVersion = "0.1.6";
    const way = send(OWNER, "on", undefined, STRANGER);
    await tick();
    assert.ok(roomHeard("EternalWitness"));
    assert.equal(roomHeard("(!bcs yes)"), false);
    listeners["EternalWitness"]!(person(OWNER), { action: "yes" });
    await tick();
    assert.equal(eternal.Collar, null, "only the witness can say yes");
    listeners["EternalWitness"]!(person(STRANGER), { action: "yes" });
    assert.equal(await way, null);
    assert.equal(eternal.Collar!.witness, "M9");
    // The other way round: the player is the witness
    asked.length = 0;
    listeners["EternalWitness"]!(person(STRANGER), { action: "ask", owner: "Somebody" });
    await tick();
    assert.match(asked[0]!, /witness.*Somebody/s);
    assert.ok(roomHeard('"action":"yes"'));
});

// --- The only way out ---

test("releasing someone with the collar needs both warnings, wherever it starts", async (t) => {
    listen(t);
    together(true);
    const release = (member: number, Action = "Release"): boolean => runHook("ServerSend", ["AccountOwnership", { MemberNumber: member, Action }]);
    const released = (): number => sent.filter((m) => m.event === "AccountOwnership").length;
    assert.equal(release(STRANGER), true, "no collar, no question");
    const theirs = getChatroomCharacter(STRANGER)!;
    theirs.BCSData = { eternal: { collar: { owner: ME, ownerName: "Sub", since: 5 } } };
    assert.equal(release(STRANGER, "Propose"), true);
    assert.equal(release(STRANGER), false);
    await tick();
    assert.deepEqual(typed, ["RELEASE"]);
    assert.equal(released(), 1);
    // Stopped: they stay
    eternal.typeWord = () => Promise.resolve(false);
    assert.equal(release(STRANGER), false);
    await tick();
    assert.equal(released(), 1);
    // Somewhere else: known from the last time they met
    g.ChatRoomCharacter = [g.Player];
    assert.equal(release(STRANGER), true);
    watch.Data.charges = { [STRANGER]: { name: "Them", born: 1, owner: true, eternal: true } };
    assert.equal(release(STRANGER), false);
    await tick();
    assert.match(warned.at(-1)!, /Them wears your eternal collar/);
});

test("no way out in the game either, but the owner can let go", async () => {
    together(true);
    g.CurrentCharacter = null;
    const body = { IsPlayer: () => true };
    const leaves = (push?: boolean): boolean => runHook("CharacterClearOwnership", push === undefined ? [body] : [body, push]);
    assert.equal(leaves(), true);
    await send(OWNER, "on");
    assert.equal(leaves(), false);
    assert.equal(runHook("ChatRoomSendOwnershipRequest", ["Break"]), false);
    assert.equal(hookResult("ManagementCanBeReleasedOnline", [], true), false);
    assert.equal(leaves(false), true, "released by the owner");
});

test("no collar without a yes, on trial, apart, or from anyone but the owner", async () => {
    together(false);
    assert.equal(await send(OWNER, "on"), "they said no");
    together(true);
    assert.notEqual(await send(STRANGER, "on"), null);
    ownership().Stage = 0;
    assert.match((await send(OWNER, "on"))!, /trial/);
    ownership().Stage = 1;
    g.ChatRoomCharacter = [g.Player];
    assert.match((await send(OWNER, "on"))!, /room/);
    assert.equal(eternal.Collar, null);
});

test("released while still thinking: the yes comes too late", async () => {
    together(true);
    core.askPlayer = () => { (g.Player as { Ownership: unknown }).Ownership = null; return Promise.resolve(true); };
    assert.notEqual(await send(OWNER, "on"), null);
    assert.equal(eternal.Collar, null);
});

test("the wearer's own wish needs no second yes, and runs out", async (t) => {
    const asked = together(true);
    assert.equal(await eternal.wish(), null);
    assert.match(warned[0]!, /within 5 minutes, you are not asked again/);
    assert.equal(await send(OWNER, "on"), null);
    assert.deepEqual(asked, []);
    bare();
    // Used up: the next time counts as the owner's own idea
    await send(OWNER, "on");
    assert.equal(asked.length, 1);
    bare();
    assert.equal(await eternal.wish(), null);
    const late = Date.now() + 6 * 60_000;
    t.mock.method(Date, "now", () => late);
    await send(OWNER, "on");
    assert.equal(asked.length, 2);
});

test("a wish reaches only the real owner", async () => {
    const asked = together(true);
    const theirs = (owner: number, stage: number) =>
        Object.assign(person(STRANGER), { Ownership: { MemberNumber: owner, Stage: stage } });
    assert.notEqual(await send(STRANGER, "wish", theirs(OWNER, 1)), null);
    assert.notEqual(await send(STRANGER, "wish", theirs(ME, 0)), null);
    assert.equal(asked.length, 0);
    assert.equal(await send(STRANGER, "wish", theirs(ME, 1)), null);
    assert.equal(asked.length, 1);
    assert.deepEqual(typed, ["FOREVER"]);
    assert.equal(eternal.Collar, null, "the owner does not end up wearing it");
});

test("a release in the game opens it, a hiccup does not", async () => {
    together(true);
    await send(OWNER, "on");
    const before = ownership();
    (g.Player as { Ownership: unknown }).Ownership = null;
    eternal.tick();
    eternal.tick();
    (g.Player as { Ownership: unknown }).Ownership = before;
    eternal.tick();
    assert.notEqual(eternal.Collar, null);
    (g.Player as { Ownership: unknown }).Ownership = null;
    for (let i = 0; i < 3; i++) {
        eternal.tick();
    }
    assert.equal(eternal.Collar, null);
    assert.equal(rules.peekRuleState(RULE).active, false, "free for a new owner");
});

test("every full year is told once, and the profile line counts days", async () => {
    together(true);
    await send(OWNER, "on");
    assert.match(collarLine(eternal.Data)!, /eternal collar of Owner for 1 minute$/);
    g.CurrentTime = (g.CurrentTime as number) + 3 * DAY;
    assert.match(collarLine(eternal.Data)!, /for 3 days$/);
    g.CurrentTime = (g.CurrentTime as number) + 363 * DAY;
    const count = () => sent.filter((m) => JSON.stringify(m).includes("for 1 year")).length;
    eternal.tick();
    eternal.tick();
    assert.equal(count(), 1);
    eternal.Data.onProfile = false;
    assert.equal(collarLine(eternal.Data), null);
});

test("how long it has been on counts from the first minute", () => {
    const at = (y: number, m: number, d: number, h = 12, min = 0): number => new Date(y, m, d, h, min).getTime();
    const start = at(2026, 11, 27);
    for (const [now, text] of [
        [start - 5000, "1 minute"], [start, "1 minute"], [at(2026, 11, 27, 12, 45), "45 minutes"], [at(2026, 11, 27, 13), "1 hour"],
        [at(2026, 11, 28, 11), "23 hours"], [at(2026, 11, 28), "1 day"], [at(2027, 0, 10), "14 days"], [at(2027, 11, 26), "364 days"],
        [at(2027, 11, 27), "1 year"], [at(2027, 11, 28), "1 year and 1 day"], [at(2029, 0, 5), "2 years and 9 days"],
    ] as const) {
        assert.equal(lasted(start, now), text);
    }
    assert.equal(lasted(at(2028, 1, 29), at(2029, 1, 28)), "365 days", "a leap day has its year on the first of March");
});

test("after a no from the owner, or once the collar is off again, the wearer is asked anew", async (t) => {
    const asked = together(true);
    const listeners = listen(t);
    // Somebody else cannot cancel it
    assert.equal(await eternal.wish(), null);
    listeners["EternalNo"]!(person(STRANGER), { reason: "no" });
    assert.equal(await send(OWNER, "on"), null);
    assert.equal(asked.length, 0);
    bare();
    assert.equal(await eternal.wish(), null);
    listeners["EternalNo"]!(person(OWNER), { reason: "they said no" });
    assert.equal(await send(OWNER, "on"), null);
    assert.equal(asked.length, 1);
});
