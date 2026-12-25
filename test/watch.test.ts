import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { MINUTE } from "@/utils/Duration";
import StorageManager from "@/system/StorageManager";
import type { SaveFile } from "@/system/storage/SaveFile";
import { ME, OWNER, STRANGER, TALK, command, core, g, person, runHook, sent, watch } from "./world";

const said = (): string => JSON.stringify(sent.filter((m) => JSON.stringify(m).includes("BCSAction")));
const item = (locked: boolean): Item => ({
    Asset: { Name: "Cuffs", Description: "Cuffs", Group: { Name: "ItemArms" } }, Property: locked ? { LockedBy: "MetalPadlock" } : {},
}) as unknown as Item;

function inRoom(...people: Character[]): void {
    g.ServerPlayerIsInChatRoom = () => true;
    g.ChatRoomCharacter = people;
}

beforeEach(() => {
    core.Data.firstRun = false;
    command(OWNER, "setActive", TALK, true);
});

test("being seen without BCS is told, but a slow start or lost messages are not", () => {
    inRoom(person(OWNER));
    watch.pageOpened = () => Date.now() - 20 * MINUTE;
    watch.onUnwatched(OWNER, 6, 0);
    assert.equal(said(), "[]", "the page was open all along");
    watch.pageOpened = () => Date.now() - MINUTE;
    watch.onUnwatched(STRANGER, 6, 2 * MINUTE);
    watch.onUnwatched(OWNER, 2, 2 * MINUTE);
    assert.equal(said(), "[]", "only from who is in charge, and not for a moment");
    watch.onUnwatched(OWNER, 6, 2 * MINUTE);
    assert.match(said(), /6 minutes without BCS/);
});

test("nobody is accused while nothing is on them", () => {
    inRoom(person(OWNER));
    command(OWNER, "setActive", TALK, false);
    watch.pageOpened = () => Date.now();
    watch.onUnwatched(OWNER, 60, 2 * MINUTE);
    assert.equal(said(), "[]");
});

test("what happened outside a room is told in the next one, once", () => {
    watch.caught("Something.");
    assert.equal(said(), "[]");
    inRoom();
    watch.tick();
    watch.tick();
    assert.equal(said().split("Something.").length, 2);
});

test("a locked item that just vanishes is told; one the game took off is not", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    (watch as unknown as { watchLocks(): void }).watchLocks();
    inRoom();
    const player = g.Player as { Appearance: Item[] };
    const take = (worn: Item): void => {
        player.Appearance = [worn];
        runHook("InventoryRemoveItems", [player, [worn]]);
        player.Appearance = [];
        t.mock.timers.tick(2000);
    };
    take(item(false));
    assert.equal(said(), "[]", "no lock");
    // The game takes it off while someone else's change arrives
    const inner = watch as unknown as { allowed: number };
    inner.allowed++;
    take(item(true));
    inner.allowed--;
    assert.equal(said(), "[]", "someone took it off");
    take(item(true));
    assert.match(said(), /locked Cuffs came off/);
});

test("the owner's BCS counts how long someone is here without BCS, and starts anew when they rejoin", () => {
    const sub = { ...person(50), Ownership: { MemberNumber: ME }, Nickname: "Pet" } as unknown as Character;
    inRoom(sub);
    watch.Data.charges = { 50: { name: "Pet", born: 1 } };
    const missing = (): unknown => (watch.Data.charges as Record<string, { missing?: unknown }>)[50]?.missing;
    const start = Date.now();
    const run = (from: number, minutes: number): void => {
        for (let ms = 0; ms <= minutes * MINUTE; ms += MINUTE / 2) {
            watch.tick(start + from * MINUTE + ms);
        }
    };
    run(0, 4);
    assert.equal(missing(), undefined);
    g.ServerIsConnected = false;
    watch.tick(start + 4.5 * MINUTE);
    g.ServerIsConnected = true;
    run(5, 4);
    assert.equal(missing(), undefined, "our own lost connection starts the count anew");
    run(30, 4);
    assert.equal(missing(), undefined, "so does a computer that slept");
    run(34, 2);
    const first = missing();
    assert.notEqual(first, undefined);
    run(60, 20);
    assert.deepEqual(missing(), first, "a second visit does not push the first one out");
});

// --- The save ---

const SERVER = (): Record<string, string | null> => (g.Player as { ExtensionSettings: Record<string, string | null> }).ExtensionSettings;
let disk: Record<string, string>;

async function start(): Promise<StorageManager> {
    const storage = new StorageManager();
    assert.equal(await storage.init(), true);
    await storage.sync();
    return storage;
}

/** A save of someone under control, on the server and as a copy on this computer. */
async function saved(held = true): Promise<string> {
    disk = {};
    g.localStorage = {
        getItem: (k: string) => disk[k] ?? null, setItem: (k: string, v: string) => { disk[k] = v; }, removeItem: (k: string) => { delete disk[k]; },
    };
    g.LZString = { compressToBase64: (s: string) => btoa(s), decompressFromBase64: (s: string) => { try { return atob(s); } catch { return null; } } };
    g.ServerPlayerExtensionSettingsSync = () => {};
    (g.Player as { ExtensionSettings: unknown }).ExtensionSettings = {};
    const storage = await start();
    const data = storage.getModuleData("strict");
    data.held = held;
    data.born = 7;
    storage.getModuleData("rules").mark = "original";
    await storage.sync();
    return SERVER().BCS!;
}
const mark = (storage: StorageManager): unknown => storage.getModuleData("rules").mark;
function edit(save: string): string {
    const [version, data, seal] = save.split(":");
    const file = JSON.parse(atob(data!)) as SaveFile;
    file.modules.rules = {};
    return `${version}:${btoa(JSON.stringify(file))}:${seal}`;
}

test("a save changed by hand is noticed and put back", async () => {
    const save = await saved();
    SERVER().BCS = edit(save);
    const storage = await start();
    assert.equal(storage.Trouble, "edited");
    assert.equal(mark(storage), "original");
    assert.equal((await start()).Trouble, null, "told once");
});

test("a deleted save comes back from the copy without a question", async () => {
    await saved();
    SERVER().BCS = null;
    const storage = await start();
    assert.equal(storage.Trouble, "missing");
    assert.equal(mark(storage), "original");
});

test("a lost connection or a broken save is no cheating", async () => {
    const old = await saved();
    const storage = await start();
    storage.getModuleData("rules").mark = "newer";
    await storage.sync();
    SERVER().BCS = old;
    let again = await start();
    assert.equal(again.Trouble, null);
    assert.equal(mark(again), "newer", "the newer copy wins");
    SERVER().BCS = "1:broken";
    again = await start();
    assert.equal(again.Trouble, null);
    assert.equal(mark(again), "newer");
});

test("after a reset on another computer the old copy stays gone", async () => {
    await saved();
    const copy = { ...disk };
    const storage = await start();
    storage.wipe();
    const fresh = await start();
    fresh.getModuleData("strict").born = 8;
    await fresh.sync();
    disk = copy;
    const here = await start();
    assert.equal(here.Trouble, null);
    assert.equal(mark(here), undefined);
});

test("whoever is free may do what they like with their save, and saves from before the seal count", async () => {
    const save = await saved(false);
    SERVER().BCS = edit(save);
    let storage = await start();
    assert.equal(storage.Trouble, null);
    assert.equal(mark(storage), undefined);
    await saved();
    disk = {};
    const file = { version: "0.0.1", modules: { strict: { held: true, born: 3 }, rules: { mark: "old" } } };
    SERVER().BCS = `1:${btoa(JSON.stringify(file))}:-`;
    storage = await start();
    assert.equal(storage.Trouble, null);
    assert.equal(mark(storage), "old");
});

test("a save still being written cannot bring back what a reset wiped", async () => {
    await saved();
    const storage = await start();
    const writing = storage.sync();
    storage.wipe();
    await writing;
    assert.equal(SERVER().BCS, null);
    assert.deepEqual(disk, {});
});

