import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { MINUTE } from "@/utils/Duration";
import Logging from "@/modules/Logging";
import StorageManager from "@/system/StorageManager";
import type { SaveFile } from "@/system/storage/SaveFile";
import { ME, OWNER, STRANGER, TALK, beeps, command, core, g, modules, parent, person, runHook, sent, watch } from "./world";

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

// --- Playing without BCS, in this room or another one ---

const PET = 50;
const HALF = MINUTE / 2;
const online = (Type = "Submissive"): object[] => [{ MemberNumber: PET, Type }];
const asked = (): number => sent.filter((m) => (m as { event: string }).event === "AccountBeep"
    && JSON.stringify(m).includes("AreYouThere")).length;
const alerts = (): string[] => beeps.filter((text) => /BCS/.test(text));
const beepFrom = (member: number, message: object): boolean =>
    runHook("ServerAccountBeep", [{ MemberNumber: member, MemberName: "X", BeepType: "Leash", Message: { BCS: message } }]);

function watching(charge: object = {}): void {
    beeps.length = 0;
    watch.Load();
    g.CurrentScreen = "ChatRoom";
    watch.Data.charges = { [PET]: { name: "Pet", born: 1, owner: true, answers: true, ...charge } };
}
/** Looks every half minute from `from` to `to` minutes, like the timer does. */
function looks(from: number, to: number, list: object[], answer = false): void {
    for (let ms = from * MINUTE; ms <= to * MINUTE; ms += HALF) {
        mock.timers.setTime(ms + 1e12);
        watch.onOnline(list);
        if (answer) {
            beepFrom(PET, { message: "Here", yours: true });
        }
    }
}
const inTime = (name: string, run: () => void): unknown => test(name, () => {
    mock.timers.enable({ apis: ["Date"], now: 1e12 });
    try {
        run();
    } finally {
        watch.Unload();
        mock.timers.reset();
    }
});

inTime("who plays without BCS in another room is noticed after 1.5 minutes, once", () => {
    watching();
    looks(0, 1, online());
    assert.deepEqual(alerts(), []);
    looks(1.5, 1.5, online());
    assert.equal(alerts().length, 1);
    assert.match(alerts()[0]!, /Pet is online, but their BCS has not answered for 2 minutes/);
    looks(2, 30, online());
    assert.equal(alerts().length, 1, "not again and again");
    // Off and on again, still without it
    looks(30.5, 30.5, []);
    looks(31, 33, online());
    assert.equal(alerts().length, 2);
});

inTime("nobody is accused whose BCS answers, who is offline, or after a crash", () => {
    watching();
    looks(0, 30, online(), true);
    looks(30.5, 60, []);
    assert.deepEqual(alerts(), []);
    looks(61, 61, online(), true);
    // The last answer, and up to 80 seconds later the server notices that they are gone
    looks(61.5, 62.5, online());
    assert.deepEqual(alerts(), []);
    looks(63, 70, []);
    assert.deepEqual(alerts(), []);
    // The same while another add-on fetches the list every 20 seconds
    const second = (at: number): void => {
        mock.timers.setTime(1e12 + 80 * MINUTE + at * 1000);
        watch.onOnline(online());
    };
    second(0);
    beepFrom(PET, { message: "Here", yours: true });
    [20, 40, 60, 80, 100].forEach(second);
    assert.deepEqual(alerts(), []);
    second(120);
    assert.equal(alerts().length, 1, "but then it is no crash");
});

inTime("whose BCS stops answering is noticed after 2 minutes, and so is its return", () => {
    watching();
    looks(0, 5, online(), true);
    looks(5.5, 6.5, online());
    assert.deepEqual(alerts(), []);
    looks(7, 7, online());
    assert.equal(alerts().length, 1);
    const heard: string[] = [];
    g.ChatRoomSendLocal = (text: string) => { heard.push(text); };
    beepFrom(PET, { message: "Here", yours: true });
    assert.match(heard.join(), /Pet's BCS is running again/);
});

inTime("other add-ons may fetch the list as often as they like", () => {
    watching();
    for (let second = 0; second <= 80; second += 5) {
        mock.timers.setTime(1e12 + second * 1000);
        watch.onOnline(online());
    }
    assert.deepEqual(alerts(), []);
    assert.ok(asked() <= 5, String(asked()));
});

inTime("only those are watched whose BCS is known to answer, and nobody who was released", () => {
    watching({ answers: undefined });
    looks(0, 10, online());
    assert.equal(alerts().length + asked(), 0, "an older version cannot answer");
    watching();
    looks(20, 30, online("Friend"));
    assert.deepEqual(alerts(), []);
    assert.deepEqual(watch.Data.charges, {});
    watching({ owner: false });
    looks(40, 42, online("Friend"));
    assert.equal(alerts().length, 1, "friends whose keys the player has");
    watching();
    beepFrom(PET, { message: "Here", yours: false });
    assert.deepEqual(watch.Data.charges, {}, "they say the player has no say any more");
});

inTime("in a background tab, with one look a minute, it takes a little longer", () => {
    watching();
    const minute = (at: number): void => {
        mock.timers.setTime(1e12 + at * MINUTE);
        watch.onOnline(online());
    };
    [0, 1].forEach(minute);
    assert.deepEqual(alerts(), []);
    minute(2);
    assert.equal(alerts().length, 1);
});

inTime("a Dominant finds it in the log, next to what is about themselves", () => {
    (g.Player as { Ownership: unknown }).Ownership = null;
    core.setSetting("setup", "Dominant");
    const log = new Logging(parent as never);
    modules["logging"] = log;
    watching();
    looks(0, 2, online());
    beepFrom(PET, { message: "Here", yours: true });
    log.log("other", "Something about the player");
    assert.deepEqual(log.Entries.map((entry) => entry.message.split(",")[0]), 
        ["Noticed: The saved BCS of Sub was gone. It was put back from a copy.", "Noticed: Pet is online", "Noticed: Pet's BCS is running again.", "Something about the player"]);
});

inTime("it can be switched off", () => {
    watching();
    core.setSetting("watchMissing", false);
    looks(0, 10, online());
    assert.equal(alerts().length + asked(), 0);
});

inTime("in the same room it takes as long, and the list does not matter", () => {
    watching({ answers: undefined });
    inRoom({ ...person(PET), Ownership: { MemberNumber: ME } } as unknown as Character);
    g.ServerIsConnected = true;
    const start = Date.now();
    for (const [minutes, told] of [[0, 0], [0.5, 0], [1, 0], [1.5, 1], [2, 1], [9, 1]] as const) {
        for (let ms = watch["lastTick"] as number; ms <= start + minutes * MINUTE; ms += HALF) {
            watch.tick(ms);
        }
        watch.tick(start + minutes * MINUTE);
        assert.equal(alerts().length, told, `after ${minutes} minutes`);
    }
    assert.match(alerts()[0]!, /Pet has been here for 2 minutes without BCS/);
});

inTime("only whoever is in charge gets to know whether BCS runs", () => {
    watch.Load();
    const answers = (): { MemberNumber: number; Message: { BCS: { yours: boolean } } }[] =>
        sent.filter((m) => JSON.stringify(m).includes("\"Here\"")).map((m) => (m as unknown as { data: never }).data);
    assert.equal(beepFrom(STRANGER, { message: "AreYouThere" }), false, "the game never sees it");
    assert.equal(answers().length, 0);
    beepFrom(OWNER, { message: "AreYouThere" });
    assert.deepEqual(answers().map((a) => [a.MemberNumber, a.Message.BCS.yours]), [[OWNER, true]]);
    (g.Player as { FriendList: number[] }).FriendList = [STRANGER];
    beepFrom(STRANGER, { message: "AreYouThere" });
    assert.equal(answers()[1]!.Message.BCS.yours, false);
    assert.equal(runHook("ServerAccountBeep", [{ MemberNumber: STRANGER, MemberName: "X", BeepType: "", Message: "Hi" }]), true, "real beeps are left alone");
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

