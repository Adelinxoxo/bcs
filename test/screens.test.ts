import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import BetTable from "@/ui/screens/BetTable.vue";
import EternalView from "@/ui/screens/EternalView.vue";
import RuleConfig from "@/ui/screens/RuleConfig.vue";
import { settle, tick } from "./dom";
import type { FakeNode } from "./dom";
import { ME, OWNER, STRANGER, bets, core, eternal, g, modules, sent, strict } from "./world";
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
