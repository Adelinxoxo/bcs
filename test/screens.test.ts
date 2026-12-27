import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import process from "node:process";
import { afterEach, beforeEach, test } from "node:test";
import { h } from "vue";
import type { Component } from "vue";
import Curses from "@/modules/Curses";
import Logging from "@/modules/Logging";
import Relationships from "@/modules/Relationships";
import RoomTemplates from "@/modules/RoomTemplates";
import Statistics from "@/modules/Statistics";
import TypingIndicator from "@/modules/TypingIndicator";
import type { ModuleInstance } from "@/system/module/ModuleInstance";
import { EventBus } from "@/system/EventBus";
import { BCS_KEY, NAV_KEY, Navigator, WINDOW_KEY } from "@/ui/nav";
import { PICKER_KEY } from "@/ui/picker";
import WindowFrame from "@/ui/App.vue";
import AboutPage from "@/ui/screens/AboutPage.vue";
import AddStake from "@/ui/screens/AddStake.vue";
import AssetPicker from "@/ui/screens/AssetPicker.vue";
import AuthorityPage from "@/ui/screens/Authority.vue";
import BetsPage from "@/ui/screens/BetsPage.vue";
import BetTable from "@/ui/screens/BetTable.vue";
import CommandsView from "@/ui/screens/CommandsView.vue";
import Conditions from "@/ui/screens/Conditions.vue";
import CursesList from "@/ui/screens/CursesList.vue";
import CurseSlot from "@/ui/screens/CurseSlot.vue";
import CustomRole from "@/ui/screens/CustomRole.vue";
import EternalView from "@/ui/screens/EternalView.vue";
import ExportImport from "@/ui/screens/ExportImport.vue";
import GrantScope from "@/ui/screens/GrantScope.vue";
import HelpPage from "@/ui/screens/HelpPage.vue";
import HomePage from "@/ui/screens/HomePage.vue";
import ItemsEditor from "@/ui/screens/ItemsEditor.vue";
import LogView from "@/ui/screens/LogView.vue";
import Migration from "@/ui/screens/Migration.vue";
import ModuleSettings from "@/ui/screens/ModuleSettings.vue";
import RelationshipsView from "@/ui/screens/Relationships.vue";
import RestraintSets from "@/ui/screens/RestraintSets.vue";
import RolesView from "@/ui/screens/RolesView.vue";
import RoomsView from "@/ui/screens/RoomsView.vue";
import RuleConfig from "@/ui/screens/RuleConfig.vue";
import RulePresets from "@/ui/screens/RulePresets.vue";
import RulesPage from "@/ui/screens/RulesPage.vue";
import Setup from "@/ui/screens/Setup.vue";
import SlotGrid from "@/ui/screens/SlotGrid.vue";
import StatsView from "@/ui/screens/StatsView.vue";
import StrictView from "@/ui/screens/StrictView.vue";
import { answeringDocument, dice, lyingSwitches, mount, settle, tick, useSomething } from "./dom";
import type { FakeNode } from "./dom";
import { ME, OWNER, STRANGER, authority, bets, core, eternal, g, modules, openToAll, parent, sent, strict } from "./world";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import { modalTyped } from "@/gui/Modal";
import type { SetItem, Stake } from "@/system/bets/BetTypes";

// Opens every screen of the window. A screen that breaks while it opens stays
// empty in the club without a word, and nothing else here would notice.

const group = (Name: string, Description: string): unknown => ({ Name, Description, Category: "Item", Family: "Female3DCG", Asset: [], Zone: [[0, 0, 1, 1]] });
const GROUPS = [group("ItemArms", "Arms"), group("ItemMouth", "Mouth"), group("ItemMouth2", "Mouth")];
const asset = (Name: string, of: number): Record<string, unknown> =>
    ({ Name, Description: `The ${Name}`, Group: GROUPS[of], Enable: true, Wear: true, Random: true, Visible: true, Effect: [], Value: 0 });
const ASSETS = [asset("Rope", 0), asset("Gag", 1), asset("Tape", 2)];

const conditions = { removeLabel: "Switch off", get: () => ({}), set: () => {}, canEdit: () => true };
const TWICE = (component: Component, props: Record<string, unknown> = {}): [Component, Record<string, unknown>][] =>
    [[component, props], [component, { ...props, member: STRANGER }]];
const SCREENS: Record<string, [Component, Record<string, unknown>][]> = {
    AboutPage: [[AboutPage, {}]],
    AddStake: [[AddStake, { who: ME }], [AddStake, { who: STRANGER }]],
    AssetPicker: [[AssetPicker, { group: "ItemArms", note: "", pick: () => {} }]],
    Authority: TWICE(AuthorityPage),
    BetsPage: TWICE(BetsPage),
    BetTable: [[BetTable, {}]],
    CommandsView: TWICE(CommandsView),
    Conditions: [[Conditions, conditions], [Conditions, { ...conditions, hideTimer: true }]],
    CursesList: TWICE(CursesList),
    CurseSlot: TWICE(CurseSlot, { group: "ItemArms" }),
    CustomRole: [[CustomRole, { roleId: "custom1" }]],
    EternalView: TWICE(EternalView),
    ExportImport: [[ExportImport, {}]],
    GrantScope: [[GrantScope, { roleId: "custom1", permissionId: "rules.edit", items: [{ id: "a", label: "A" }] }]],
    HelpPage: TWICE(HelpPage),
    HomePage: TWICE(HomePage),
    ItemsEditor: [[ItemsEditor, { items: [] }]],
    LogView: TWICE(LogView),
    Migration: [[Migration, {}]],
    ModuleSettings: ["core", "logging", "typing"].flatMap((slug) => TWICE(ModuleSettings, { slug })),
    Relationships: TWICE(RelationshipsView),
    RestraintSets: [[RestraintSets, {}]],
    RolesView: TWICE(RolesView),
    RoomsView: [[RoomsView, {}]],
    RuleConfig: [],
    RulePresets: TWICE(RulePresets),
    RulesPage: TWICE(RulesPage),
    Setup: [[Setup, {}]],
    SlotGrid: [[SlotGrid, { note: "", slotState: () => ({ disabled: false, hover: "" }), pick: () => {} }]],
    StatsView: TWICE(StatsView),
    StrictView: TWICE(StrictView),
};

let broken: string[] = [];
let nav: Navigator;

/** Opens a screen, and whatever it opens on top of itself. */
function open(component: Component, props: Record<string, unknown>): { page: FakeNode; close: () => void } {
    nav = new Navigator();
    // The frame brings its own pages, and hears from the window whose BCS it shows
    const frame = component === WindowFrame;
    if (!frame) {
        nav.push({ component, title: "Test", props });
    }
    const Window = frame ? WindowFrame : { setup: () => () => { const top = nav.stack.at(-1); return top ? h(top.component, { key: nav.stack.length, ...top.props }) : null; } };
    const { page, app } = mount(Window, (app) => {
        app.config.errorHandler = (error) => { broken.push(String((error as Error).stack ?? error).split("\n").slice(0, 4).join("\n")); };
        app.config.warnHandler = () => {};
        app.provide(BCS_KEY, { ...parent, Mode: "control", restart: () => {} } as never);
        app.provide(NAV_KEY, nav);
        app.provide(PICKER_KEY, { pickPerson: () => Promise.resolve(STRANGER), pickMembers: () => Promise.resolve([STRANGER]) } as never);
        app.provide(WINDOW_KEY, {
            light: { value: false }, betsOnly: { value: false }, minimized: { value: false }, maximized: { value: false }, Viewing: frame ? props["member"] ?? null : null,
            goTo: () => {}, close: () => {}, applyTheme: () => {}, view: () => {}, closeGuard: null, open: () => {}, startDrag: () => {},
            toggleMinimize: () => {}, toggleMaximize: () => {}, requestClose: () => {},
        } as never);
    });
    return { page, close: () => app.unmount() };
}

/** Opens it and then uses it like somebody who clicks on everything. */
async function useAll(name: string, component: Component, props: Record<string, unknown>, times = 150): Promise<void> {
    broken = [];
    let { page, close } = open(component, props);
    assert.deepEqual(broken, [], `${name} does not open`);
    assert.ok(page.textContent.trim().length > 10, `${name} is empty`);
    const roll = dice(Number(process.env["CLICKS"] ?? 7));
    const done: string[] = [];
    for (let i = 0; i < times; i++) {
        const what = useSomething(page, roll);
        await settle();
        done.push(what ?? "nothing");
        assert.deepEqual(broken, [], `${name} breaks after: ${done.slice(-4).join(", ")}`);
        assert.deepEqual(lyingSwitches(page), [], `${name}: a switch shows something else than what is so, after: ${done.slice(-4).join(", ")}`);
        if (what === null || i % 25 === 24) {
            close();
            ({ page, close } = open(component, props));
        }
    }
    close();
}

beforeEach(async () => {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: () => Promise.resolve(), readText: () => Promise.resolve("") } } });
    const player = g.Player as Record<string, unknown>;
    Object.assign(player, {
        AssetFamily: "Female3DCG", Appearance: [{ Asset: ASSETS[0], Color: "Default" }], Crafting: [{ Item: "Gag", Name: "My gag", Property: "Normal", Color: "" }],
        IsPlayer: () => true, GetBlindLevel: () => 0, ID: 0, ItemPermission: 2, OnlineSettings: {}, ExtensionSettings: {},
    });
    const them = {
        MemberNumber: STRANGER, Name: "Stranger", Nickname: "", ID: 7, IsPlayer: () => false, CanInteract: () => true, Appearance: [], AssetFamily: "Female3DCG",
    };
    // The real one, so screens hear about changes as they do in the club; before the modules listen to it
    const events = new EventBus();
    Object.assign(parent.Events, { on: events.on.bind(events), emit: events.emit.bind(events) });
    Object.assign(parent.Storage, {
        Trouble: null, Data: { modules: {} }, confirmWipe: () => Promise.resolve(false), wipe: () => {}, findBCPlusSave: () => null, importBCPlusSave: () => Promise.resolve(false),
    });
    Object.assign(g, {
        Document: class {}, ShadowRoot: class {}, CharacterSetFacialExpression: () => {}, PoseSetActive: () => {}, ChatSearchStart: () => {}, CommonGetScreen: () => ["Online", "ChatRoom"], CommonSetScreen: () => {}, ChatRoomLeave: () => {}, ServerCharacterNicknameRegex: /^[a-zA-Z\s]*$/, ChatRoomPlayerCanJoin: () => true,
        document: answeringDocument(), innerWidth: 1600, innerHeight: 900,
        Asset: ASSETS, AssetGroup: GROUPS, ChatRoomCharacter: [player, them],
        AssetGet: (_family: string, of: string, name: string) => ASSETS.find((a) => a.Name === name && (a.Group as { Name: string }).Name === of) ?? null,
        AssetGroupGet: (_family: string, name: string) => GROUPS.find((x) => (x as { Name: string }).Name === name) ?? null,
        AssetGetPreviewPath: () => "", InventoryAvailable: () => true, InventoryIsPermissionBlocked: () => false, InventoryGet: () => null, InventoryGetRandom: () => null,
    });
    for (const Module of [Curses, Logging, Relationships, RoomTemplates, Statistics, TypingIndicator]) {
        const module = new (Module as unknown as new (p: unknown) => ModuleInstance)(parent);
        modules[module.Slug] = module;
        await module.Init();
        authority.registerPermissions(module.Permissions);
    }
    // The other one has BCS as well, with everything the player has
    const other = getChatroomCharacter(STRANGER)!;
    other.BCSVersion = "0.1.0";
    openToAll();
    other.BCSData = Object.fromEntries(Object.values(modules).map((module) => [module.Slug, structuredClone(module.Data)]));
});
afterEach(() => { bets.Unload(); });

test("every screen is listed here", () => {
    const files = readdirSync("src/ui/screens").map((file) => file.replace(/\.vue$/, "")).sort();
    assert.deepEqual(Object.keys(SCREENS).sort(), files);
});

for (const [name, cases] of Object.entries(SCREENS)) {
    if (cases.length > 0 && name !== "BetTable" && name !== "AddStake") {
        test(`${name} opens and everything on it can be used`, async () => {
            for (const [component, props] of cases) {
                await useAll(name, component, props);
            }
        });
    }
}

test("RuleConfig opens for every rule", async () => {
    for (const { id } of (modules.rules as unknown as { Definitions: { id: string }[] }).Definitions) {
        await useAll(id, RuleConfig, { ruleId: id }, 12);
    }
});

const ownStranger = (): void => { (g.ChatRoomCharacter as Record<string, unknown>[])[1]!["Ownership"] = { MemberNumber: ME, Name: "Sub", Stage: 1 }; };

test("the window itself can be used by somebody who clicks on everything", async () => {
    core.Data.firstRun = false;
    await useAll("The window", WindowFrame, {}, 200);
    await useAll("The window", WindowFrame, { member: STRANGER }, 200);
    ownStranger();
    await useAll("The window", WindowFrame, { member: STRANGER }, 200);
});

test("the switches at the top show what they did", async () => {
    core.Data.firstRun = false;
    const top = (page: FakeNode, text: string): FakeNode => {
        const box = page.all().find((node) => node.tag === "label" && node.textContent.includes(text))?.all().find((node) => node.tag === "input");
        assert.ok(box, `there is no switch "${text}"`);
        return box;
    };
    // The player's own, which asks before it goes on
    const { page, close } = open(WindowFrame, {});
    await settle();
    for (const on of [true, false, true]) {
        await tick(top(page, "Hardcore mode"));
        await settle();
        assert.deepEqual([core.Hardcore, top(page, "Hardcore mode")["checked"]], [on, on]);
    }
    close();
    // Somebody the player owns: there it is a rule, sent to them at once
    ownStranger();
    const theirs = open(WindowFrame, { member: STRANGER });
    await settle();
    for (const on of [true, false, true, false]) {
        await tick(top(theirs.page, "Hardcore mode"));
        await settle();
        assert.equal(top(theirs.page, "Hardcore mode")["checked"], on);
    }
    for (const on of [true, false]) {
        await tick(top(theirs.page, "At your mercy"));
        await settle();
        assert.equal(top(theirs.page, "At your mercy")["checked"], on);
    }
    // This one waits for the answer of the other BCS, does not pretend in the meantime, and then follows at once
    const heard: Record<string, (sender: unknown, content: object) => void> = {};
    Object.assign(strict, { addSyncListener: (message: string, action: () => void) => { heard[message] = action; } });
    strict.Load();
    const them = (g.ChatRoomCharacter as unknown[])[1];
    const state = { since: 5, by: ME, name: "Sub", permanent: false };
    for (const [answer, on] of [[{ ok: true, action: "on", strict: state }, true], [{ ok: false, action: "on", reason: "x" }, true], [{ ok: true, action: "off", strict: null }, false]] as const) {
        await tick(top(theirs.page, "Strict mode"));
        await settle();
        assert.equal(top(theirs.page, "Strict mode")["checked"], answer.ok ? !on : on);
        heard["StrictAnswer"]!(them, answer);
        await settle();
        assert.equal(top(theirs.page, "Strict mode")["checked"], on);
    }
    // And that is what the other BCS sends
    g.ServerPlayerIsInChatRoom = () => true;
    const before = sent.length;
    heard["Strict"]!({ MemberNumber: OWNER, Name: "Owner" }, { action: "on" });
    await settle();
    assert.match(JSON.stringify(sent.slice(before)), /StrictAnswer.*"by":\d+/);
    strict.Unload();
    theirs.close();
    assert.deepEqual(broken, []);
});

test("what cannot be undone needs the word, not just a click", async () => {
    const page = (g.document as { body: FakeNode }).body;
    // Without the helper that answers everything
    page.appendChild = (child) => { page.insert(child, null); return child; };
    let answer: boolean | null = null;
    void modalTyped("Type FOREVER to go on.", "FOREVER", "Lock it", 60_000).then((yes) => { answer = yes; });
    await settle();
    const yes = find(page, "button", "Lock it"), input = page.all().find((node) => node.tag === "input")!;
    for (const word of ["", "FOREVE", "forever and ever"]) {
        input.value = word;
        input.fire("input");
        assert.equal(yes["disabled"], true, word);
        yes.click();
        await settle();
        assert.equal(answer, null, `goes on with "${word}"`);
    }
    input.value = " forever ";
    input.fire("input");
    assert.equal(yes["disabled"], false);
    yes.click();
    await settle();
    assert.equal(answer, true);
    void modalTyped("Type FOREVER to go on.", "FOREVER", "Lock it", 60_000).then((yes) => { answer = yes; });
    await settle();
    find(page, "button", "Cancel").click();
    await settle();
    assert.equal(answer, false);
});

test("the eternal collar can be used in all its states, from both sides", async () => {
    const player = g.Player as { Ownership: unknown }, them = (g.ChatRoomCharacter as Record<string, unknown>[])[1]!;
    core.Data.firstRun = false;
    const other = getChatroomCharacter(STRANGER)!;
    other.BCSVersion = "0.1.6";
    for (const witness of [undefined, null, "Friend"]) {
        const collar = (owner: number): unknown => (witness === undefined ? null : { owner, ownerName: "Somebody", since: 5, witness });
        player.Ownership = { MemberNumber: STRANGER, Name: "Stranger", Stage: 1 };
        eternal.Data.collar = collar(STRANGER);
        await useAll("EternalView", EternalView, {}, 60);
        them["Ownership"] = { MemberNumber: ME, Name: "Sub", Stage: 1 };
        other.BCSData!["eternal"] = { collar: collar(ME) };
        await useAll("EternalView", EternalView, { member: STRANGER }, 60);
        const { page } = open(EternalView, { member: STRANGER });
        // Once it is on, there is no button at all
        assert.equal(page.all().filter((node) => node.tag === "button").length > 0, witness === undefined);
        assert.equal(page.textContent.includes("With a witness"), witness === undefined);
        assert.equal(page.textContent.includes("WitnessFriend"), witness === "Friend");
        assert.equal(page.textContent.includes("Witness"), witness === "Friend", "without one there is no word about it");
    }
});

// --- The bet table, used the way a player does ---

const findAll = (page: FakeNode, tag: string, text: string): FakeNode[] => page.all().filter((node) => node.tag === tag
    && [node.textContent.trim(), node.props["aria-label"], node.props["placeholder"]].some((said) => String(said ?? "").includes(text)));
const find = (page: FakeNode, tag: string, text: string): FakeNode => {
    const node = findAll(page, tag, text)[0];
    assert.ok(node, `there is no ${tag} "${text}" on: ${page.textContent.replace(/\s+/g, " ").slice(0, 600)}`);
    return node;
};
async function press(page: FakeNode, text: string, which = 0): Promise<void> {
    const button = findAll(page, "button", text)[which] ?? find(page, "button", text);
    assert.notEqual(button.props["disabled"], true, `"${text}" cannot be clicked`);
    button.fire("click");
    await settle();
    assert.deepEqual(broken, [], `breaks after "${text}"`);
    assert.doesNotMatch(bets.Note, /did not work/, `goes wrong after "${text}"`);
}
async function choose(page: FakeNode, label: string, option: string): Promise<void> {
    const select = find(page, "select", label);
    const wanted = select.options.find((node) => node.textContent.includes(option));
    assert.ok(wanted, `"${label}" has no "${option}", only: ${select.options.map((node) => node.textContent).join(", ")}`);
    select.options.forEach((node) => { node["selected"] = node === wanted; });
    select.value = wanted.value;
    select.fire("change");
    await settle();
}
async function type(page: FakeNode, label: string, text: string): Promise<void> {
    const input = find(page, "input", label);
    input.value = text;
    input.fire("input");
    await settle();
}

async function sitDown(): Promise<FakeNode> {
    broken = [];
    g.ServerPlayerIsInChatRoom = () => true;
    bets.Load();
    assert.equal(bets.ask(STRANGER), null);
    (bets as unknown as { onMessage(sender: unknown, content: unknown): void }).onMessage((g.ChatRoomCharacter as unknown[])[1], { message: "Bet", id: bets.Table!.id, action: "join" });
    await bets.settled();
    assert.equal(bets.Phase, "open");
    const { page } = open(BetTable, {});
    assert.deepEqual(broken, []);
    return page;
}
const onTable = (): Stake => bets.Table!.stakes.at(-1)!;
const itemsOf = (stake: Stake): string[] => (stake as unknown as { items: SetItem[] }).items.map((item) => item.asset);

for (const [side, who, place] of [["you", ME, 0], ["they", STRANGER, 1]] as const) {
    test(`restraints can be picked for when ${side} lose`, async () => {
        const page = await sitDown();
        await press(page, "Add something", place);
        await press(page, "Restraints");
        await choose(page, "Body part", "Arms");
        await press(page, "The Rope");
        await choose(page, "Body part", "Mouth (second layer)");
        await press(page, "The Tape");
        await choose(page, "Body part", "Body part");
        await type(page, "Find an item", "gag");
        await press(page, "My gag");
        await press(page, "Put it on the table");
        assert.equal(onTable().who, who);
        assert.deepEqual(itemsOf(onTable()).sort(), ["Gag", "Rope", "Tape"]);
        assert.match(page.textContent, /"The Rope", "The Tape" and "My gag", for/);
    });

    test(`nothing can be picked for a place that is taken when ${side} lose`, async (t) => {
        const real = g.InventoryGet;
        t.after(() => { g.InventoryGet = real; });
        g.InventoryGet = (_c: unknown, group: string) => (group === "ItemArms"
            ? { Asset: { Name: "Cuffs", Description: "Cuffs", Group: { Name: group } }, Craft: { Name: "From my love", MemberNumber: 77 } } : null);
        bets.saveSet("Both", [{ group: "ItemArms", asset: "Rope", name: "Rope" }, { group: "ItemMouth", asset: "Gag", name: "Gag" }] as SetItem[]);
        const page = await sitDown();
        await press(page, "Add something", place);
        await press(page, "Restraints");
        assert.match(page.textContent, /something on there already: From my love\. Left out: Rope\./);
        await press(page, "Put it on the table");
        assert.deepEqual(itemsOf(onTable()), ["Gag"], bets.Note);
        await press(page, "Add something", place);
        await press(page, "Restraints");
        await choose(page, "Set of restraints", "Pick items now");
        await choose(page, "Body part", "Arms");
        assert.match(page.textContent, /The Rope\s*Taken, /);
    });

    test(`every other stake can be picked for when ${side} lose`, async () => {
        const page = await sitDown();
        const adding = async (kind: string, pick: () => Promise<void>): Promise<void> => {
            const before = bets.Table!.stakes.length;
            await press(page, "Add something", place);
            await press(page, kind);
            await pick();
            await press(page, "Put it on the table");
            assert.equal(bets.Table!.stakes.length, before + 1, `${kind}: ${bets.Note}`);
        };
        await adding("Rules", () => press(page, "Forbid OOC"));
        await adding("A preset", () => choose(page, "Preset", "Doll"));
        await adding("Crafted item", () => press(page, "My gag"));
        assert.deepEqual(itemsOf(onTable()), ["Gag"]);
    });
}

test("a set can be saved from what is worn or picked, opened, and used in a bet", async () => {
    const page = await sitDown();
    await press(page, "Save what I am wearing");
    assert.deepEqual(bets.Sets.map((set) => set.items.map((item) => item.asset)), [["Rope"]]);
    await press(page, "Pick items yourself");
    await choose(page, "Body part", "Mouth");
    await press(page, "The Gag");
    await press(page, "Save this set");
    assert.equal(bets.Sets.length, 2);
    await press(page, "Test1 item", 1);
    await type(page, "Find an item", "tape");
    await press(page, "The Tape");
    assert.equal(bets.Sets.some((set) => set.items.length === 2), true);
    await press(page, "Add something");
    await press(page, "Restraints");
    await press(page, "Put it on the table");
    assert.equal(onTable().kind, "set");
});

test("the bet table can be used by somebody who clicks on everything", async () => {
    await sitDown();
    await useAll("BetTable", BetTable, {}, 400);
});
