import { test } from "node:test";
import assert from "node:assert/strict";
import type Roles from "@/modules/Roles";
import { CO_OWNER, ME, OWNER, STRANGER, SUMMON, TALK, authority, command, core, g, modules, openToAll, person, rules, runHook } from "./world";

type Inner = {
    onKeysAsk(s: Character, n: number): Promise<void>;
    onKeysBack(s: Character, n: number): void;
    onOnlyMe(s: Character, n: number, on: boolean): void;
};
const inner = () => authority as unknown as Inner;
const HOLDER = STRANGER, OTHER = 77;

async function ask(yes: boolean): Promise<string[]> {
    const asked: string[] = [];
    core.askPlayer = (text) => { asked.push(text); return Promise.resolve(yes); };
    core.Data.firstRun = false;
    authority.registerPermissions([{ id: "gui.view", label: "", defaultRole: 6, defaultSelf: true }]);
    await inner().onKeysAsk(person(HOLDER), HOLDER);
    return asked;
}

test("keys are always asked for, also with the preset question switched off, and a no is a no", async () => {
    core.setSetting("askPresets", false);
    assert.equal((await ask(false)).length, 1);
    assert.equal(authority.KeyHolder, null);
    assert.equal(command(HOLDER, "setActive", TALK, true).ok, false);
});

test("with the keys someone controls everything but who is in control", async () => {
    await ask(true);
    assert.equal(authority.KeyHolder?.member, HOLDER);
    for (const def of authority.PermissionDefs) {
        const theirs = !["authority.edit", "roles.assign", "roles.revoke", "core.modules"].includes(def.id);
        assert.equal(authority.hasPermission(HOLDER, def.id), theirs, def.id);
    }
    assert.equal(authority.hasPermission(OTHER, "rules.edit"), false);
    assert.equal(authority.hasPermission(ME, "rules.edit"), true, "the player keeps a say until they are locked out");
    assert.notEqual(authority.keysRefusal(), null, "one set of keys");
});

test("they can lock everyone out except the owner, who overrides everything", async () => {
    openToAll();
    (modules.roles as Roles).Data.owners = [CO_OWNER];
    await ask(true);
    inner().onOnlyMe(person(HOLDER), HOLDER, true);
    for (const member of [ME, CO_OWNER, OTHER]) {
        assert.equal(authority.hasPermission(member, "rules.edit"), false, String(member));
    }
    assert.equal(command(HOLDER, "applyPreset", "", { id: "complete" }).ok, true);
    assert.equal(rules.canEdit(), false);
    for (const def of authority.PermissionDefs) {
        assert.equal(authority.hasPermission(OWNER, def.id), true, def.id);
    }
    assert.equal(command(OWNER, "applyPreset", "", null).ok, true);
    assert.equal(rules.ActivePreset, null);
    // Keeping them to yourself as the owner also shuts out whoever has the keys
    command(OWNER, "setOwnerLock", SUMMON, true);
    assert.equal(command(HOLDER, "setActive", SUMMON, true).ok, false);
    inner().onOnlyMe(person(OWNER), OWNER, true);
    assert.equal(authority.hasPermission(HOLDER, "rules.edit"), false);
    inner().onOnlyMe(person(HOLDER), HOLDER, false);
    assert.equal(authority.OwnerOnly, true);
    inner().onKeysBack(person(OWNER), OWNER);
    assert.equal(authority.KeyHolder, null);
});

test("only the holder and the owner end it; the player's ways out are a reset and blocking them", async () => {
    await ask(true);
    inner().onOnlyMe(person(HOLDER), HOLDER, true);
    for (const member of [ME, OTHER, CO_OWNER]) {
        inner().onKeysBack(person(member), member);
        inner().onOnlyMe(person(member), member, false);
    }
    assert.equal(authority.SoleControl, HOLDER);
    assert.equal(core.applySetup("Switch", { who: 0, scope: "everything", self: true, see: 0 }), false);
    assert.equal(core.canFactoryReset(), true);
    runHook("ChatRoomListUpdate", [(g.Player as { BlackList: number[] }).BlackList, true, HOLDER]);
    assert.equal(authority.KeyHolder, null);
    await ask(true);
    inner().onKeysBack(person(HOLDER), HOLDER);
    assert.equal(authority.KeyHolder, null);
    assert.equal(rules.canEdit(), true);
});

test("the owner needs no keys, and nobody gets them while the owner keeps the player to themselves", async () => {
    assert.equal(authority.giveKeys(OWNER, "Owner"), false);
    inner().onOnlyMe(person(OWNER), OWNER, true);
    assert.equal((await ask(true)).length, 0);
    assert.equal(authority.KeyHolder, null);
});
