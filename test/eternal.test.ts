import assert from "node:assert/strict";
import { test } from "node:test";
import { COLLAR_RULES, collarLine } from "@/modules/Eternal";
import type { CollarCommand } from "@/modules/Eternal";
import { DAY, lasted } from "@/utils/Duration";
import { ME, OWNER, STRANGER, command, core, eternal, g, person, rules, hookResult, runHook, sent } from "./world";

const [RULE] = COLLAR_RULES as [string];
const send = (member: number, action: CollarCommand, sender = person(member)): Promise<string | null> => (eternal as unknown as {
    onCommand(s: Character, n: number, a: CollarCommand): Promise<string | null>;
}).onCommand(sender, member, action);

/** Both in one room, and the answer to every question. */
function together(yes: boolean): string[] {
    core.Data.firstRun = false;
    g.ChatRoomCharacter = [g.Player, person(OWNER)];
    g.ServerPlayerIsInChatRoom = () => true;
    const asked: string[] = [];
    core.askPlayer = (text) => { asked.push(text); return Promise.resolve(yes); };
    return asked;
}
const ownership = () => (g.Player as { Ownership: { MemberNumber: number; Stage: number } }).Ownership;
const roomHeard = (text: string) => sent.some((m) => JSON.stringify(m).includes(text));

test("the owner locks it, the wearer says yes once, and only the owner opens it", async () => {
    const asked = together(true);
    assert.equal(await send(OWNER, "on"), null);
    assert.equal(asked.length, 1);
    assert.equal(eternal.Collar?.owner, OWNER);
    assert.ok(roomHeard("locks an eternal collar"));
    assert.notEqual(core.resetRefusal(), null);
    assert.equal(rules.peekRuleState(RULE).active, true);
    // Nobody gets at the rule, not even the owner, as long as the collar is on
    for (const member of [ME, STRANGER, OWNER]) {
        assert.equal(command(member, "setActive", RULE, false).ok, false, String(member));
    }
    assert.notEqual(await send(STRANGER, "off"), null);
    assert.notEqual(await send(ME, "off"), null);
    assert.notEqual(eternal.Collar, null);
    assert.equal(await send(OWNER, "off"), null);
    assert.equal(eternal.Collar, null);
    assert.equal(command(OWNER, "setActive", RULE, false).ok, true);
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
    await send(OWNER, "off");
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
    assert.equal(eternal.wish(), null);
    assert.equal(await send(OWNER, "on"), null);
    assert.deepEqual(asked, []);
    await send(OWNER, "off");
    // Used up: the next time counts as the owner's own idea
    await send(OWNER, "on");
    assert.equal(asked.length, 1);
    await send(OWNER, "off");
    assert.equal(eternal.wish(), null);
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

test("after a no from the owner, or once the collar is off again, the wearer is asked anew", async () => {
    const asked = together(true);
    const listeners: Record<string, (sender: Character, content: object) => void> = {};
    (eternal as unknown as { addSyncListener(name: string, run: (sender: Character, content: object) => void): void })
        .addSyncListener = (name, run) => { listeners[name] = run; };
    eternal.Load();
    try {
        // Somebody else cannot cancel it
        assert.equal(eternal.wish(), null);
        listeners["EternalNo"]!(person(STRANGER), { reason: "no" });
        assert.equal(await send(OWNER, "on"), null);
        assert.equal(asked.length, 0);
        await send(OWNER, "off");
        assert.equal(eternal.wish(), null);
        listeners["EternalNo"]!(person(OWNER), { reason: "they said no" });
        assert.equal(await send(OWNER, "on"), null);
        assert.equal(asked.length, 1);
    } finally {
        eternal.Unload();
    }
});
