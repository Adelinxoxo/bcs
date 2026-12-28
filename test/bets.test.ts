import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { OWN_WAY_OUT, SHOW_MS } from "@/modules/Bets";
import type { TableEdit } from "@/modules/Bets";
import { cleanStake, countedRules, stakeText, tooMuch, toss } from "@/system/bets/BetTypes";
import { outfitFromCode } from "@/system/bets/Outfit";
import { RULE_PRESETS } from "@/system/rules/RulePresets";
import type { Stake } from "@/system/bets/BetTypes";
import { curseSleeps, hasOwnCurse } from "@/system/bets/Lscg";
import { hex, sha256 } from "@/utils/Crypto";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import { adoptRestoredState, wearSpec } from "@/system/curses/CurseTypes";
import type { CurseItemSpec } from "@/system/curses/CurseTypes";
import { DAY, HOUR } from "@/utils/Duration";
import { ME, OWNER, STRANGER, SUMMON, TALK, bets, command, core, eternal, g, hookResult, openToAll, rules, runHook, sent, authority } from "./world";

type Said = { message: string; action?: string; [key: string]: unknown };
const said = (action: string): Said[] => sent.map((m) => m.data.Dictionary as Said)
    .filter((d) => d?.message === "Bet" && d.action === action);
const last = (action: string): Said => said(action).at(-1)!;
const roomHeard = (text: string): boolean => sent.some((m) => JSON.stringify(m.data).includes(text));
const player = (): { Ownership: unknown; Appearance: Item[] } => g.Player as never;

const character = (member: number, more: object = {}): Character =>
    ({ MemberNumber: member, Name: `M${member}`, IsPlayer: () => false, CanInteract: () => true, ...more }) as unknown as Character;
let them: Character;
const receive = (content: object, sender = them): Promise<void> => {
    (bets as unknown as { onMessage(s: Character, c: unknown): void }).onMessage(sender, { message: "Bet", id: bets.Table?.id, ...content });
    return bets.settled();
};
const later = (ms: number): void => { g.CurrentTime = (g.CurrentTime as number) + ms; };

interface Worn { Asset: { Name: string; Group: { Name: string } }; Property?: object; Craft?: object }
let worn: Map<string, Worn>;
const CLOTHES = ["Cloth", "Hat", "Shoes", "TailStraps"];
/** Groups as the game has them: clothes, a tail that counts as cosplay, and what belongs to the face and body. */
const groupOf = (name: string): object => ({
    Name: name, Category: name.startsWith("Item") ? "Item" : "Appearance", Clothing: [...CLOTHES, "EyeShadow"].includes(name),
    AllowNone: name !== "HairFront", BodyCosplay: name === "TailStraps",
});
let blocked: string[];

/** What the player was asked before a toss, and how they answer; no answer unless a test gives one. */
let asked: { text: string; withdrawn: AbortSignal; danger: boolean; answer: (yes: boolean) => void }[] = [];
let beeps: string[] = [];

beforeEach(() => {
    asked = [];
    beeps = [];
    bets.askStart = (text, withdrawn, danger) => new Promise((resolve) => { asked.push({ text, withdrawn, danger, answer: resolve }); });
    g.ServerShowBeep = (text: string) => { beeps.push(text); };
    core.Data.firstRun = false;
    bets.Load();
    them = character(STRANGER);
    g.ChatRoomCharacter = [g.Player, them];
    g.ServerPlayerIsInChatRoom = () => true;
    // The rest of a toss is only for show; the tests look at what is decided
    g.setTimeout = ((run: () => void) => { waiting.push(run); return 0; }) as never;
    waiting = [];
    worn = new Map();
    blocked = [];
    player().Appearance = [];
    Object.assign(g, {
        AssetGet: (_f: string, group: string, name: string) => (name.startsWith("No") ? null
            : { Name: name, Description: name, IsLock: name.endsWith("Padlock"), OwnerOnly: name === "SlaveCollar", Group: groupOf(group) }),
        AssetGroup: ["ItemArms", "ItemMouth", "ItemNeck", ...CLOTHES, "EyeShadow", "HairFront"].map(groupOf), OnlineGameAllowChange: () => true, CurrentScreen: "ChatRoom",
        InventoryGet: (_c: unknown, group: string) => worn.get(group) ?? null,
        // As in the game: what the item itself is worth comes on top
        InventoryWear: (_c: unknown, name: string, group: string, _col: unknown, difficulty: number | null, _m: unknown, craft: object) => {
            const item = { Asset: { Name: name, Group: groupOf(group) }, Craft: craft, Color: _col, Difficulty: 2 + (difficulty ?? 0) };
            worn.set(group, item);
            return item;
        },
        InventoryRemove: (_c: unknown, group: string) => { worn.delete(group); },
        InventoryIsPermissionBlocked: (_c: unknown, name: string) => blocked.includes(name),
        InventoryOwnerOnlyItem: (item: Worn) => item.Asset.Name === "OwnersCollar",
        InventoryLoverOnlyItem: () => false, InventoryFamilyOnlyItem: () => false,
        InventoryItemHasEffect: (item: { Asset: { Effect?: string[] } }, effect: string) => item.Asset.Effect?.includes(effect) === true,
        ValidationSanitizeProperties: () => false, CharacterRefresh: () => {}, ChatRoomCharacterUpdate: () => {},
    });
});
const realTimeout = globalThis.setTimeout;
let waiting: (() => void)[] = [];
const show = (): void => { waiting.splice(0).forEach((run) => run()); };
afterEach(() => { g.setTimeout = realTimeout; bets.Unload(); });

/** The player starts a bet and the other one sits down. */
async function sitDown(): Promise<void> {
    assert.equal(bets.ask(STRANGER), null);
    await receive({ action: "join" });
    assert.equal(bets.Phase, "open");
}
async function put(edit: TableEdit): Promise<void> {
    bets.edit(edit);
    await bets.settled();
}
const rule = (who: number, minutes = 60, id = TALK): TableEdit => ({ add: { kind: "rules", name: "x", who, minutes, rules: { [id]: {} } } });
const set = (who: number, more: object = {}): TableEdit => ({
    add: {
        kind: "set", name: "Ropes", who, minutes: 60,
        items: [{ group: "ItemArms", asset: "Rope", name: "My rope" }, { group: "ItemMouth", asset: "Gag", name: "My gag" }],
        ...more,
    },
});

/** Plays the other side honestly, with a secret that makes the player win or lose. */
async function play(win: boolean): Promise<void> {
    await bets.agree();
    const table = bets.Table!;
    const mine = (bets as unknown as { mine: { secret: string } }).mine.secret;
    let secret: string;
    for (let i = 0; ; i++) {
        secret = `s${i}`;
        const secrets = table.seats[0].member === ME ? [mine, secret] : [secret, mine];
        const outcome = toss(table.game, await sha256([table.id, table.rev, ...secrets].join(":")));
        if ((table.seats[outcome.winner].member === ME) === win) {
            break;
        }
    }
    await receive({ action: "agree", table: last("agree").table, commit: hex(await sha256(secret)) });
    assert.equal(bets.Phase, "rolling");
    await receive({ action: "secret", secret });
    assert.equal(bets.Phase, "done");
    assert.equal(bets.Result!.won, win);
}

test("both sides get the same fair toss", async () => {
    for (const game of ["coin", "dice"] as const) {
        let first = 0;
        for (let i = 0; i < 4000; i++) {
            const outcome = toss(game, await sha256(`n${i}`));
            first += outcome.winner === 0 ? 1 : 0;
            if (outcome.rolls) {
                const [a, b] = outcome.rolls.map(([x, y]) => x + y) as [number, number];
                assert.equal(outcome.winner, a > b ? 0 : 1);
            }
        }
        assert.ok(first > 1850 && first < 2150, `${game}: ${first}`);
    }
    // Six times the same: the coin side of the bytes decides
    assert.equal(toss("dice", new Uint8Array(32)).winner, 0);
});

test("a lost rule stays on until its time is over, for everyone but the owner", async () => {
    openToAll();
    await sitDown();
    await put(rule(ME));
    await play(false);
    assert.equal(rules.peekRuleState(TALK).active, true);
    assert.equal(rules.ruleInEffect(TALK), true);
    rules.setRuleActive(TALK, false);
    assert.equal(rules.peekRuleState(TALK).active, true);
    assert.equal(rules.setRuleConditions(TALK, { roomNames: "nowhere" }), false);
    assert.equal(command(STRANGER, "setActive", TALK, false).ok, false);
    assert.notEqual(core.setupRefusal("Dominant"), null);
    show();
    assert.ok(roomHeard("Sub pays with"));
    later(HOUR + SHOW_MS);
    bets.tick();
    assert.equal(rules.peekRuleState(TALK).active, false);
    assert.equal(bets.Debts.length, 0);
});

test("winning costs the player nothing, and the other one pays on their side", async () => {
    await sitDown();
    await put(rule(ME));
    await put(rule(STRANGER));
    await play(true);
    assert.equal(rules.peekRuleState(TALK).active, false);
    assert.equal(bets.Debts.length, 0);
});

test("a lost rule cannot be weakened beforehand, and the old settings come back", async () => {
    const TIE = "items.tyingOthers";
    openToAll();
    rules.setRuleSetting(TIE, "onlyDominants", true);
    await sitDown();
    await put(rule(ME, 60, TIE));
    await play(false);
    assert.equal(rules.peekRuleState(TIE).settings?.onlyDominants, false);
    later(HOUR + SHOW_MS);
    bets.tick();
    assert.equal(rules.peekRuleState(TIE).active, false);
    assert.equal(rules.peekRuleState(TIE).settings?.onlyDominants, true);
});

test("the owner can end a bet, and their own change survives it", async () => {
    await sitDown();
    await put(rule(ME));
    await put(rule(ME, 60, SUMMON));
    await play(false);
    assert.equal(command(OWNER, "setActive", TALK, false).ok, true);
    assert.equal(rules.peekRuleState(TALK).active, false);
    assert.equal(bets.Debts.length, 1);
    await receive({ action: "letOff", debt: bets.Debts[0]!.id }, character(50));
    assert.equal(bets.Debts.length, 1, "not just anyone");
    await receive({ action: "letOff", debt: bets.Debts[0]!.id }, character(OWNER));
    assert.equal(bets.Debts.length, 0);
    assert.equal(rules.peekRuleState(SUMMON).active, false);
});

test("two bets about one rule: it ends with the last one, as it was before the first", async () => {
    await sitDown();
    await put(rule(ME, 60));
    await put(rule(ME, 180));
    await play(false);
    later(HOUR + SHOW_MS);
    bets.tick();
    assert.equal(rules.peekRuleState(TALK).active, true);
    later(2 * HOUR);
    bets.tick();
    assert.equal(rules.peekRuleState(TALK).active, false);
});

test("what the owner locked is never at stake", async () => {
    command(OWNER, "setOwnerLock", TALK, true);
    await sitDown();
    await put(rule(ME));
    assert.equal(bets.Table!.stakes.length, 0);
    assert.match(bets.Note, /owner has locked/);
    command(OWNER, "setOwnerLock", TALK, false);
    authority.setSetting("bets.join.role", "BC Owner");
    bets.leave();
    assert.match(bets.ask(STRANGER)!, /does not allow/);
});

test("a guest hears at once why their own offer does not count", async () => {
    command(OWNER, "setOwnerLock", TALK, true);
    core.askPlayer = () => Promise.resolve(true);
    await (bets as unknown as { asked(s: Character, n: number, c: unknown): Promise<void> })
        .asked(them, STRANGER, { message: "Bet", action: "ask", table: { id: "g9" } });
    assert.equal(bets.Phase, "open");
    assert.equal(bets.cannotBet(TALK, ME), true);
    assert.equal(bets.cannotBet(SUMMON, ME), false);
    bets.edit(rule(ME));
    assert.match(bets.Note, /owner has locked these rules/);
    bets.edit(rule(ME, 60, SUMMON));
    assert.equal(bets.Note, "");
});

test("any change asks both again, and an old yes does not count", async () => {
    await sitDown();
    await put(rule(ME));
    await bets.agree();
    assert.equal(bets.IAgreed, true);
    const old = last("agree").table;
    await receive({ action: "edit", edit: { add: { kind: "rules", name: "y", who: ME, minutes: 0, rules: { [SUMMON]: {} } } } });
    assert.equal(bets.IAgreed, false);
    await receive({ action: "agree", table: old, commit: hex(await sha256("s")) });
    assert.equal(bets.TheyAgreed, false);
    assert.equal(bets.Table!.stakes.at(-1)!.by, STRANGER);
});

const theySayYes = async (secret = "s"): Promise<void> => {
    const { id, seats, game, aloud, stakes, rev } = bets.Table!;
    const list = JSON.stringify([id, seats.map((seat) => seat.member), game, aloud, rev, stakes]);
    await receive({ action: "agree", table: hex(await sha256(list)), commit: hex(await sha256(secret)) });
};
const answer = async (yes: boolean): Promise<void> => {
    asked.at(-1)!.answer(yes);
    await new Promise((resolve) => { realTimeout(resolve, 5); });
    await bets.settled();
};

test("the other one is ready: the player is asked with everything that is at stake, and can start right there", async () => {
    await sitDown();
    await put(rule(ME));
    await put(set(STRANGER));
    await theySayYes();
    assert.equal(asked.length, 1);
    assert.match(asked[0]!.text, /is ready to start the bet\.\n\nIf you lose:\n- .+\n\nIf .+ loses:\n- .*My rope/);
    assert.equal(asked[0]!.danger, false);
    assert.ok(beeps.some((text) => text.includes("is ready to start")));
    await answer(true);
    assert.equal(bets.Phase, "rolling");
    assert.equal(said("secret").length, 1);
    await receive({ action: "secret", secret: "s" });
    assert.equal(bets.Phase, "done");
});

test("not yet: the other one hears it, and nothing starts", async () => {
    await sitDown();
    await put(rule(ME));
    await theySayYes();
    await answer(false);
    assert.equal(bets.Phase, "open");
    assert.equal(bets.IAgreed, false);
    assert.equal(said("notYet").length, 1);
    // They can still agree on the page
    await bets.agree();
    assert.equal(bets.Phase, "rolling");
});

test("the question goes away when it is settled or out of date", async () => {
    await sitDown();
    await put(rule(ME));
    const settledBy: (() => Promise<unknown>)[] = [
        () => receive({ action: "think" }),
        () => put(set(STRANGER)),
        () => receive({ action: "edit", edit: { game: "dice" } }),
        () => bets.agree(),
    ];
    for (const settle of settledBy) {
        await theySayYes();
        const question = asked.at(-1)!;
        assert.equal(question.withdrawn.aborted, false);
        await settle();
        assert.equal(question.withdrawn.aborted, true, String(settle));
        const before = said("agree").length;
        await answer(true);
        assert.equal(said("agree").length, before, "a late yes is no yes to another list");
    }
    assert.equal(asked.length, settledBy.length);
    assert.equal(said("notYet").length, 0);
});

test("whoever waits hears that the other one is not ready, or changed the list", async () => {
    await sitDown();
    await put(rule(ME));
    await receive({ action: "notYet" });
    assert.equal(bets.NotYet, false, "nobody was asked");
    await bets.agree();
    await receive({ action: "notYet" });
    assert.equal(bets.NotYet, true);
    assert.ok(beeps.at(-1)!.includes("not ready"));
    await receive({ action: "edit", edit: { game: "dice" } });
    assert.match(bets.Note, /changed what is at stake\. Have a look and agree again/);
    assert.ok(beeps.at(-1)!.includes("changed what is at stake"));
    await bets.agree();
    assert.deepEqual([bets.Note, bets.NotYet], ["", false]);
    const heard = beeps.length;
    await put({ game: "coin" });
    assert.equal(beeps.length, heard, "their own change is no news");
});

test("a guest hears about changes of the other one too, not about their own", async () => {
    core.askPlayer = () => Promise.resolve(true);
    await (bets as unknown as { asked(s: Character, n: number, c: unknown): Promise<void> })
        .asked(them, STRANGER, { message: "Bet", action: "ask", table: { id: "t1" } });
    const stake = cleanStake({ id: "a", who: ME, by: STRANGER, kind: "rules", name: "x", minutes: 60, rules: { [TALK]: {} } }, [ME, STRANGER]);
    const list = (rev: number): Promise<void> => receive({ action: "table", table: { stakes: [stake], game: "coin", aloud: true, rev } });
    await list(1);
    await bets.agree();
    await put({ aloud: false });
    await list(2);
    assert.equal(bets.Note, "");
    await bets.agree();
    await list(3);
    assert.match(bets.Note, /changed what is at stake/);
});

test("starting a bet about the own freedom is asked in red, with what it means", async () => {
    player().Ownership = null;
    (g.Player as { Owner: string }).Owner = "";
    await sitDown();
    await put({ add: { kind: "freedom", who: ME, minutes: 0 } });
    assert.equal(bets.Table!.stakes.length, 1, bets.Note);
    await theySayYes();
    assert.equal(asked[0]!.danger, true);
    assert.match(asked[0]!.text, /You are betting your freedom\. If you lose, you become/);
});

test("whoever changes their secret number ends the bet, and nothing is lost", async () => {
    await sitDown();
    await put(rule(ME));
    await bets.agree();
    await receive({ action: "agree", table: last("agree").table, commit: hex(await sha256("one")) });
    await receive({ action: "secret", secret: "two" });
    assert.equal(bets.Table, null);
    assert.equal(bets.Debts.length, 0);
});

test("as a guest the player takes the list from the other one, but nothing impossible", async () => {
    core.askPlayer = () => Promise.resolve(true);
    await (bets as unknown as { asked(s: Character, n: number, c: unknown): Promise<void> })
        .asked(them, STRANGER, { message: "Bet", action: "ask", table: { id: "t1", game: "dice" } });
    assert.equal(bets.Phase, "open");
    const stake = (id: string, more: object): unknown => cleanStake({ id, who: ME, by: STRANGER, ...more }, [ME, STRANGER]);
    const good = stake("a", { kind: "rules", name: "x", minutes: 60, rules: { [TALK]: {} } });
    await receive({ action: "table", table: { stakes: [good, stake("b", { kind: "freedom" })], game: "dice", aloud: true, rev: 1 } });
    assert.deepEqual(said("edit").map((d) => d.edit), [{ remove: "b" }], "they have an owner");
    await receive({ action: "table", table: { stakes: [good], game: "dice", aloud: true, rev: 2 } });
    await play(false);
    assert.equal(bets.Debts.length, 1);
    assert.ok(bets.Result!.rolls);
});

test("an invitation that is taken back closes the question, and a late yes is answered", async () => {
    core.askPlayer = (_text, withdrawn) => new Promise((resolve) => withdrawn!.addEventListener("abort", () => resolve(true)));
    const thinking = (bets as unknown as { asked(s: Character, n: number, c: unknown): Promise<void> })
        .asked(them, STRANGER, { message: "Bet", action: "ask", table: { id: "t7" } });
    await receive({ action: "leave", id: "other" });
    const before = said("leave").length;
    await receive({ action: "leave", id: "t7" });
    await thinking;
    assert.equal(bets.Table, null, "nobody sits at an empty table");
    assert.equal(said("leave").length, before);

    await receive({ action: "join", id: "t8" });
    assert.equal(last("leave").id, "t8");
    assert.equal(last("leave").reason, "they changed their mind");

    // Taken back does not count as a no: they can ask again right away
    core.askPlayer = () => Promise.resolve(true);
    await (bets as unknown as { asked(s: Character, n: number, c: unknown): Promise<void> })
        .asked(them, STRANGER, { message: "Bet", action: "ask", table: { id: "t9" } });
    assert.equal(bets.Phase, "open");
});

test("a no keeps the player away from the table", async () => {
    core.askPlayer = () => Promise.resolve(false);
    await (bets as unknown as { asked(s: Character, n: number, c: unknown): Promise<void> })
        .asked(them, STRANGER, { message: "Bet", action: "ask", table: { id: "t1" } });
    assert.equal(bets.Table, null);
    assert.equal(last("leave").reason, "they said no");
});

test("a lost set goes on, comes back, leaves owner items alone and comes off", async () => {
    await sitDown();
    await put(set(ME));
    await play(false);
    worn.set("ItemMouth", { Asset: { Name: "OwnersCollar", Group: { Name: "ItemMouth" } } });
    bets.tick();
    assert.equal(worn.has("ItemArms"), false, "not before the coin has fallen");
    later(SHOW_MS);
    bets.tick();
    assert.equal(worn.get("ItemArms")!.Asset.Name, "Rope");
    assert.equal(worn.get("ItemMouth")!.Asset.Name, "OwnersCollar");
    worn.delete("ItemArms");
    const late = Date.now() + 10_000;
    const real = Date.now;
    Date.now = () => late;
    bets.tick();
    Date.now = real;
    assert.equal(worn.has("ItemArms"), true);
    later(HOUR);
    bets.tick();
    assert.equal(worn.has("ItemArms"), false);
    assert.equal(worn.has("ItemMouth"), true);
});

test("a cursed piece goes on alone and then brings the others; blocked items stay away", async () => {
    blocked = ["Gag"];
    await sitDown();
    await put(set(ME, { cursed: "ItemArms", hidden: true, items: [
        { group: "ItemArms", asset: "Rope", name: "Pretty bracelet" }, { group: "ItemMouth", asset: "Gag", name: "g" }, { group: "ItemLegs", asset: "Belt", name: "b" },
    ] }));
    await play(false);
    show();
    assert.ok(roomHeard("a mystery item"));
    later(SHOW_MS);
    bets.tick();
    assert.deepEqual([...worn.keys()], ["ItemArms"]);
    later(6000);
    bets.tick();
    assert.ok(roomHeard("Pretty bracelet"));
    assert.deepEqual([...worn.keys()].sort(), ["ItemArms", "ItemLegs"]);
});

test("time: more when lost, less when won, and only what the winner may change gets shorter", async () => {
    const end = Date.now() + 5 * HOUR;
    const timer = (id: string): number => rules.peekRuleState(id).conditions!.timerEnd!;
    for (const id of [TALK, SUMMON]) {
        rules.setRuleActive(id, true);
        rules.setRuleConditions(id, { timerEnd: end });
    }
    await sitDown();
    await put({ add: { kind: "time", who: ME, minutes: 60, off: 60, start: 0 } });
    await play(true);
    assert.equal(timer(TALK), end, "a stranger may not shorten it");
    openToAll();
    command(OWNER, "setOwnerLock", SUMMON, true);
    await put({ again: true });
    await put({ add: { kind: "time", who: ME, minutes: 60, off: 60, start: 0 } });
    await play(true);
    assert.equal(timer(TALK), end - HOUR);
    assert.equal(timer(SUMMON), end, "the owner locked it");
    await put({ again: true });
    await put({ add: { kind: "time", who: ME, minutes: 120, off: 120, start: 0 } });
    await play(false);
    assert.equal(timer(TALK), end + HOUR);
});

test("a dominant plays for the time of their submissive: longer, or half of it", async () => {
    openToAll();
    const near = (id: string, wanted: number): void => {
        const left = rules.peekRuleState(id).conditions!.timerEnd! - Date.now();
        assert.ok(Math.abs(left - wanted) < 5000, `${left} is not ${wanted}`);
    };
    const time = (minutes: number, off: number, start = 0): TableEdit => ({ add: { kind: "time", who: ME, minutes, off, start } });
    rules.setRuleActive(TALK, true);
    await sitDown();
    await put(time(2880, 0));
    assert.equal(bets.Table!.stakes.length, 0, "nothing has an end");
    await put(time(2880, 0, 1440));
    assert.match(bets.timeOutlook(bets.Table!.stakes[0] as never), /1 day to go.*3 days when you lose.*12 hours when you win/);
    await play(true);
    near(TALK, DAY / 2);
    assert.match(bets.Result!.gained[0]!, /half the time/);
    show();
    assert.ok(roomHeard("wins half the time off everything with a timer"));
    await put({ again: true });
    await put(time(2880, 60));
    await play(false);
    near(TALK, 2.5 * DAY);
    await put({ again: true });
    await put(time(0, 0));
    await play(false);
    near(TALK, 5 * DAY);
    await put({ again: true });
    await put(time(43200, 0));
    await play(false);
    near(TALK, 30 * DAY);
});

test("a stranger gives no end to rules they may not change", async () => {
    rules.setRuleActive(TALK, true);
    await sitDown();
    await put({ add: { kind: "time", who: ME, minutes: 60, off: 0, start: 60 } });
    assert.equal(bets.Table!.stakes.length, 0);
    rules.setRuleConditions(TALK, { timerEnd: Date.now() + DAY });
    await put({ add: { kind: "time", who: ME, minutes: 60, off: 0, start: 0 } });
    assert.match(bets.timeOutlook(bets.Table!.stakes[0] as never), /stays as it is/);
    await play(true);
    assert.match(bets.Result!.gained[0]!, /stays as it is/);
});

test("double or nothing", async () => {
    await sitDown();
    await put({ add: { kind: "double", who: ME } });
    assert.equal(bets.Table!.stakes.length, 0, "nothing owed yet");
    await put(rule(ME));
    await play(false);
    const { until, since } = bets.Debts[0]!;
    await put({ again: true });
    await put({ add: { kind: "double", who: ME } });
    await play(false);
    assert.equal(bets.Debts[0]!.until, until! + (until! - since) + SHOW_MS);
    await put({ again: true });
    await put({ add: { kind: "double", who: ME } });
    await play(true);
    assert.equal(bets.Debts.length, 0);
    assert.equal(rules.peekRuleState(TALK).active, false);
});

test("something without an end can be ended by the loser after 7 days", async () => {
    await sitDown();
    await put(rule(ME, 0));
    await play(false);
    const { id } = bets.Debts[0]!;
    bets.endMyself(id);
    assert.equal(bets.Debts.length, 1);
    later(OWN_WAY_OUT + SHOW_MS);
    assert.ok(OWN_WAY_OUT === 7 * DAY);
    bets.endMyself(id);
    assert.equal(bets.Debts.length, 0);
});

test("freedom: only without an owner, only to the winner, only right after the bet", async () => {
    await sitDown();
    await put({ add: { kind: "freedom", who: ME } });
    assert.equal(bets.Table!.stakes.length, 0, "has an owner");
    player().Ownership = null;
    await put({ add: { kind: "freedom", who: ME } });
    assert.equal(bets.Table!.stakes.length, 1);
    const accepted = (): number => sent.filter((m) => m.event === "AccountOwnership" && JSON.stringify(m.data).includes("Accept")).length;
    await receive({ action: "collar" });
    assert.equal(accepted(), 0, "nothing was lost yet");
    await play(false);
    await receive({ action: "collar" }, character(50));
    assert.equal(accepted(), 0, "somebody else did not win it");
});

test("freedom: the loser accepts the winner's trial once, the winner offers it", async () => {
    player().Ownership = null;
    await sitDown();
    await put({ add: { kind: "freedom", who: ME } });
    await play(false);
    await receive({ action: "collar" });
    await receive({ action: "collar" });
    assert.deepEqual(sent.filter((m) => m.event === "AccountOwnership").map((m) => m.data), [{ MemberNumber: STRANGER, Action: "Accept" }]);
    await put({ again: true });
    await put({ add: { kind: "freedom", who: STRANGER } });
    await play(true);
    show();
    assert.deepEqual(sent.filter((m) => m.event === "AccountOwnership").at(-1)!.data, { MemberNumber: STRANGER, Action: "Propose" });
});

test("somebody with an owner cannot be asked for their freedom", async () => {
    them = character(STRANGER, { Ownership: { MemberNumber: 77, Stage: 0 } });
    g.ChatRoomCharacter = [g.Player, them];
    assert.ok(getChatroomCharacter(STRANGER));
    await sitDown();
    assert.match(bets.stakeRefusal({ kind: "freedom", who: STRANGER })!, /has an owner already/);
});

test("broken and oversized stakes never reach the table", () => {
    const players = [ME, STRANGER];
    const base = { id: "a", who: ME, by: STRANGER, name: "n", minutes: 5 };
    const bad: unknown[] = [
        null, { ...base, kind: "nope" }, { ...base, kind: "rules", rules: { "no.such.rule": {} } }, { ...base, who: 55, kind: "freedom" },
        { ...base, kind: "time", minutes: 0 }, { ...base, kind: "time", minutes: 1e9 }, { ...base, kind: "set", items: [] },
        { ...base, kind: "set", items: [{ group: "Cloth", asset: "Dress" }] }, { ...base, kind: "set", items: [{ group: "ItemMisc", asset: "ExclusivePadlock" }] }, { ...base, kind: "set", items: [{ group: "ItemArms", asset: "Rope", craft: { Description: "x".repeat(50_000) } }] },
    ];
    for (const raw of bad) {
        assert.equal(cleanStake(raw, players), null, JSON.stringify(raw)?.slice(0, 80));
    }
    const locked = cleanStake({ ...base, kind: "set", items: [{ group: "ItemArms", asset: "Rope", property: { LockedBy: "OwnerPadlock", Password: "X" } }] }, players) as Stake & { kind: "set" };
    assert.equal(locked.items[0]!.property, undefined);
});

test("walking out in the middle ends the bet without a loss", async () => {
    await sitDown();
    await put(rule(ME));
    g.ChatRoomCharacter = [g.Player];
    bets.tick();
    assert.equal(bets.Table, null);
    assert.equal(bets.Debts.length, 0);
    assert.equal(eternal.Collar, null);
});

const ownerChanges = (by: number, change: () => void): void => {
    runHook("ChatRoomSyncItem", [{ Source: by }], change);
};

const chat = (): string[] => (g.__chat as string[] | undefined) ?? [];
/** Lets enough real time pass for a lost item to go back on. */
const muchLater = (ms = 10_000): void => {
    const real = Date.now;
    const late = real() + ms;
    Date.now = () => late;
    bets.tick();
    Date.now = real;
};
async function lost(edit: TableEdit): Promise<void> {
    g.__chat = [];
    g.ChatRoomSendLocal = (html: string) => { chat().push(html); };
    // Nothing owed yet at login, so nothing to be reminded of
    bets.tick();
    await sitDown();
    await put(edit);
    await play(false);
    later(SHOW_MS);
    bets.tick();
}

test("anyone but the player takes a lost item off for good; the player learns why it goes back on", async () => {
    await lost(set(ME, { minutes: 0 }));
    assert.equal(worn.size, 2);
    worn.delete("ItemMouth");
    muchLater();
    assert.equal(worn.has("ItemMouth"), true);
    assert.match(chat().at(-1)!, /My gag.*lost it in a bet to M\d+.*Anyone else in the room can take it off you.*yourself under Bets in BCS in \d days/);
    assert.equal(bets.info(bets.Debts[0]!).left, undefined);
    ownerChanges(77, () => worn.delete("ItemMouth"));
    assert.deepEqual(bets.Debts[0]!.items.map((item) => item.group), ["ItemArms"]);
    assert.equal(bets.info(bets.Debts[0]!).left, "My rope");
    ownerChanges(OWNER, () => worn.delete("ItemArms"));
    assert.equal(bets.Debts.length, 0);
    muchLater();
    assert.equal(worn.size, 0);
});

test("what the owner or the one in sole control won, only they take off, and others are told why", async () => {
    await lost(set(ME));
    const nosy = character(77);
    (g.ChatRoomCharacter as Character[]).push(nosy);
    (bets.Debts[0] as { winner: number }).winner = OWNER;
    ownerChanges(77, () => worn.delete("ItemArms"));
    assert.equal(bets.Debts[0]!.items.length, 2);
    assert.equal(roomHeard("goes back on"), true);
    muchLater();
    assert.equal(worn.has("ItemArms"), true);
    const sole = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(authority), "SoleControl")!;
    Object.defineProperty(authority, "SoleControl", { configurable: true, get: () => STRANGER });
    (bets.Debts[0] as { winner: number }).winner = STRANGER;
    ownerChanges(77, () => worn.delete("ItemArms"));
    assert.equal(bets.Debts[0]!.items.length, 2);
    worn.set("ItemArms", { Asset: { Name: "Rope", Group: { Name: "ItemArms" } } });
    ownerChanges(STRANGER, () => worn.delete("ItemArms"));
    assert.equal(bets.Debts[0]!.items.length, 1);
    Object.defineProperty(authority, "SoleControl", { ...sole, configurable: true });
});

test("a lost rule says where it comes from, and the player is reminded once after login", async () => {
    await lost(rule(ME, 0));
    assert.match(rules.reasonFor(TALK), /you lost it in a bet to M9\. You can end it yourself/);
    assert.doesNotMatch(rules.reasonFor(SUMMON), /bet/);
    (bets as unknown as { reminded: boolean }).reminded = false;
    bets.tick();
    bets.tick();
    assert.equal(chat().filter((line) => line.includes("You still have a lost bet")).length, 1);
});

test("an owner who takes the cursed piece off in time breaks the curse", async () => {
    await sitDown();
    await put(set(ME, { cursed: "ItemArms" }));
    await play(false);
    later(SHOW_MS);
    bets.tick();
    assert.equal(worn.size, 1);
    ownerChanges(OWNER, () => worn.delete("ItemArms"));
    assert.equal(bets.Debts.length, 0);
});

test("only the owner can end everything at once, in the middle of a bet too", async () => {
    await sitDown();
    await put(rule(ME));
    await put(set(ME));
    await play(false);
    await put({ again: true });
    await receive({ action: "stopAll" });
    assert.equal(bets.Debts.length, 2);
    await receive({ action: "stopAll" }, character(OWNER));
    assert.equal(bets.Table, null);
    assert.equal(bets.Debts.length, 0);
    assert.equal(rules.peekRuleState(TALK).active, false);
});

test("anything with somebody else's padlock on it stays, whatever was lost", async () => {
    const locked = { Asset: { Name: "Armbinder", Group: { Name: "ItemArms" } }, Property: { LockedBy: "MetalPadlock", LockMemberNumber: OWNER } };
    await sitDown();
    await put(set(ME));
    await play(false);
    worn.set("ItemArms", locked);
    later(SHOW_MS);
    bets.tick();
    assert.equal(worn.get("ItemArms"), locked);
    assert.equal(worn.get("ItemMouth")!.Asset.Name, "Gag");
});

const lscg = (more: object = {}): object => ({ CursedItemModule: { enabled: true, Vulnerable: true, CursedItems: [{ Name: "Bimbo Collar", Enabled: true }], ...more } });
const craftSet = (who: number): TableEdit => ({
    add: { kind: "set", name: "x", who, minutes: 60, items: [{ group: "ItemNeck", asset: "Collar", name: "Cursed Bimbo Collar", once: true, craft: { Name: "Cursed Bimbo Collar", MemberNumber: STRANGER } }] },
});

test("a craft with an LSCG curse goes on one time, keeps its maker, and the bet is paid", async () => {
    await sitDown();
    await put(craftSet(ME));
    await play(false);
    assert.equal(bets.Debts.length, 1);
    later(SHOW_MS);
    bets.tick();
    assert.equal((worn.get("ItemNeck")!.Craft as { MemberNumber: number }).MemberNumber, STRANGER, "LSCG asks the maker for the outfit");
    assert.equal(bets.Debts.length, 0);
    // The curse is done and the item evaporates
    worn.delete("ItemNeck");
    later(HOUR);
    bets.tick();
    assert.equal(worn.has("ItemNeck"), false);
});

test("what an LSCG curse puts on is left alone, also where something else was lost before", async () => {
    await sitDown();
    await put(set(ME));
    await play(false);
    later(SHOW_MS);
    bets.tick();
    await put({ again: true });
    await put(craftSet(ME));
    await play(false);
    later(SHOW_MS);
    bets.tick();
    const armbinder = { Asset: { Name: "Armbinder", Group: { Name: "ItemArms" } } };
    worn.set("ItemArms", armbinder);
    worn.delete("ItemNeck");
    bets.tick();
    const real = Date.now;
    Date.now = () => real() + 60_000;
    bets.tick();
    bets.tick();
    Date.now = real;
    assert.equal(worn.get("ItemArms"), armbinder);
    assert.equal(worn.get("ItemMouth")!.Asset.Name, "Gag", "the rest of the lost set holds");
    assert.deepEqual(bets.Debts.map((debt) => debt.items.map((item) => item.group)), [["ItemMouth"]]);
});

test("only crafts with a working curse in LSCG count as cursed", () => {
    const own = g.Player as unknown as { LSCG?: object };
    const craft = { Name: "Cursed Bimbo Collar", Description: "" };
    assert.equal(hasOwnCurse(craft), false, "no LSCG");
    own.LSCG = lscg();
    assert.equal(hasOwnCurse(craft), true);
    assert.equal(hasOwnCurse({ Name: "Bimbo Collar", Description: "" }), false, "LSCG wants the word");
    assert.equal(hasOwnCurse({ Name: "Bimbo Collar", Description: "This is enchanted!" }), true);
    assert.equal(hasOwnCurse({ Name: "Cursed Rope", Description: "" }), false);
    own.LSCG = lscg({ enabled: false });
    assert.equal(hasOwnCurse(craft), false);
    assert.match(curseSleeps(them, "T")!, /does not have LSCG/);
    assert.match(curseSleeps(character(STRANGER, { LSCG: lscg({ Vulnerable: false }) }), "T")!, /switched off/);
    assert.equal(curseSleeps(character(STRANGER, { LSCG: lscg() }), "T"), null);
});

// --- What a lost item covers ---

const wear = (group: string, name: string, block: string[] = [], effect: string[] = []) =>
    ({ Asset: { Name: name, Description: name, Block: block, Effect: effect, Group: { Name: group, Category: "Item" } } });
test("the owner gets to a collar under something lost in a bet, and nobody else does", () => {
    const collar = wear("ItemNeck", "Collar"), hood = wear("ItemHood", "Hood", ["ItemNeck", "ItemMouth"]), box = wear("ItemDevices", "Box", [], ["Enclose"]);
    const sub = character(STRANGER, { Ownership: { MemberNumber: ME, Stage: 0 }, Appearance: [collar, hood] });
    g.ChatRoomCharacter = [g.Player, sub];
    const wrapper = getChatroomCharacter(STRANGER)!;
    const lost = (...pieces: string[]): void => { wrapper.BCSData = { bets: { debts: [{ id: "d", winner: 5, pieces }] } }; };
    const blocked = (group: string, activity = false): unknown => hookResult("InventoryGroupIsBlockedForCharacter", [sub, group, activity], true);
    lost();
    assert.equal(blocked("ItemNeck"), true, "an ordinary hood covers it for everyone, as in the game");
    lost("ItemHood:Hood");
    assert.equal(blocked("ItemNeck"), false);
    assert.equal(blocked("ItemNeck", true), true, "touching stays as it is");
    lost("ItemHood:OtherHood");
    assert.equal(blocked("ItemNeck"), true, "somebody put another hood on since");
    // Two things cover it, and only one was lost
    (sub as unknown as { Appearance: unknown[] }).Appearance = [collar, hood, box];
    lost("ItemHood:Hood");
    assert.equal(blocked("ItemNeck"), true);
    lost("ItemHood:Hood", "ItemDevices:Box");
    assert.equal(blocked("ItemNeck"), false);
    (sub as unknown as { Ownership: { MemberNumber: number } }).Ownership.MemberNumber = OWNER;
    assert.equal(blocked("ItemNeck"), true, "not theirs");
    assert.equal(hookResult("InventoryGroupIsBlockedForCharacter", [{ ...player(), IsPlayer: () => true }, "ItemNeck"], true), true, "never for the player themselves");
});

test("the loser hears what is covered, and only once", async () => {
    const heard: string[] = [];
    g.ChatRoomSendLocal = (text: string) => { heard.push(text); };
    await sitDown();
    await put({ add: { kind: "set", name: "Hood", who: ME, minutes: 60, items: [{ group: "ItemHood", asset: "Hood", name: "My hood" }] } });
    const collar = wear("ItemNeck", "Leather Collar");
    player().Appearance = [collar] as never;
    const put_ = g.InventoryWear as (...args: unknown[]) => { Asset: object };
    g.InventoryWear = (...args: unknown[]) => {
        const item = put_(...args);
        Object.assign(item.Asset, { Block: ["ItemNeck"], Effect: [] });
        return item;
    };
    await play(false);
    later(SHOW_MS);
    bets.tick();
    bets.tick();
    const told = heard.filter((text) => text.includes("covers what you wear underneath"));
    assert.equal(told.length, 1, heard.join("\n"));
    assert.match(told[0]!, /My hood.*Leather Collar/);
});

test("lost twice, taken off once: it stays off", async () => {
    await sitDown();
    await put(set(ME));
    await play(false);
    bets.edit({ again: true });
    await bets.settled();
    await put(set(ME));
    await play(false);
    later(SHOW_MS);
    bets.tick();
    assert.equal(bets.Debts.length, 2);
    assert.equal(worn.get("ItemArms")?.Asset.Name, "Rope");
    ownerChanges(STRANGER, () => { worn.delete("ItemArms"); });
    muchLater();
    assert.equal(worn.has("ItemArms"), false, "the older bet does not bring it back");
    assert.equal(worn.get("ItemMouth")?.Asset.Name, "Gag", "the rest stays on");
});

test("others learn at once which items were lost, before they are even on", async () => {
    await sitDown();
    await put(set(ME));
    await play(false);
    const [debt] = bets.publicBets().debts as { pieces: string[] }[];
    assert.ok(debt!.pieces.includes("ItemArms:Rope"), JSON.stringify(debt));
});

const thing = (group: string, name: string, craft?: object): Worn => ({ Asset: { Name: name, Description: name, Group: { Name: group } } as Worn["Asset"], Craft: craft });

test("what somebody wears is never part of a bet, locked or not, on either side", async () => {
    worn.set("ItemMouth", thing("ItemMouth", "Collar", { Name: "From my love", MemberNumber: 77 }));
    await sitDown();
    for (const who of [ME, STRANGER]) {
        await put(set(who));
        assert.equal(bets.Table!.stakes.length, 0);
        assert.match(bets.Note, /has something on there already: From my love\. What somebody wears is never part of a bet/);
        assert.equal(bets.takenBy(who, "ItemMouth" as AssetGroupItemName), "From my love");
        assert.equal(bets.takenBy(who, "ItemArms" as AssetGroupItemName), null);
    }
});

test("put on after the stakes were on the table: no toss until that is sorted out", async () => {
    await sitDown();
    await put(set(ME));
    assert.equal(bets.Table!.stakes.length, 1);
    worn.set("ItemMouth", thing("ItemMouth", "Collar"));
    await bets.agree();
    assert.match(bets.Note, /Not possible: .*Collar/);
    assert.equal(said("agree").length, 0);
    worn.delete("ItemMouth");
    await bets.agree();
    assert.equal(said("agree").length, 1);
    assert.equal(bets.Note, "", "sorted out, so it no longer says why not");
});

test("put on in the last second before the toss: it stays, and only the rest is lost", async () => {
    await sitDown();
    await put(set(ME));
    const agreed = bets.agree.bind(bets);
    bets.agree = async () => { await agreed(); worn.set("ItemMouth", thing("ItemMouth", "Collar")); };
    await play(false);
    bets.agree = agreed;
    assert.deepEqual(bets.Debts[0]!.items.map((item) => item.group), ["ItemArms"]);
});

test("a cursed place is taken too, also while it is empty, and what was lost before is not", async (t) => {
    const manager = core.ModuleManager as unknown as { getModule(id: string): unknown };
    const real = manager.getModule;
    g.AssetGroup = [{ Name: "ItemArms", Description: "Arms" }];
    let inBcs: string[] = ["ItemArms"], inBcx = "", by = 77;
    const curses = {
        activeGroups: () => inBcs, bcxCurses: (group: string) => group === inBcx, yieldSlot: () => {}, Slots: {},
        getSlot: (group: string) => (inBcs.includes(group) ? { active: true, addedBy: { member: by } } : undefined),
    };
    manager.getModule = (id) => (id === "curses" ? curses : real.call(manager, id));
    t.after(() => { manager.getModule = real; });
    await sitDown();
    await put(set(ME));
    assert.match(bets.Note, /a curse \(/);
    inBcs = [];
    inBcx = "ItemMouth";
    await put(set(ME));
    assert.match(bets.Note, /a curse \(/);
    inBcx = "";
    await put(set(ME));
    await play(false);
    later(SHOW_MS);
    bets.tick();
    assert.equal(worn.get("ItemArms")!.Asset.Name, "Rope");
    assert.equal(bets.takenBy(ME, "ItemArms" as AssetGroupItemName), null, "double trouble is fine");
    // Cursed after the bet by somebody else: that is what counts. By the player: no way out
    const cuffs = thing("ItemArms", "Cuffs");
    worn.set("ItemArms", cuffs);
    inBcs = ["ItemArms"];
    muchLater();
    assert.equal(worn.get("ItemArms"), cuffs);
    by = ME;
    muchLater();
    assert.equal(worn.get("ItemArms")!.Asset.Name, "Rope");
    (getChatroomCharacter(STRANGER)!).BCSData = { bets: {}, curses: { slots: { ItemLegs: { active: true }, ItemFeet: { active: false } } } };
    assert.match(bets.takenBy(STRANGER, "ItemLegs" as AssetGroupItemName) ?? "", /a curse/);
    assert.equal(bets.takenBy(STRANGER, "ItemFeet" as AssetGroupItemName), null);
});

test("the player's own item of the same kind as a lost one is not taken off when the bet ends", async () => {
    await sitDown();
    await put(set(ME));
    await play(false);
    later(SHOW_MS);
    bets.tick();
    // Somebody ties them up with a present instead: the bet lets go of that place
    const present = thing("ItemArms", "Rope", { Name: "Our rope", MemberNumber: 77 });
    ownerChanges(77, () => { worn.set("ItemArms", present); });
    muchLater();
    assert.equal(worn.get("ItemArms"), present);
    later(HOUR);
    bets.tick();
    assert.equal(worn.get("ItemArms"), present);
    assert.equal(worn.has("ItemMouth"), false);
});

test("a present stays when it is on before the lost item, the player's own change is no way out", async () => {
    await sitDown();
    await put(set(ME));
    await play(false);
    const present = thing("ItemArms", "Cuffs", { Name: "Our cuffs", MemberNumber: 77 });
    worn.set("ItemArms", present);
    worn.set("ItemMouth", thing("ItemMouth", "Ribbon", { Name: "Easy gag", MemberNumber: ME }));
    later(SHOW_MS);
    bets.tick();
    assert.equal(worn.get("ItemArms"), present);
    assert.equal(worn.get("ItemMouth")!.Asset.Name, "Gag");
});

test("a craft with a lock goes on without it, so others can always take it off", async () => {
    const piece = { group: "ItemArms", asset: "Rope", name: "Tight rope", craft: { Name: "Tight rope", Lock: "PasswordPadlock", MemberNumber: STRANGER } };
    await sitDown();
    await put({ add: { kind: "set", name: "x", who: ME, minutes: 60, items: [piece] } } as unknown as TableEdit);
    await play(false);
    later(SHOW_MS);
    bets.tick();
    const { Craft } = worn.get("ItemArms") as unknown as { Craft: { Name: string; Lock: string } };
    assert.deepEqual([Craft.Name, Craft.Lock], ["Tight rope", ""]);
    assert.equal(piece.craft.Lock, "PasswordPadlock", "the winner's own craft keeps its lock");
});

test("no LSCG curse for somebody with a collar or a present it could replace", async () => {
    const legs = (name: string, craft?: object): Item => ({ Asset: { Name: name, Description: name, Group: { Name: "ItemLegs", Category: "Item" } }, Craft: craft }) as unknown as Item;
    const wears = (item: Item): void => { player().Appearance = [item]; worn.set(item.Asset.Group.Name, item as unknown as Worn); };
    await sitDown();
    wears(legs("Belt", { Name: "From my love", MemberNumber: 77 }));
    await put(craftSet(ME));
    assert.match(bets.Note, /wears From my love, and an LSCG curse could replace that\. Only an owner, lover or family lock/);
    assert.equal(bets.Table!.stakes.length, 0);
    for (const fine of [legs("Belt"), legs("OwnersCollar", { Name: "Hers", MemberNumber: OWNER })]) {
        wears(fine);
        await put(craftSet(ME));
        assert.equal(bets.Table!.stakes.length, 1, bets.Note);
        await put({ remove: bets.Table!.stakes[0]!.id });
    }
});

test("a craft the game refuses goes on as the plain item, once and not again and again", async () => {
    const put_ = g.InventoryWear as (...args: unknown[]) => Worn;
    let times = 0;
    g.InventoryWear = (...args: unknown[]) => { times++; return Object.assign(put_(...args), { Craft: undefined }); };
    await sitDown();
    await put({ add: { kind: "set", name: "x", who: ME, minutes: 60, items: [{ group: "ItemArms", asset: "Rope", name: "Odd", craft: { Name: "Odd", MemberNumber: ME } }] } } as unknown as TableEdit);
    await play(false);
    later(SHOW_MS);
    bets.tick();
    muchLater();
    muchLater(20_000);
    assert.equal(times, 1);
    later(HOUR);
    bets.tick();
    assert.equal(worn.has("ItemArms"), false, "and it comes off when the time is over");
});

test("an item does not get harder to escape each time it is put back on", () => {
    const spec = { asset: "Rope", name: "Rope", strict: false } as CurseItemSpec;
    for (let i = 0; i < 5; i++) {
        const item = wearSpec(spec, "ItemArms")!;
        assert.equal(item.Difficulty, 2);
        adoptRestoredState(spec, item);
    }
    assert.equal(wearSpec({ ...spec, difficulty: 9 }, "ItemArms")!.Difficulty, 9, "tied by somebody with skill, it stays that hard");
});

test("a preset that comes or goes during a lost bet counts once the bet is over", async () => {
    rules.applyRulePreset({ id: "doll" });
    const [first, second] = Object.keys(rules.ActivePreset!.rules).filter((id) => rules.peekRuleState(id).active) as [string, string];
    rules.applyRulePreset(null);
    const overAfter = async (change: () => void): Promise<boolean[]> => {
        await lost({ add: { kind: "rules", name: "x", who: ME, minutes: 60, rules: { [first]: {}, [second]: {} } } });
        change();
        assert.deepEqual([first, second].map((id) => rules.ruleInEffect(id)), [true, true], "the bet comes first");
        later(2 * HOUR);
        bets.tick();
        assert.equal(bets.Debts.length, 0);
        bets.leave();
        return [first, second].map((id) => rules.peekRuleState(id).active);
    };
    // Gone in the meantime: nothing of it comes back
    rules.applyRulePreset({ id: "doll" });
    assert.deepEqual(await overAfter(() => { rules.applyRulePreset(null); }), [false, false]);
    // Put on in the meantime: it is complete afterwards
    assert.deepEqual(await overAfter(() => { rules.applyRulePreset({ id: "doll" }); }), [true, true]);
    // What was on before the preset is on again, whichever of the two ends first
    rules.applyRulePreset(null);
    rules.setRuleActive(first, true);
    assert.deepEqual(await overAfter(() => { rules.applyRulePreset({ id: "doll" }); rules.applyRulePreset(null); }), [true, false]);
    assert.deepEqual(await overAfter(() => { rules.applyRulePreset({ id: "doll" }); }), [true, true]);
    rules.applyRulePreset(null);
    assert.deepEqual([first, second].map((id) => rules.peekRuleState(id).active), [true, false]);
});

test("a bet names the rules it really is about, whatever it is called", async () => {
    await sitDown();
    const doll = RULE_PRESETS.find((preset) => preset.id === "doll")!.rules;
    await put({ add: { kind: "rules", name: "Something nice", who: ME, minutes: 5, rules: { [TALK]: {} } } });
    await put({ add: { kind: "rules", name: "Something nice", who: ME, minutes: 5, rules: doll } });
    await put({ add: { kind: "rules", name: "Something nice", who: STRANGER, minutes: 5, rules: { [TALK]: {}, [SUMMON]: {} } } });
    const name = (id: string): string => rules.Definitions.find((d) => d.id === id)!.name;
    const [one, many, two] = bets.Table!.stakes as [Stake, Stake, Stake];
    assert.equal(stakeText(one, false), `the rule "${name(TALK)}", for 5 minutes`);
    assert.deepEqual(countedRules(one), []);
    assert.deepEqual(countedRules(many), Object.keys(doll).map(name));
    void (bets as unknown as { askToStart(): Promise<void> }).askToStart();
    const question = asked.at(-1)!.text;
    assert.ok(question.includes(`- "Something nice" (${Object.keys(doll).length} rules), for 5 minutes: ${name(Object.keys(doll)[0]!)}`));
    assert.ok(question.includes(`and ${Object.keys(doll).length - 5} more`));
    assert.ok(question.includes(`: ${countedRules(two).join(", ")}`));
});

// --- Outfits ---

const piece = (group: string, asset: string, more: object = {}): object => ({ group, asset, name: asset, ...more });
const outfit = (who: number, more: object = {}): TableEdit => ({
    add: {
        kind: "set", name: "Doll", who, minutes: 60, items: [piece("ItemArms", "Rope")],
        clothes: [piece("Cloth", "DollDress", { color: ["#FFF"] }), piece("Hat", "Bow"), piece("TailStraps", "FoxTail")], ...more,
    },
});
const putOnNow = (group: string, asset: string, color?: string): void => { worn.set(group, { Asset: { Name: asset, Group: groupOf(group) as { Name: string } }, Color: color } as never); };
const dressedIn = (): string[] => [...worn].map(([group, item]) => `${group}:${item.Asset.Name}`).sort();
/** The player's looks are what they wear in these tests, and they come in jeans. */
function ownClothes(): void {
    Object.defineProperty(player(), "Appearance", { configurable: true, get: () => [...worn.values()] });
    putOnNow("Cloth", "Jeans", "#00F");
    putOnNow("Shoes", "Boots");
    putOnNow("EyeShadow", "Cat");
    putOnNow("HairFront", "Long");
}
const OWN = ["Cloth:Jeans", "EyeShadow:Cat", "HairFront:Long", "Shoes:Boots"];
const DOLL = ["Cloth:DollDress", "EyeShadow:Cat", "HairFront:Long", "Hat:Bow", "ItemArms:Rope", "TailStraps:FoxTail"];
/** Time passes for the computer too, so something that came off may go on again. */
function soon(ms = 5000): void {
    const real = Date.now;
    const late = real() + (waited += ms);
    Date.now = () => late;
    bets.tick();
    Date.now = real;
}
let waited = 0;
beforeEach(() => { waited = 0; });
/** Somebody else changes how the player looks. */
const changedBy = (member: number, change: () => void): boolean => runHook("ChatRoomSyncCharacter", [{ SourceMemberNumber: member }], change);
async function loseOutfit(more: object = {}): Promise<void> {
    await sitDown();
    await put(outfit(ME, more));
    await play(false);
    later(SHOW_MS);
    bets.tick();
}

test("a lost outfit replaces all clothes, leaves face and hair alone, and the own clothes come back", async () => {
    ownClothes();
    await loseOutfit();
    assert.deepEqual(dressedIn(), DOLL);
    assert.deepEqual((worn.get("Cloth") as unknown as { Color: unknown }).Color, ["#FFF"]);
    later(HOUR);
    bets.tick();
    assert.deepEqual(dressedIn(), OWN);
    assert.equal((worn.get("Cloth") as unknown as { Color: unknown }).Color, "#00F");
    assert.equal(bets.Data.putAway, null);
    assert.equal(bets.Debts.length, 0);
});

test("an own piece of the same kind gets the colour of the outfit, and its own back", async () => {
    ownClothes();
    putOnNow("Cloth", "DollDress", "#111");
    await loseOutfit();
    assert.deepEqual((worn.get("Cloth") as unknown as { Color: unknown }).Color, ["#FFF"]);
    later(HOUR);
    bets.tick();
    assert.equal((worn.get("Cloth") as unknown as { Color: unknown }).Color, "#111");
});

test("the player cannot change out of a lost outfit, and is left alone in front of the mirror", async () => {
    ownClothes();
    await loseOutfit();
    g.CurrentScreen = "Appearance";
    worn.delete("Hat");
    putOnNow("Shoes", "Heels");
    soon();
    assert.equal(worn.has("Hat"), false, "nothing changes while they are dressing");
    g.CurrentScreen = "ChatRoom";
    soon();
    assert.deepEqual(dressedIn(), DOLL);
    g.OnlineGameAllowChange = () => false;
    worn.delete("Hat");
    soon();
    assert.equal(worn.has("Hat"), false, "a game of the club comes first");
});

test("others can dress whoever lost an outfit, and that is what they wear until it is over", async () => {
    ownClothes();
    await loseOutfit();
    changedBy(STRANGER, () => { worn.delete("Hat"); putOnNow("Cloth", "MaidDress"); });
    soon();
    assert.ok(dressedIn().includes("Cloth:MaidDress") && !worn.has("Hat"));
    putOnNow("Cloth", "Jeans");
    soon();
    assert.ok(dressedIn().includes("Cloth:MaidDress"), "their own change does not count");
    changedBy(STRANGER, () => { CLOTHES.forEach((place) => worn.delete(place)); });
    soon();
    assert.deepEqual(dressedIn(), ["EyeShadow:Cat", "HairFront:Long", "ItemArms:Rope"]);
    later(HOUR);
    bets.tick();
    assert.deepEqual(dressedIn(), OWN);
});

test("clothes lost to the owner are the owner's business only", async () => {
    ownClothes();
    await loseOutfit();
    bets.Debts[0]!.winner = OWNER;
    changedBy(STRANGER, () => { worn.delete("Hat"); });
    soon();
    assert.deepEqual(dressedIn(), DOLL);
    changedBy(OWNER, () => { worn.delete("Hat"); });
    soon();
    assert.equal(worn.has("Hat"), false);
});

test("two lost outfits: the later one first, then the other, then the own clothes", async () => {
    ownClothes();
    await loseOutfit({ minutes: 120, items: [] });
    bets.leave();
    await loseOutfit({ name: "Maid", items: [], clothes: [piece("Cloth", "MaidDress")] });
    soon();
    assert.deepEqual(dressedIn(), ["Cloth:MaidDress", "EyeShadow:Cat", "HairFront:Long"]);
    later(HOUR);
    soon();
    assert.deepEqual(dressedIn(), DOLL.filter((item) => item !== "ItemArms:Rope"));
    later(HOUR);
    soon();
    assert.deepEqual(dressedIn(), OWN);
});

test("a cursed piece brings the whole outfit, and without it nothing comes", async () => {
    ownClothes();
    await loseOutfit({ cursed: "ItemArms" });
    assert.deepEqual(dressedIn(), [...OWN, "ItemArms:Rope"].sort());
    later(6000);
    bets.tick();
    assert.deepEqual(dressedIn(), DOLL);
    assert.ok(roomHeard("whole new outfit"));

    bets.leave();
    later(HOUR);
    bets.tick();
    assert.deepEqual(dressedIn(), OWN);
    await loseOutfit({ cursed: "ItemArms" });
    soon();
    assert.ok(worn.has("ItemArms"));
    changedBy(STRANGER, () => { worn.delete("ItemArms"); });
    later(6000);
    soon();
    assert.deepEqual(dressedIn(), OWN);
    assert.equal(bets.Debts.length, 0);
});

test("ears and tail stay as they are for those who say so in the game, and blocked clothes stay away", async () => {
    ownClothes();
    putOnNow("TailStraps", "CatTail");
    (g.Player as { OnlineSharedSettings: object }).OnlineSharedSettings = { BlockBodyCosplay: true };
    blocked = ["Bow"];
    await sitDown();
    await put(outfit(ME));
    const { clothes } = bets.Table!.stakes[0] as Stake & { kind: "set" };
    assert.match(bets.clothesNote(ME, clothes!)!, /FoxTail/);
    await play(false);
    later(SHOW_MS);
    bets.tick();
    assert.deepEqual(dressedIn(), ["Cloth:DollDress", "EyeShadow:Cat", "HairFront:Long", "ItemArms:Rope", "TailStraps:CatTail"]);
    later(HOUR);
    bets.tick();
    assert.deepEqual(dressedIn(), [...OWN, "TailStraps:CatTail"].sort());
});

test("an outfit is told as one, and a mystery stays one", async () => {
    const stake = (more: object = {}): Stake => cleanStake({ ...(outfit(ME, more) as { add: object }).add, id: "a", by: ME }, [ME, STRANGER])!;
    assert.equal(stakeText(stake(), false), 'the outfit "Doll" (3 pieces of clothing and 1 restraint: Rope), for 1 hour');
    assert.equal(stakeText(stake({ items: [] }), false), 'the outfit "Doll" (3 pieces of clothing), for 1 hour');
    assert.equal(stakeText(stake({ hidden: true, items: [] }), false), "a mystery outfit, for 1 hour");
    assert.match(stakeText(stake({ cursed: "ItemArms" }), true), /^the cursed "Rope", which brings the whole outfit "Doll" along/);
    assert.equal(cleanStake({ ...(outfit(ME) as { add: object }).add, items: [], clothes: [piece("HairFront", "Long"), piece("EyeShadow", "Cat")], id: "a", by: ME }, [ME, STRANGER]), null, "no hair, no face");
    assert.deepEqual((stake({ items: [piece("ItemNeck", "SlaveCollar"), piece("ItemArms", "Rope")] }) as Stake & { kind: "set" }).items.map((item) => item.asset), ["Rope"], "nobody could take that collar off again");
});

test("pieces the other game does not have are left out, on both sides", async () => {
    // As the guest: the list comes from the other one
    (bets as unknown as { sit(t: unknown, p: string): void }).sit({ id: "t", seats: [{ member: STRANGER, name: "S" }, { member: ME, name: "Me" }], game: "coin", aloud: true, stakes: [], rev: 0 }, "open");
    const stake = cleanStake({ ...(outfit(ME) as { add: object }).add, id: "a", by: STRANGER }, [ME, STRANGER]) as Stake & { kind: "set" };
    const strange = { ...stake, clothes: [...stake.clothes!, { ...stake.clothes![0]!, group: "Shoes", asset: "NoSuchShoes", name: "Moon boots" }] };
    await receive({ action: "table", id: "t", table: { ...bets.Table, stakes: [strange], rev: 1 } });
    assert.deepEqual(last("edit").edit, { drop: "a", places: ["Shoes"] });
    assert.match(bets.Note, /Moon boots/);

    // As the host: the other one asks for the same
    bets.leave();
    await sitDown();
    await put(outfit(STRANGER));
    await receive({ action: "edit", edit: { drop: bets.Table!.stakes[0]!.id, places: ["Hat", "ItemArms"] } });
    const left = bets.Table!.stakes[0] as Stake & { kind: "set" };
    assert.deepEqual([left.items.length, left.clothes!.map((item) => item.group)], [0, ["Cloth", "TailStraps"]]);
    await receive({ action: "edit", edit: { drop: left.id, places: ["Cloth", "TailStraps"] } });
    assert.equal(bets.Table!.stakes.length, 0);
});

test("no message gets too big for the game's server", async () => {
    await sitDown();
    const big = { description: "x".repeat(30_000) };
    for (let i = 0; i < 6; i++) {
        await put(outfit(STRANGER, { items: [], clothes: [piece("Cloth", "DollDress", { property: big })] }));
    }
    assert.ok(bets.Table!.stakes.length >= 2 && !tooMuch(bets.Table!.stakes));
    assert.match(bets.Note, /too big/);
});

test("what somebody wears is saved with or without clothes, never with their owner's collar", () => {
    ownClothes();
    putOnNow("ItemArms", "Rope");
    putOnNow("ItemNeck", "SlaveCollar");
    const look = player().Appearance;
    const complete = bets.saveWorn(look, "Doll", true);
    assert.ok(typeof complete !== "string");
    assert.deepEqual([complete.items.map((item) => item.asset), complete.clothes!.map((item) => item.asset)], [["Rope"], ["Jeans", "Boots"]]);
    const restraints = bets.saveWorn(look, "Ropes", false);
    assert.ok(typeof restraints !== "string" && restraints.clothes === undefined);
    assert.equal(bets.saveWorn([], "", true), "There is nothing to save.");
    bets.changeSet(complete.id, { items: [] });
    assert.ok(bets.Sets.some((set) => set.id === complete.id), "still an outfit without restraints");
    bets.changeSet(complete.id, { clothes: [] });
    assert.equal(bets.Sets.some((set) => set.id === complete.id), false);
});

test("outfit codes of other add-ons are read, and anything else is not", () => {
    g.ServerBundledItemToAppearanceItem = (_family: string, raw: { Group?: string; Name?: string; Craft?: object }) =>
        (raw.Group && raw.Name ? { Asset: { Name: raw.Name, Description: raw.Name, Group: groupOf(raw.Group) }, Craft: raw.Craft } : null);
    const code = JSON.stringify([{ Group: "Cloth", Name: "DollDress" }, { Group: "ItemArms", Name: "Rope", Craft: { Name: 5 } }, null, 7, { Group: "HairFront", Name: "Long" }]);
    const items = outfitFromCode(` \`${code}\` `)!;
    assert.deepEqual(items.map((item) => item.Asset.Name), ["DollDress", "Rope", "Long"]);
    assert.equal(items[1]!.Craft, undefined);
    for (const wrong of ["", "hello", "{}", "[]", "[1,2]", "BCS1:rules:abc"]) {
        assert.equal(outfitFromCode(wrong), null, wrong);
    }
});

test("before a reset the player gets their own clothes back", async () => {
    ownClothes();
    await loseOutfit();
    bets.returnClothes();
    assert.deepEqual(dressedIn().filter((item) => !item.startsWith("Item")), OWN);
});

test("outfits are not offered to somebody whose BCS cannot read them", async () => {
    await sitDown();
    const them = getChatroomCharacter(STRANGER)!;
    const before = them.BCSVersion;
    const stake = { kind: "set" as const, who: STRANGER, items: [], clothes: [{ group: "Cloth", asset: "DollDress", name: "Dress", strict: false }] } as never;
    try {
        them.BCSVersion = "0.2.2";
        assert.match(bets.stakeRefusal(stake)!, /needs an update to 0\.3\.0/);
        them.BCSVersion = "0.3.0";
        assert.equal(bets.stakeRefusal(stake), null);
    } finally {
        them.BCSVersion = before;
    }
});
