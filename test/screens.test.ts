import { outfitToCode, outfitsToFile } from "@/system/bets/OutfitFile";
import { AccountStore } from "@/system/storage/AccountStore";
import { pack, unpack } from "@/utils/Pack";
import type { RestraintSet } from "@/system/bets/BetTypes";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import AuthorityPage from "@/ui/screens/Authority.vue";
import BetTable from "@/ui/screens/BetTable.vue";
import BetsPage from "@/ui/screens/BetsPage.vue";
import EternalView from "@/ui/screens/EternalView.vue";
import RestraintSets from "@/ui/screens/RestraintSets.vue";
import CursesList from "@/ui/screens/CursesList.vue";
import HomePage from "@/ui/screens/HomePage.vue";
import ReportPage from "@/ui/screens/ReportPage.vue";
import ReportsView from "@/ui/screens/ReportsView.vue";
import RuleConfig from "@/ui/screens/RuleConfig.vue";
import RulePresets from "@/ui/screens/RulePresets.vue";
import RulesPage from "@/ui/screens/RulesPage.vue";
import { CHANGES } from "@/system/Changes";
import { REPORTS_TO } from "@/system/Constants";
import type Reports from "@/modules/Reports";
import { settle, tick } from "./dom";
import type { FakeNode } from "./dom";
import { ME, OWNER, STRANGER, authority, bets, core, eternal, g, modules, sent, strict } from "./world";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import { modalTyped } from "@/gui/Modal";
import type { SetItem, Stake } from "@/system/bets/BetTypes";
import { SCREENS, WindowFrame, broken, open, useAll } from "./window";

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
    broken.length = 0;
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
    await choose(page, "What to save", "only the restraints");
    await choose(page, "Whose", "myself");
    await press(page, "Save");
    assert.deepEqual(bets.Sets.map((set) => set.items.map((item) => item.asset)), [["Rope"]]);
    await press(page, "Pick restraints yourself");
    await choose(page, "Body part", "Mouth");
    await press(page, "The Gag");
    await press(page, "Save this set");
    assert.equal(bets.Sets.length, 2);
    await type(page, "Find an item", "tape");
    await press(page, "The Tape");
    assert.equal(bets.Sets.some((set) => set.items.length === 2), true);
    await press(page, "Add something");
    await press(page, "Restraints");
    await press(page, "Put it on the table");
    assert.equal(onTable().kind, "set");
});

test("an outfit can be saved from somebody at the table and lost right away", async () => {
    const page = await sitDown();
    await press(page, "Add something");
    await press(page, "Outfit");
    assert.match(page.textContent, /no saved outfit yet/);
    // The only other one in the room is chosen already
    await press(page, "Save");
    assert.deepEqual(bets.Sets.map((set) => [set.items.length, set.clothes!.map((piece) => piece.asset)]), [[0, ["Dress"]]]);
    assert.match(page.textContent, /1 piece of clothing/);
    await press(page, "Put it on the table");
    const stake = onTable() as { kind: string; clothes?: { asset: string }[] };
    assert.deepEqual([stake.kind, stake.clothes!.map((piece) => piece.asset)], ["set", ["Dress"]]);
    assert.match(page.textContent, /the outfit "Test/);
});

test("outfits go into a file and come back, also from a backup of BCOM", async () => {
    const wearing = (g.ChatRoomCharacter as Character[])[1]!.Appearance;
    const doll = bets.saveWorn(wearing, "Doll", true);
    assert.ok(typeof doll !== "string");
    const file = outfitsToFile(bets.Sets);
    assert.deepEqual(bets.addOutfits(file), { added: [], known: 1, broken: 0, noRoom: [] });
    bets.changeSet(doll.id, null);
    assert.equal(bets.Sets.length, 0);
    assert.deepEqual(bets.addOutfits(file)!.added.map((set) => [set.name, set.clothes!.length]), [["Doll", 1]]);

    const code = JSON.stringify([{ Group: "Cloth", Name: "Dress" }, { Group: "ItemArms", Name: "Rope" }]);
    const backup = JSON.stringify({ version: "1", memberNumber: 5, data: { folders: ["Main"], settings: {}, outfits: [{ name: "Doll", folder: "Main", data: code }, { name: "Odd", data: "?" }] } });
    const result = bets.addOutfits(backup)!;
    assert.deepEqual([result.added.map((set) => [set.name, set.items.length]), result.broken], [[["Doll (2)", 1]], 1]);
    // One outfit as a code goes both ways
    assert.deepEqual(bets.addOutfits(outfitToCode(result.added[0]!)), { added: [], known: 1, broken: 0, noRoom: [] });
    for (const wrong of ["", "hello", "{}", '{"bcs":"rules"}', '{"data":{"outfits":5}}']) {
        assert.equal(bets.addOutfits(wrong), null, wrong);
    }
});

test("only as many outfits as there is room for are added, and the rest is named", () => {
    const wearing = (g.ChatRoomCharacter as Character[])[1]!.Appearance;
    const one = bets.saveWorn(wearing, "x", true) as RestraintSet;
    const many = Array.from({ length: 120 }, (_, i) => ({ ...one, name: `Outfit ${i}`, clothes: [{ ...one.clothes![0]!, color: `#${i}` as ItemColor }] }));
    const result = bets.addOutfits(outfitsToFile(many))!;
    assert.deepEqual([bets.Sets.length, result.added.length, result.noRoom.length], [100, 99, 21]);
    assert.equal(result.noRoom[0], "Outfit 99");
    for (const set of [...bets.Sets]) {
        bets.changeSet(set.id, null);
    }
    // Nothing in it repeats, so it cannot be packed much smaller
    let seed = 1;
    const noise = (): string => Array.from({ length: 20_000 }, () => String.fromCharCode(97 + (seed = (seed * 48271) % 2147483647) % 26)).join("");
    const big = many.slice(0, 20).map((set) => ({ ...set, clothes: [{ ...set.clothes[0]!, property: { Text: noise() } as ItemProperties }] }));
    const some = bets.addOutfits(outfitsToFile(big))!;
    assert.ok(some.added.length > 3 && some.noRoom.length > 0 && some.added.length + some.noRoom.length === 20, `${some.added.length}`);
    assert.equal(bets.Sets.length, some.added.length);
});

test("outfits are packed small, with every letter kept", () => {
    const text = JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ name: `Püppchen ♥ 人形 👗 "${i}"`, asset: "LatexCatsuit", color: ["#161616", "Default"] })));
    assert.equal(unpack(pack(text)), text);
    assert.equal(unpack(pack("")), "");
    assert.ok(pack(text).length < LZString.compressToBase64(text).length / 2, `${pack(text).length}`);
    assert.match(pack(text), /^[A-Za-z0-9+/=]+$/);
    // Damaged on the way: no outfits, but nothing breaks
    const account = (g.Player as { ExtensionSettings: Record<string, string | null> }).ExtensionSettings;
    const before = account.BCSOutfits;
    for (const broken of ["", "?", "abcd", pack(text).slice(0, 200), pack("5"), pack("null")]) {
        account.BCSOutfits = broken;
        assert.deepEqual(new AccountStore<RestraintSet>("BCSOutfits").items, [], broken.slice(0, 10));
    }
    account.BCSOutfits = before ?? null;
});

test("outfits have a place of their own, move there once, and survive a lost connection", () => {
    const wearing = (g.ChatRoomCharacter as Character[])[1]!.Appearance;
    const account = (g.Player as { ExtensionSettings: Record<string, string | null> }).ExtensionSettings;
    const copies: Record<string, string> = {};
    const real = g.localStorage;
    g.localStorage = { getItem: (key: string) => copies[key] ?? null, setItem: (key: string, text: string) => { copies[key] = text; }, removeItem: (key: string) => { delete copies[key]; } };
    try {
        // As 0.2.2 kept them
        bets.Data.sets = [{ id: "old", name: "Ropes", items: [{ group: "ItemArms", asset: "Rope", name: "Rope", strict: false }] }];
        bets.Load();
        assert.deepEqual([bets.Sets.map((set) => set.name), bets.Data.sets], [["Ropes"], []]);
        const before = account.BCSOutfits!;
        bets.saveWorn(wearing, "Doll", true);
        assert.notEqual(account.BCSOutfits, before);
        // The last change never got to the server
        account.BCSOutfits = before;
        assert.deepEqual(new AccountStore<RestraintSet>("BCSOutfits").items.map((set) => set.name), ["Ropes", "Doll"]);
        assert.notEqual(account.BCSOutfits, before, "and now it is sent after all");
        // Everything is deleted here, and another computer still has its old copy
        const old = { ...copies };
        bets.forgetSets();
        assert.deepEqual([Object.keys(copies), bets.Sets], [[], []]);
        Object.assign(copies, old);
        assert.deepEqual(new AccountStore<RestraintSet>("BCSOutfits").items, []);
        bets.saveWorn(wearing, "New", true);
        Object.assign(copies, old);
        assert.deepEqual(new AccountStore<RestraintSet>("BCSOutfits").items.map((set) => set.name), ["New"]);
    } finally {
        g.localStorage = real;
    }
});

test("the bet table can be used by somebody who clicks on everything", async () => {
    await sitDown();
    await useAll("BetTable", BetTable, {}, 400);
});

test("whoever sees nothing does not learn from the outfits or the bets who is there", async () => {
    const player = g.Player as { GetBlindLevel(): number; GameplaySettings: Record<string, unknown> };
    const [sees, settings, inRoom] = [player.GetBlindLevel, player.GameplaySettings, g.ServerPlayerIsInChatRoom];
    g.ServerPlayerIsInChatRoom = () => true;
    const names = (): string => {
        const { page, close } = open(BetsPage, {});
        const text = page.textContent;
        close();
        return text;
    };
    try {
        assert.match(names(), /Stranger/);
        const { page, close } = open(BetsPage, {});
        const whose = page.all().find((node) => node.props["aria-label"] === "Whose" || node.props["ariaLabel"] === "Whose")!;
        const chosen = (): string | undefined => whose.options[whose.selectedIndex]?.textContent;
        assert.equal(chosen(), "Stranger");
        player.GetBlindLevel = () => 3;
        player.GameplaySettings = { ...settings, BlindDisableExamine: true };
        assert.doesNotMatch(names(), /Stranger/);
        core.Events.emit("roomMembersChanged", undefined);
        await settle();
        assert.equal(chosen(), "myself");
        close();
    } finally {
        player.GetBlindLevel = sees;
        player.GameplaySettings = settings;
        g.ServerPlayerIsInChatRoom = inRoom;
    }
});

test("a search never hides outfits once its field is gone", async () => {
    const item = (n: number): SetItem => ({ group: "ItemArms", asset: "Rope", name: `Rope ${n}`, strict: false }) as SetItem;
    const ids = Array.from({ length: 9 }, (_, n) => (bets.saveSet(`Set ${n}`, [item(n)]) as RestraintSet).id);
    const { page, close } = open(RestraintSets, {});
    const field = page.all().find((node) => node.props["aria-label"] === "Find an outfit" || node.props["ariaLabel"] === "Find an outfit")!;
    field.value = "Set 1";
    field.listeners["input"]!.forEach((listen) => listen({ target: field }));
    await settle();
    assert.doesNotMatch(page.textContent, /Set 2/);
    bets.changeSet(ids[8]!, null);
    await settle();
    assert.match(page.textContent, /Set 2/);
    close();
});

test("the message about an update shows five whole lines", () => {
    for (const line of CHANGES[0]!.changes.slice(0, 5)) {
        assert.ok(line.length <= 200, `${line.length}: ${line}`);
    }
    assert.equal(CHANGES[0]!.version, (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version);
});

test("with the Dominant setup everything can be put on oneself, and it says that nobody else can", () => {
    const main = core.ModuleManager.getModule("core") as unknown as { getPreset(): string };
    const real = main.getPreset;
    const player = g.Player as { Ownership: unknown };
    const owner = player.Ownership;
    player.Ownership = null;
    authority.setSetting("curses.edit.self", true);
    authority.setSetting("rules.edit.self", true);
    const clickable = (page: FakeNode, text: string): boolean => page.all()
        .some((node) => node.tag === "button" && node.textContent.startsWith(text) && node.props["disabled"] !== true && node.props["disabled"] !== "");
    try {
        for (const dominant of [false, true]) {
            main.getPreset = () => (dominant ? "Dominant" : "Switch");
            for (const [component, button] of [[RulesPage, "DollA toy"], [RulePresets, "Use"]] as const) {
                const { page, close } = open(component, {});
                assert.equal(clickable(page, button), true, `${button} ${dominant}`);
                assert.equal(page.textContent.includes("nobody else can put rules on you, unless you allow it"), dominant, button);
                close();
            }
            const { page, close } = open(CursesList, {});
            assert.equal(clickable(page, "Curse a body part"), true);
            assert.equal(page.textContent.includes("nobody else can curse you"), dominant);
            close();
            const permissions = open(AuthorityPage, {});
            assert.equal(permissions.page.textContent.includes("so most of it says Nobody until you allow more"), dominant);
            permissions.close();
        }
    } finally {
        main.getPreset = real;
        player.Ownership = owner;
    }
});

test("a report is sent with a click, waits where it can be seen, and shows up for whoever works on BCS", async (t) => {
    const reports = modules.reports as Reports;
    let { page, close } = open(ReportPage, {});
    const send = (): FakeNode => find(page, "button", "Send it");
    assert.equal(send().props["disabled"], true, "not without a word about what happened");
    const field = page.all().find((node) => node.tag === "textarea")!;
    field.value = "The Pet preset did nothing";
    field.fire("input");
    await settle();
    assert.equal(send().props["disabled"], false);
    send().click();
    await settle();
    assert.match(page.textContent, /Sending\.\.\./);
    assert.match(page.textContent, /Still waiting/);
    assert.match(reports.Waiting[0]!.text, /The Pet preset did nothing/);
    assert.match(reports.Waiting[0]!.text, /BCS \d/);
    // Nobody is there for a while
    const real = Date.now;
    t.after(() => { Date.now = real; });
    Date.now = () => real() + 20_000;
    await new Promise((resolve) => { setTimeout(resolve, 1100); });
    await settle();
    assert.match(page.textContent, /could not be sent right now/);
    const { id, at, text } = reports.Waiting[0]!;
    (reports as unknown as { arrived(id: string): void }).arrived(id);
    await settle();
    assert.match(page.textContent, /It has arrived/);
    assert.equal(/Still waiting/.test(page.textContent), false);
    close();
    // Home of everybody, and of the account that gets them
    ({ page, close } = open(HomePage, {}));
    assert.equal(page.textContent.includes("Reports from players"), false);
    close();
    (g.Player as { MemberNumber: number }).MemberNumber = REPORTS_TO;
    (reports as unknown as { onReport(from: number, name: string, report: object): void }).onReport(STRANGER, "Stranger", { id, at, text });
    ({ page, close } = open(HomePage, {}));
    assert.match(page.textContent, /Reports from players\s*1 new/);
    close();
    ({ page, close } = open(ReportsView, {}));
    assert.match(page.textContent, /Stranger \(9\).*New.*The Pet preset did nothing/s);
    close();
    ({ page, close } = open(ReportsView, {}));
    assert.equal(/New/.test(page.textContent), false, "it was read");
    find(page, "button", "Delete").click();
    await settle();
    assert.equal(reports.Received.length, 1, "asks first");
    find(page, "button", "Really delete?").click();
    await settle();
    assert.match(page.textContent, /Nothing yet/);
    close();
    assert.deepEqual(broken, []);
});
