import assert from "node:assert/strict";
import process from "node:process";
import { afterEach, beforeEach } from "node:test";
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
import { discardPendingRuleEdits } from "@/system/rules/RuleAccess";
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
import RulePresets from "@/ui/screens/RulePresets.vue";
import RulesPage from "@/ui/screens/RulesPage.vue";
import ReportPage from "@/ui/screens/ReportPage.vue";
import ReportsView from "@/ui/screens/ReportsView.vue";
import Setup from "@/ui/screens/Setup.vue";
import SlotGrid from "@/ui/screens/SlotGrid.vue";
import StatsView from "@/ui/screens/StatsView.vue";
import StrictView from "@/ui/screens/StrictView.vue";
import { answeringDocument, dice, lyingSwitches, mount, settle, useSomething } from "./dom";
import type { FakeNode } from "./dom";
import { ME, STRANGER, authority, bets, g, modules, openToAll, parent } from "./world";
import { getChatroomCharacter } from "@/utils/BCSCharacter";

// Opens every screen of the window. A screen that breaks while it opens stays
// empty in the club without a word, and nothing else here would notice.

const group = (Name: string, Description: string): unknown => ({ Name, Description, Category: "Item", Family: "Female3DCG", Asset: [], Zone: [[0, 0, 1, 1]] });
const GROUPS = [group("ItemArms", "Arms"), group("ItemMouth", "Mouth"), group("ItemMouth2", "Mouth"),
    { ...group("Cloth", "Clothes") as object, Category: "Appearance", Clothing: true, AllowNone: true }];
const asset = (Name: string, of: number): Record<string, unknown> =>
    ({ Name, Description: `The ${Name}`, Group: GROUPS[of], Enable: true, Wear: true, Random: true, Visible: true, Effect: [], Value: 0 });
const ASSETS = [asset("Rope", 0), asset("Gag", 1), asset("Tape", 2), asset("Dress", 3)];

const conditions = { removeLabel: "Switch off", get: () => ({}), set: () => {}, canEdit: () => true };
const TWICE = (component: Component, props: Record<string, unknown> = {}): [Component, Record<string, unknown>][] =>
    [[component, props], [component, { ...props, member: STRANGER }]];
export const SCREENS: Record<string, [Component, Record<string, unknown>][]> = {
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
    ReportPage: [[ReportPage, {}]],
    ReportsView: [[ReportsView, {}]],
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

/** What went wrong on a page since it was last emptied. */
export const broken: string[] = [];
export let nav: Navigator;

/** Opens a screen, and whatever it opens on top of itself. */
export function open(component: Component, props: Record<string, unknown>): { page: FakeNode; close: () => void } {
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
export async function useAll(name: string, component: Component, props: Record<string, unknown>, times = 150): Promise<void> {
    broken.length = 0;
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
    // What the random clicks left unsent, which the window throws away when it closes
    discardPendingRuleEdits(STRANGER);
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: () => Promise.resolve(), readText: () => Promise.resolve("") } } });
    const player = g.Player as Record<string, unknown>;
    Object.assign(player, {
        AssetFamily: "Female3DCG", Appearance: [{ Asset: ASSETS[0], Color: "Default" }], Crafting: [{ Item: "Gag", Name: "My gag", Property: "Normal", Color: "" }],
        IsPlayer: () => true, IsBlind: () => false, GetBlindLevel: () => 0, ID: 0, ItemPermission: 2, OnlineSettings: {}, ExtensionSettings: {},
    });
    const them = {
        MemberNumber: STRANGER, Name: "Stranger", Nickname: "", ID: 7, IsPlayer: () => false, CanInteract: () => true, Appearance: [{ Asset: ASSETS[3], Color: "#FFF" }], AssetFamily: "Female3DCG",
    };
    // The real one, so screens hear about changes as they do in the club; before the modules listen to it
    const events = new EventBus();
    Object.assign(parent.Events, { on: events.on.bind(events), emit: events.emit.bind(events) });
    Object.assign(parent.Storage, {
        Trouble: null, Data: { modules: {} }, confirmWipe: () => Promise.resolve(false), wipe: () => {},
    });
    Object.assign(g, {
        Document: class {}, ShadowRoot: class {}, CharacterSetFacialExpression: () => {}, PoseSetActive: () => {}, ChatSearchStart: () => {}, CommonGetScreen: () => ["Online", "ChatRoom"], CommonSetScreen: () => {}, ChatRoomLeave: () => {}, ServerCharacterNicknameRegex: /^[a-zA-Z\s]*$/, ChatRoomPlayerCanJoin: () => true,
        document: answeringDocument(), innerWidth: 1600, innerHeight: 900,
        Asset: ASSETS, AssetGroup: GROUPS, ChatRoomCharacter: [player, them],
        AssetGet: (_family: string, of: string, name: string) => ASSETS.find((a) => a.Name === name && (a.Group as { Name: string }).Name === of) ?? null,
        AssetGroupGet: (_family: string, name: string) => GROUPS.find((x) => (x as { Name: string }).Name === name) ?? null,
        ServerBundledItemFromAppearanceItem: ({ Asset: { Name, Group } }: Item) => ({ Name, Group: Group.Name }),
        ServerBundledItemToAppearanceItem: (_family: string, raw: { Name: string; Group: string }) => {
            const known = ASSETS.find((a) => a.Name === raw.Name && (a.Group as { Name: string }).Name === raw.Group);
            return known ? { Asset: known } : null;
        },
        // Nothing is drawn here, but everything around it runs
        CharacterLoadSimple: () => ({ Appearance: [], MustDraw: false, Canvas: null }), InventoryReplaceAppearance: () => {}, CharacterRefresh: () => {},
        CharacterDelete: () => {}, ServerAppearanceBundle: () => [],
        OnlineGameAllowChange: () => true,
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
    other.BCSVersion = "0.3.0";
    openToAll();
    other.BCSData = Object.fromEntries(Object.values(modules).map((module) => [module.Slug, structuredClone(module.Data)]));
});
afterEach(() => { bets.Unload(); });

export { WindowFrame };
