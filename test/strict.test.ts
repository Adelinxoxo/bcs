import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY, HOUR, duration } from "@/utils/Duration";
import { OWNER_ABSENT, RESET_OPEN, RESET_WAIT } from "@/modules/Strict";
import type { StrictCommand } from "@/modules/Strict";
import type { SetupPlan } from "@/system/setup/Setups";
import { answeringDocument } from "./dom";
import { ME, OWNER, STRANGER, TALK, authority, command, core, eternal, g, openToAll, parent, person, rules, strict } from "./world";

const later = (ms: number): void => { g.CurrentTime = (g.CurrentTime as number) + ms; };
const send = (member: number, action: StrictCommand): Promise<string | null> => (strict as unknown as {
    onCommand(s: Character, n: number, a: StrictCommand): Promise<string | null>;
}).onCommand(person(member), member, action);

function answer(yes: boolean): string[] {
    core.Data.firstRun = false;
    const asked: string[] = [];
    core.askPlayer = (text) => { asked.push(text); return Promise.resolve(yes); };
    strict.confirm = () => Promise.resolve(yes);
    return asked;
}

test("in strict mode the player changes nothing, while others still can", () => {
    answer(true);
    openToAll();
    command(OWNER, "setActive", TALK, true);
    strict.startMyself();
    for (const def of authority.PermissionDefs) {
        assert.equal(authority.hasPermission(ME, def.id), def.id.endsWith(".view") && def.defaultSelf, def.id);
        assert.equal(authority.hasPermission(OWNER, def.id), true, def.id);
    }
    assert.equal(rules.canEdit(), false);
    assert.equal(command(STRANGER, "setActive", TALK, false).ok, true);
    assert.notEqual(core.setupRefusal("Switch"), null);
    assert.equal(core.applySetup("Switch", {} as SetupPlan), false);
});

test("the player ends their own strict mode after 7 days, but not a permanent one", () => {
    answer(true);
    strict.startMyself();
    later(7 * DAY - HOUR);
    strict.endMyself();
    assert.notEqual(strict.State, null);
    later(HOUR);
    strict.endMyself();
    assert.equal(strict.State, null);
    strict.startMyself();
    strict.makePermanentMyself();
    later(20 * DAY);
    strict.endMyself();
    assert.notEqual(strict.State, null);
    assert.equal(strict.resetStatus().kind, "ask", "there is always a way out");
});

test("others have to ask for strict mode, every time; the owner does not", async () => {
    let asked = answer(false);
    openToAll();
    core.setSetting("askPresets", false);
    assert.equal(await send(STRANGER, "on"), "they said no");
    assert.equal(asked.length, 1);
    assert.equal(strict.State, null);
    asked = answer(true);
    assert.equal(await send(77, "on"), null);
    assert.equal(strict.State?.by, 77);
    assert.notEqual(await send(STRANGER, "off"), null, "not theirs to end");
    assert.equal(await send(77, "permanent"), null);
    assert.equal(asked.length, 2);
    assert.equal(await send(OWNER, "on"), null, "the owner takes it over");
    assert.equal(asked.length, 2);
    assert.notEqual(await send(77, "off"), null, "the owner's strict mode is the owner's");
    later(20 * DAY);
    strict.endMyself();
    assert.equal(strict.State?.by, OWNER);
    assert.equal(await send(OWNER, "off"), null);
    assert.equal(strict.State, null);
});

test("without permission nobody even gets to ask", async () => {
    const asked = answer(true);
    assert.equal(await send(STRANGER, "on"), "no permission");
    assert.equal(asked.length, 0);
});

test("a reset has to wait 24 hours, 7 days in strict mode, and closes again", async () => {
    answer(true);
    const { Ownership } = g.Player as { Ownership: unknown };
    (g.Player as { Ownership: unknown }).Ownership = null;
    assert.equal(strict.resetStatus().kind, "free", "nothing is on, nobody holds them");
    (g.Player as { Ownership: unknown }).Ownership = Ownership;
    command(OWNER, "setActive", TALK, true);
    assert.equal(strict.resetStatus().kind, "ask");
    await strict.reset();
    assert.equal(strict.resetStatus().kind, "waiting");
    later(RESET_WAIT);
    assert.equal(strict.resetStatus().kind, "open");
    await send(OWNER, "on");
    assert.equal(strict.resetStatus().kind, "waiting", "strict mode counts from the same moment");
    later(6 * DAY);
    assert.equal(strict.resetStatus().kind, "open");
    later(RESET_OPEN);
    assert.equal(strict.resetStatus().kind, "ask");
    strict.tick();
    assert.equal(strict.Data.resetAsked, null);
});

test("nothing is wiped before the time, and a no asks for nothing", async () => {
    let wiped = 0;
    core.factoryReset = () => { wiped++; return Promise.resolve(true); };
    answer(false);
    command(OWNER, "setActive", TALK, true);
    await strict.reset();
    assert.equal(strict.Data.resetAsked, null);
    answer(true);
    await strict.reset();
    await strict.reset();
    assert.equal(wiped, 0);
    later(RESET_WAIT);
    await strict.reset();
    assert.equal(wiped, 1);
});

test("only the owner refuses a reset", async () => {
    answer(true);
    openToAll();
    command(OWNER, "setActive", TALK, true);
    await strict.reset();
    assert.notEqual(await send(STRANGER, "denyReset"), null);
    assert.equal(strict.resetStatus().kind, "waiting");
    assert.equal(await send(OWNER, "denyReset"), null);
    assert.equal(strict.resetStatus().kind, "ask");
});

test("an owner who is gone for 30 days no longer keeps the way out shut", async () => {
    answer(true);
    strict.tick();
    await send(OWNER, "on");
    authority.Data.ownerOnly = OWNER;
    assert.equal(strict.resetStatus().kind, "blocked");
    later(OWNER_ABSENT + HOUR);
    assert.deepEqual(strict.resetStatus(), { kind: "ask", wait: 7 * DAY });
    assert.equal(strict.endRefusal(), null);
    g.ChatRoomCharacter = [person(OWNER)];
    strict.tick();
    assert.equal(strict.resetStatus().kind, "blocked", "back again");
    assert.notEqual(strict.endRefusal(), null);
});

test("an eternal collar has no time limit, however long the owner is gone", async () => {
    answer(true);
    openToAll();
    strict.tick();
    let wiped = false;
    Object.assign(parent.Storage, { confirmWipe: () => Promise.resolve(true), wipe: () => { wiped = true; } });
    // Even a reset that was already on its way does not get through
    strict.startMyself();
    await strict.reset();
    assert.equal(strict.resetStatus().kind, "waiting");
    eternal.Data.collar = { owner: OWNER, ownerName: "Owner", since: 5, witness: null };
    for (const gone of [0, OWNER_ABSENT + HOUR, 400 * DAY]) {
        later(gone);
        eternal.tick();
        assert.equal(strict.resetStatus().kind, "blocked", String(gone));
        assert.match(await strict.reset(), /only ends if your owner releases you/);
        assert.equal(await core.factoryReset(), false);
        assert.equal(wiped, false);
        assert.notEqual(core.setupRefusal("Dominant"), null);
        assert.notEqual(eternal.Collar, null);
    }
    // Released in the game: free again
    (g.Player as { Ownership: unknown }).Ownership = null;
    for (let i = 0; i < 3; i++) {
        eternal.tick();
    }
    assert.equal(eternal.Collar, null);
    assert.notEqual(strict.resetStatus().kind, "blocked");
});

test("times read well and never promise too little", () => {
    assert.equal(duration(DAY), "24 hours");
    assert.equal(duration(7 * DAY), "7 days");
    assert.equal(duration(HOUR + 1), "2 hours");
    assert.equal(duration(1), "1 minute");
});

test("the player's own switch asks before it goes on, and says why it does not go off", async () => {
    core.Data.firstRun = false;
    const said: string[] = [];
    // Collects what is asked and answers with yes
    const page = answeringDocument() as { body: { appendChild(node: { textContent: string }): unknown } };
    const show = page.body.appendChild;
    page.body.appendChild = (node) => { said.push(node.textContent); return show.call(page.body, node); };
    g.document = page;
    await strict.flipMyself();
    assert.notEqual(strict.State, null);
    assert.match(said.join(), /at least 7 days/);
    await strict.flipMyself();
    assert.notEqual(strict.State, null, "not before the 7 days are over");
    assert.match(said.join(), /stays on.*7 days/s);
    later(7 * DAY);
    await strict.flipMyself();
    assert.equal(strict.State, null);
});
