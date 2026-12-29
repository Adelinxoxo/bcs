import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import Curses from "@/modules/Curses";
import { RemoteCurseAccess } from "@/system/curses/CurseAccess";
import { setupById } from "@/system/setup/Setups";
import type { BCSCharacter } from "@/utils/BCSCharacter";
import type { ModuleInstance } from "@/system/module/ModuleInstance";
import type { SetupId } from "@/system/setup/Setups";
import { ME, OWNER, STRANGER, authority, core, g, modules, parent, person, sent } from "./world";

// Curses on a stand-in body: what is worn is a list, as in the game.

type Worn = { Asset: { Name: string; Description: string; Group: { Name: string } }; Color?: unknown; Difficulty?: number; Property?: Record<string, unknown>; Craft?: unknown };
const GROUPS = [
    { Name: "HairFront", Category: "Appearance", Clothing: false, AllowCustomize: true, AllowNone: false },
    { Name: "Eyes", Category: "Appearance", Clothing: false, AllowCustomize: true, AllowNone: false },
    { Name: "FaceMarkings", Category: "Appearance", Clothing: false, AllowCustomize: true, AllowNone: true },
    { Name: "Hat", Category: "Appearance", Clothing: true, AllowNone: true },
].map((group) => ({ Family: "Female3DCG", Description: group.Name, ...group }));

let curses: Curses;
const worn = (): Worn[] => (g.Player as { Appearance: Worn[] }).Appearance;
const on = (group: string): Worn | undefined => worn().find((item) => item.Asset.Group.Name === group);
const wear = (group: string, name: string, color: unknown = "#111111", property?: Record<string, unknown>): Worn => {
    const item: Worn = { Asset: { Name: name, Description: name, Group: { Name: group } }, Color: color, Difficulty: 0, ...(property ? { Property: property } : {}) };
    (g.Player as { Appearance: Worn[] }).Appearance = [...worn().filter((other) => other.Asset.Group.Name !== group), item];
    return item;
};
const take = (group: string): void => { (g.Player as { Appearance: Worn[] }).Appearance = worn().filter((item) => item.Asset.Group.Name !== group); };
/** One look of the curses, as every second and a half. */
const look = (): void => {
    const inner = curses as unknown as { check(): void; lastRestore: Map<string, number> };
    inner.lastRestore.clear();
    inner.check();
};
const as = (id: SetupId): void => {
    (g.Player as { Ownership: unknown }).Ownership = null;
    core.Data.firstRun = true;
    assert.equal(core.applySetup(id, setupById(id)!.plan), true);
};
const refusal = (member: number, action: string, group: string): string | undefined => {
    sent.length = 0;
    (curses as unknown as { onCurseCommand(s: Character, c: unknown): void }).onCurseCommand(person(member), { action, group });
    return /"reason":"([^"]+)"/.exec(JSON.stringify(sent))?.[1];
};

async function load(): Promise<Curses> {
    const module = new (Curses as unknown as new (p: unknown) => Curses)(parent);
    modules[module.Slug] = module as unknown as ModuleInstance;
    await module.Init();
    authority.registerPermissions(module.Permissions);
    module.Load();
    return module;
}

beforeEach(async () => {
    Object.assign(g.Player as object, { AssetFamily: "Female3DCG", Appearance: [], GetPronouns: () => "SheHer" });
    Object.assign(g, {
        AssetGroup: GROUPS, ServerPlayerIsInChatRoom: () => true, CharacterRefresh: () => {}, ChatRoomCharacterUpdate: () => {},
        InventoryGet: (_C: unknown, group: string) => on(group) ?? null,
        InventoryRemove: (_C: unknown, group: string) => take(group),
        InventoryWear: (_C: unknown, name: string, group: string, color: unknown) => wear(group, name, color),
    });
    curses = await load();
    wear("HairFront", "Long", "#ff0000");
    wear("Eyes", "Round", "#00ff00");
    wear("FaceMarkings", "Freckles");
});
afterEach(() => { curses.Unload(); });

test("somebody Dominant can keep their own hair, eyes and freckles", () => {
    as("Dominant");
    assert.equal(curses.canEdit(), true);
    for (const group of ["HairFront", "Eyes", "FaceMarkings"] as AssetGroupName[]) {
        curses.addCurse(group);
    }
    assert.deepEqual(curses.activeGroups(), ["HairFront", "Eyes", "FaceMarkings"]);
    // Another outfit
    wear("HairFront", "Short", "#0000ff");
    wear("Eyes", "Round", "#0000ff");
    take("FaceMarkings");
    wear("Hat", "Cap");
    look();
    assert.deepEqual([on("HairFront")!.Asset.Name, on("HairFront")!.Color, on("Eyes")!.Color, on("FaceMarkings")!.Asset.Name],
        ["Long", "#ff0000", "#00ff00", "Freckles"]);
    assert.equal(on("Hat")!.Asset.Name, "Cap", "the rest is free");
});

test("nobody else can curse somebody Dominant unless they allow it, and what others left on them goes off", () => {
    as("Switch");
    authority.setSetting("curses.edit.role", "Public");
    assert.equal(refusal(STRANGER, "addCurse", "HairFront"), undefined);
    curses.addCurse("Eyes" as AssetGroupName);
    assert.deepEqual(curses.activeGroups(), ["HairFront", "Eyes"]);
    as("Dominant");
    assert.match(refusal(STRANGER, "addCurse", "FaceMarkings")!, /no permission/);
    assert.match(refusal(STRANGER, "removeCurse", "Eyes")!, /no permission/);
    assert.deepEqual(curses.activeGroups(), ["Eyes"]);
    wear("HairFront", "Short");
    look();
    assert.equal(on("HairFront")!.Asset.Name, "Short");
    // Switched on by themselves, it is their own from then on
    curses.setActive("HairFront", true);
    assert.equal(curses.getSlot("HairFront")!.addedBy!.member, ME);
    look();
    assert.equal(on("HairFront")!.Asset.Name, "Long");
    curses.setActive("HairFront", false);
    assert.deepEqual(curses.activeGroups(), ["Eyes"]);
    // Let in by hand
    authority.setSetting("curses.edit.role", "Public");
    assert.equal(refusal(STRANGER, "addCurse", "FaceMarkings"), undefined);
    assert.deepEqual(curses.activeGroups(), ["Eyes", "FaceMarkings"]);
});

test("curses from before do not wake up by themselves in the Dominant setup, only once and nowhere else", async () => {
    for (const [setup, stays] of [["Dominant", false], ["Switch", true]] as const) {
        as(setup);
        curses.addCurse("HairFront" as AssetGroupName);
        curses.setActive("HairFront", true);
        curses.Data.ownInDominant = false;
        curses.Unload();
        curses = await load();
        assert.equal(curses.getSlot("HairFront")!.active, stays, setup);
        curses.setActive("HairFront", true);
        curses.Unload();
        curses = await load();
        assert.equal(curses.getSlot("HairFront")!.active, true, `${setup}, the next time`);
    }
});

test("a curse on the eyes leaves the face alone", () => {
    curses.addCurse("Eyes" as AssetGroupName);
    const eyes = on("Eyes")!;
    eyes.Property = { Expression: "Closed" };
    look();
    assert.equal(on("Eyes"), eyes, "nothing was put back");
    // Cursed while they were closed, and opened later
    curses.removeCurse("Eyes");
    curses.addCurse("Eyes" as AssetGroupName);
    eyes.Property = { Expression: null };
    look();
    assert.equal(on("Eyes"), eyes);
    // Other eyes: ours come back, and stay closed
    wear("Eyes", "Cat", "#123456", { Expression: "Closed" });
    look();
    assert.deepEqual([on("Eyes")!.Asset.Name, on("Eyes")!.Color, on("Eyes")!.Property?.["Expression"]], ["Round", "#00ff00", "Closed"]);
    look();
    assert.equal((curses as unknown as { consecutiveRestores: Map<string, number> }).consecutiveRestores.size, 0, "and it is at peace");
});

test("a new outfit that breaks many curses is one message, and says who cursed what", () => {
    as("Switch");
    const told: string[] = [];
    g.ChatRoomSendLocal = (text: string) => { told.push(text); };
    const all = ["HairFront", "Eyes", "FaceMarkings"] as AssetGroupName[];
    const inner = curses as unknown as { lastNotify: Map<string, number> };
    const change = (): string[] => {
        told.length = 0;
        inner.lastNotify.clear();
        all.forEach((group) => wear(group, "Other"));
        look();
        return told;
    };
    all.forEach((group) => curses.addCurse(group));
    assert.equal(change().length, 1);
    assert.match(told[0]!, /Several of your curses took effect: hairfront, eyes and facemarkings\. You cursed them yourself\. You can lift them/);
    curses.getSlot("Eyes")!.addedBy = { member: OWNER, name: "Olivia" };
    assert.match(change()[0]!, /Curses in your BCS says where they come from/);
    all.slice(1).forEach((group) => curses.removeCurse(group));
    assert.match(change()[0]!, /There is a curse on your hairfront: .*Long.* came back\. You cursed it yourself\. You can lift it/);
});

test("a save that still has an expression in it is cleaned", async () => {
    const slot = curses.addCurse("Eyes" as AssetGroupName);
    slot.items[0]!.property = { Expression: "Closed" } as unknown as ItemProperties;
    curses.Unload();
    curses = await load();
    assert.equal(curses.getSlot("Eyes")!.items[0]!.property, undefined);
});

test("the same hair can be allowed in two colors", () => {
    curses.addCurse("HairFront" as AssetGroupName);
    curses.setActive("HairFront", false);
    wear("HairFront", "Long", "#0000ff");
    assert.equal(curses.addCurrentItem("HairFront"), true);
    curses.setActive("HairFront", true);
    look();
    assert.equal(on("HairFront")!.Color, "#0000ff", "the second one");
    wear("HairFront", "Long", "#ff0000");
    look();
    assert.equal(on("HairFront")!.Color, "#ff0000", "the first one");
    wear("HairFront", "Long", "#ffffff");
    look();
    assert.equal(on("HairFront")!.Color, "#ff0000", "and no other");
});

test("whoever looks at somebody Dominant sees which curses are in force there", () => {
    const at = (version: string, dominant: boolean): boolean[] => {
        const access = new RemoteCurseAccess(curses, authority, {
            MemberNumber: 50, BCSVersion: version, BCSData: { bets: { dominant }, curses: { slots: {} } },
        } as unknown as BCSCharacter);
        const slot = (member?: number) => ({ group: "Eyes" as AssetGroupName, active: true, allowEmpty: false, items: [], ...(member ? { addedBy: { member, name: "" } } : {}) });
        return [access.isOn(slot(50)), access.isOn(slot()), access.isOn(slot(OWNER)), access.isOn({ ...slot(50), active: false })];
    };
    assert.deepEqual(at("0.3.1", true), [true, true, true, false]);
    assert.deepEqual(at("0.3.0", true), [false, false, false, false], "before 0.3.1 none was");
    assert.deepEqual(at("0.3.0", false), [true, true, true, false]);
});
