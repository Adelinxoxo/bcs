import { ModuleInstance } from "@/system/module/ModuleInstance";
import { ModuleConfig, PermissionDefinition } from "@/system/module/ModuleTypes";
import { Role } from "@/system/Roles";
import { BCS_AUTHOR, BCS_VERSION } from "@/system/Constants";
import { err, warn } from "@/system/Console";
import {
    BCSMessageContent, BCSNotifyPlayer, FindCharacterInRoom, nameOf, SafeReasonSuffix, SendAction, SendBCSMessage,
} from "@/utils/Messaging";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import { RemoteRuleAccess } from "@/system/rules/RuleAccess";
import type { BCSCharacter } from "@/utils/BCSCharacter";
import { CHANGED_BY_OTHERS, InfoBeep, jsonClone } from "@/utils/BCUtils";
import { modalAsk } from "@/gui/Modal";
import { hex, sha256 } from "@/utils/Crypto";
import { DAY, MINUTE, duration } from "@/utils/Duration";
import { peopleInSight } from "@/utils/MemberSelect";
import { placeName } from "@/utils/Places";
import { BCSVersionCompare, parseBCSVersion } from "@/utils/Version";
import { curseSleeps, hasOwnCurse, looksCursed } from "@/system/bets/Lscg";
import {
    LONGEST, MAX_STAKES, cleanClothes, cleanItems, cleanStake, countedRules, howLong, isPersonal, stakeText, timeText, timeWon, tooMuch, toss,
} from "@/system/bets/BetTypes";
import type { Game, Outcome, RestraintSet, SetItem, Stake } from "@/system/bets/BetTypes";
import { clothesAmong, clothingPlaces, keptOff } from "@/system/bets/Outfit";
import type { ClothItem, PutAway } from "@/system/bets/Outfit";
import { outfitsFromFile } from "@/system/bets/OutfitFile";
import { AccountStore } from "@/system/storage/AccountStore";
import { coverOf, coverOfPick, hiddenUnder, isCovered, listed } from "@/system/bets/Cover";
import { captureItemSpec, wearSpec } from "@/system/curses/CurseTypes";
import { clubTime } from "@/modules/Strict";
import { takesNothing } from "@/system/setup/Setups";
import type Authority from "@/modules/Authority";
import type Core from "@/modules/Core";
import type Curses from "@/modules/Curses";
import type { GUI } from "@/modules/GUI";
import type Logging from "@/modules/Logging";
import type Rules from "@/modules/Rules";
import type { CurseSlotData } from "@/system/curses/CurseTypes";
import type { RuleStateData } from "@/system/rules/RuleTypes";

const TICK_MS = 1500;
/** Why something is still on is said at most this often. */
const EXPLAIN_AGAIN = 10 * MINUTE;
/** The question on the other side closes after 2 minutes; a little slack on top. */
const ASKING_LASTS = 150_000;
/** This long the question whether to start stays open. */
const START_LASTS = 3 * MINUTE;
/** Longer than this for the last two messages means the other side is gone. */
const ROLLING_LASTS = 30_000;
/** The coin turns this long before anybody hears how it fell. */
export const SHOW_MS = 3200;
/** From the cursed piece to the rest of the set. */
const CURSE_WAITS = 6000;
/** LSCG looks for new cursed crafts every 5 seconds and then asks their maker. */
const CURSE_STARTS = 20_000;
/** Something lost without an end can be ended by the loser after this long. */
export const OWN_WAY_OUT = 7 * DAY;
const RESTORE_COOLDOWN = 4000;
const RESTORES_IN_A_ROW = 5;
const REST = 60_000;
export const MAX_SETS = 100;
/** Screens where the player tries things on; what the room sees changes when they are done. */
const DRESSING: readonly string[] = ["Appearance", "Wardrobe"];

/** How a rule was before the bet. */
export interface RuleBefore {
    active: boolean;
    enforce: boolean;
    settings: Record<string, unknown>;
}

/** Something the player lost and is still paying for. */
export interface Debt {
    id: string;
    winner: number;
    winnerName: string;
    text: string;
    since: number;
    /** null = until the winner lets go */
    until: number | null;
    rules: Record<string, RuleBefore>;
    items: SetItem[];
    /** A whole outfit was lost: until this is over the player wears exactly these clothes. None = naked */
    clothes?: ClothItem[];
    cursed?: AssetGroupItemName;
    /** The cursed piece has brought the others along */
    sprung?: boolean;
    /** Some of the items came off early */
    fewer?: boolean;
}

/** What everybody may know about a debt. */
export interface DebtInfo {
    id: string;
    winner: number;
    winnerName: string;
    text: string;
    since: number;
    until: number | null;
    /** What is still on, when some of it came off early */
    left?: string;
    /** The lost items, worn right now or not, as "place:item" */
    pieces?: string[];
}

export interface Player2 {
    member: number;
    name: string;
}

export interface Table {
    id: string;
    /** Who started the bet, and who was asked */
    seats: [Player2, Player2];
    game: Game;
    /** Whether the room hears what is at stake and who lost */
    aloud: boolean;
    stakes: Stake[];
    /** Goes up with every change, so nobody agrees to something they have not seen */
    rev: number;
}

export type TableEdit = { add: unknown } | { remove: string } | { drop: string; places: unknown } | { game: Game } | { aloud: boolean } | { again: true };

interface Agreement {
    /** What was agreed on */
    table: string;
    /** Hash of the secret number, so it cannot be changed after seeing the other one */
    commit: string;
}

export type Phase = "asking" | "open" | "rolling" | "done";

/** Whether this is the lost item itself, and not something of the player's own of the same kind. */
const isPiece = (worn: Item, piece: SetItem | ClothItem): boolean => worn.Asset.Name === piece.asset && (worn.Craft?.Name ?? "") === (piece.craft?.Name ?? "");
/** Whether anything of it is still to be paid. */
const stillOwed = (debt: Debt): boolean => debt.items.length > 0 || debt.clothes !== undefined || Object.keys(debt.rules).length > 0;
const randomText = (): string => hex(crypto.getRandomValues(new Uint8Array(16)));
const newId = (): string => randomText().slice(0, 12);

/**
 * Bets between two players: both put stakes on the table for themselves and
 * for each other, both agree to the whole list, and a coin or dice decide.
 *
 * Whoever started keeps the list. The toss is fair for both: each side first
 * sends the hash of a secret number, then the number itself, and the result
 * comes from both numbers together. What somebody loses is always put on by
 * their own client, from the list they agreed to.
 */
export default class Bets extends ModuleInstance {

    protected readonly SystemConfig: ModuleConfig = {
        Name: "Bets",
        Version: BCS_VERSION,
        Author: BCS_AUTHOR,
        Description: "Bet rules, restraints, outfits, time or your freedom",
        Active: true,
        HoverText: "",
        // The saved sets are nobody's business; DataSync shares publicBets() instead
        PublicData: false,
        Reference: "bets",
        MenuString: "Bets",
    };

    /** The LSCG craft that was put on last, while it may still be spreading. */
    private spreading: { group: AssetGroupItemName; craft: string; until: number } | null = null;

    override get Permissions(): PermissionDefinition[] {
        return [{ id: "bets.join", label: "Ask me for a bet", defaultRole: Role.Public, defaultSelf: true }];
    }

    override get Defaults(): Record<string, unknown> {
        return { debts: [], ask: true, putAway: null };
    }

    override get HasGUI(): boolean {
        return true;
    }

    override get SupportsRemote(): boolean {
        return true;
    }

    private get rules(): Rules {
        return this.ModuleManager.getModule<Rules>("rules")!;
    }

    private get authority(): Authority {
        return this.ModuleManager.getModule<Authority>("authority")!;
    }

    private get main(): Core {
        return this.ModuleManager.getModule<Core>("core")!;
    }

    private get me(): number {
        return Player.MemberNumber!;
    }

    private get myName(): string {
        return Player.Nickname || Player.Name;
    }

    private record(text: string): void {
        this.ModuleManager.getModule<Logging>("logging")?.log("bet", text);
    }

    private changed(): void {
        // Answered on the page, taken back, or about a list that is no longer the same
        if (this.startQuestion && (this.Phase !== "open" || this.Table === null || this.mine || !this.theirs)) {
            this.startQuestion.abort();
            this.startQuestion = null;
        }
        this.Events.emit("characterSyncReceived", { memberNumber: this.me });
    }

    private tellRoom(text: string): void {
        if (ServerPlayerIsInChatRoom()) {
            SendAction(text.slice(0, 900));
        }
    }

    // --- The table ---

    Table: Table | null = null;
    Phase: Phase = "asking";
    Result: (Outcome & { won: boolean; loserName: string; lost: string[]; gained: string[]; at: number }) | null = null;
    /** Why something was not possible, for the page */
    Note = "";
    /** The other one was asked to start and is not ready */
    NotYet = false;
    private phaseSince = 0;
    private mine: (Agreement & { secret: string }) | null = null;
    private theirs: Agreement | null = null;

    /** Everything at the table happens one after the other, hashing included. */
    private queue: Promise<void> = Promise.resolve();
    private inTurn(task: () => void | Promise<void>): Promise<void> {
        this.queue = this.queue.then(task).catch((e) => {
            err("Bet step failed:", e);
            this.Note = "That did not work, sorry. Please try again, and tell adelinxoxo on Discord if it keeps happening.";
        }).then(() => this.changed());
        return this.queue;
    }

    /** Every step taken so far is done. For the tests. */
    settled(): Promise<void> {
        return this.queue;
    }

    get Other(): Player2 | null {
        return this.Table?.seats.find((seat) => seat.member !== this.me) ?? null;
    }

    private get hosting(): boolean {
        return this.Table?.seats[0].member === this.me;
    }

    get IAgreed(): boolean {
        return this.mine !== null;
    }

    get TheyAgreed(): boolean {
        return this.theirs !== null;
    }

    private setPhase(phase: Phase): void {
        this.Phase = phase;
        this.phaseSince = Date.now();
    }

    private send(action: string, more: Record<string, unknown> = {}, to = this.Other?.member): void {
        if (to !== undefined) {
            SendBCSMessage({ message: "Bet", action, id: this.Table?.id, ...more }, to);
        }
    }

    /** Why the player and this person cannot bet, or null. */
    refusalWith(member: number): string | null {
        if (this.main.isFirstRun()) {
            return "BCS is not set up yet";
        }
        if (this.Table !== null && this.Other?.member !== member) {
            return "there is another bet going on";
        }
        if (this.Data.ask === false && this.Table === null) {
            return "they do not want to bet right now";
        }
        return this.authority.hasPermission(member, "bets.join") ? null : "whoever controls their BCS does not allow it";
    }

    /** People here the player can ask for a bet. */
    candidates(): BCSCharacter[] {
        return peopleInSight().filter((c) => !c.isPlayer() && c.BCSData?.["bets"] !== undefined);
    }

    /** Asks somebody to the table. */
    ask(member: number, game: Game = "coin"): string | null {
        const them = getChatroomCharacter(member);
        const no = !them ? "they are not in this room"
            : this.Table !== null ? "there is another bet going on"
                : this.authority.hasPermission(member, "bets.join") ? null : "whoever controls your BCS does not allow it";
        if (no !== null || !them) {
            return no;
        }
        this.sit({ id: newId(), seats: [{ member: this.me, name: this.myName }, { member, name: them.Nickname }], game, aloud: true, stakes: [], rev: 0 }, "asking");
        this.send("ask", { table: this.Table });
        return null;
    }

    private sit(table: Table, phase: Phase): void {
        this.Table = table;
        this.mine = this.theirs = this.Result = null;
        this.Note = "";
        this.setPhase(phase);
        this.changed();
    }

    /** Gets up; the other one is told unless they already know. */
    leave(tell = true, note?: string): void {
        if (this.Table === null) {
            return;
        }
        if (tell) {
            this.send("leave");
        }
        this.Table = null;
        this.mine = this.theirs = this.Result = null;
        if (note) {
            BCSNotifyPlayer(note);
        }
        this.changed();
    }

    /** The invitation the player is thinking about; whoever sent it can take it back. */
    private invitation: { id: string; member: number; withdrawn: AbortController } | null = null;

    /** Someone asks the player to the table. */
    private async asked(sender: Character, member: number, content: BCSMessageContent): Promise<void> {
        const raw = content.table as Partial<Table> | undefined;
        if (typeof raw?.id !== "string" || raw.id.length > 40) {
            return;
        }
        const invitation = { id: raw.id, member, withdrawn: new AbortController() };
        // A second one while the first is open is turned down below and must not take its place
        this.invitation ??= invitation;
        const no = this.refusalWith(member) ?? (this.Table ? "there is another bet going on" : null)
            ?? await this.main.askFirst(sender, member, `${nameOf(sender)} (#${member}) wants to bet with you.\n\n`
                + "You both decide what is at stake, and nothing counts before you both agreed to all of it.\n\nDo you sit down with them?", invitation.withdrawn.signal)
            // Things may have changed while the player was thinking
            ?? this.refusalWith(member) ?? (FindCharacterInRoom(member, { Name: false, Nickname: false }) ? null : "they left");
        if (this.invitation === invitation) {
            this.invitation = null;
        }
        if (invitation.withdrawn.signal.aborted) {
            BCSNotifyPlayer(`No bet with ${nameOf(sender)}: they changed their mind or left.`);
            return;
        }
        if (no !== null) {
            SendBCSMessage({ message: "Bet", action: "leave", id: raw.id, reason: no }, member);
            return;
        }
        this.sit({
            id: raw.id, game: raw.game === "dice" ? "dice" : "coin", aloud: true, stakes: [], rev: 0,
            seats: [{ member, name: nameOf(sender) }, { member: this.me, name: this.myName }],
        }, "open");
        this.send("join");
        this.ModuleManager.getModule<GUI>("gui")?.openBets();
    }

    /** Changes the list; whoever started keeps it, the other one asks them to. */
    edit(edit: TableEdit): void {
        if (this.Table === null || this.Phase === "asking" || this.Phase === "rolling") {
            return;
        }
        this.Note = "";
        this.ownEdit = true;
        if ("add" in edit && !this.hosting) {
            // Told right here: otherwise it would go off the table again without a word
            const stake = cleanStake({ ...edit.add as object, id: newId(), by: this.me }, this.Table.seats.map((seat) => seat.member));
            const no = !stake ? null : tooMuch([...this.Table.stakes, stake]) ? "all of that together is too big for the game" : this.stakeRefusal(stake);
            if (no) {
                this.Note = `Not possible: ${no}.`;
                this.changed();
                return;
            }
        }
        if (this.hosting) {
            void this.inTurn(() => this.applyEdit(edit, this.me));
        } else {
            this.send("edit", { edit });
        }
    }

    private applyEdit(edit: TableEdit, by: number): void {
        const table = this.Table;
        if (!table || typeof edit !== "object" || edit === null || (this.Phase === "done") !== ("again" in edit)
            || (this.Phase !== "open" && this.Phase !== "done")) {
            return;
        }
        const refuse = (text: string): void => (by === this.me ? void (this.Note = text) : this.send("note", { text }));
        if ("add" in edit) {
            const stake = cleanStake({ ...edit.add as object, id: newId(), by }, table.seats.map((seat) => seat.member));
            if (!stake) {
                return refuse("That cannot be bet.");
            }
            if (table.stakes.length >= MAX_STAKES) {
                return refuse("There is enough at stake already.");
            }
            const single = ["time", "double", "freedom"].includes(stake.kind);
            if (single && table.stakes.some((s) => s.kind === stake.kind && s.who === stake.who)) {
                return refuse("That is on the table already.");
            }
            const no = this.stakeRefusal(stake);
            if (no !== null) {
                return refuse(`Not possible: ${no}.`);
            }
            if (tooMuch([...table.stakes, stake])) {
                return refuse("Not possible: all of that together is too big for the game.");
            }
            table.stakes.push(stake);
            const unknown = this.unknownIn(edit.add, stake);
            if (unknown.length > 0) {
                refuse(this.leftOut(unknown));
            }
        } else if ("drop" in edit) {
            // The other game does not have these pieces, a clothing add-on for example
            table.stakes = table.stakes.flatMap((stake) => {
                if (stake.id !== edit.drop || stake.kind !== "set" || !Array.isArray(edit.places)) {
                    return [stake];
                }
                const stays = (piece: { group: string }): boolean => !(edit.places as unknown[]).includes(piece.group);
                return cleanStake({ ...stake, items: stake.items.filter(stays), clothes: stake.clothes?.filter(stays) }, table.seats.map((seat) => seat.member)) ?? [];
            });
        } else if ("remove" in edit) {
            table.stakes = table.stakes.filter((stake) => stake.id !== edit.remove);
        } else if ("game" in edit) {
            table.game = edit.game === "dice" ? "dice" : "coin";
        } else if ("aloud" in edit) {
            table.aloud = edit.aloud === true;
        } else {
            table.stakes = [];
            this.Result = null;
        }
        table.rev++;
        this.newList(by !== this.me);
        this.send("table", { table });
    }

    /** Pieces of a set that this game does not know. */
    private unknownIn(raw: unknown, known: Stake): { group: string; name: string }[] {
        const sent = raw as { items?: unknown; clothes?: unknown } | null;
        if (known.kind !== "set" || typeof sent !== "object" || sent === null) {
            return [];
        }
        const there = new Set<string>([...known.items, ...known.clothes ?? []].map((piece) => piece.group));
        return [sent.items, sent.clothes].flatMap((list) => (Array.isArray(list) ? list as ({ group?: unknown; name?: unknown } | null)[] : []))
            .flatMap((piece) => (typeof piece?.group === "string" && !there.has(piece.group)
                ? [{ group: piece.group.slice(0, 100), name: String(piece.name ?? piece.group).slice(0, 60) }] : []));
    }

    private leftOut(pieces: readonly { name: string }[]): string {
        return `Left out, because ${this.myName}'s game does not have it: ${listed(pieces.map((piece) => piece.name))}.`.slice(0, 200);
    }

    /** The list is another one now, so whatever was agreed no longer counts. */
    private newList(byOther: boolean): void {
        const agreed = this.Phase === "open" && this.mine !== null;
        this.mine = this.theirs = null;
        this.setPhase("open");
        if (agreed && byOther) {
            this.Note = `${this.Other!.name} changed what is at stake. Have a look and agree again.`;
            InfoBeep(`BCS: ${this.Note}`, 8000, true);
        }
    }
    /** The next list that comes back is what the player changed themselves */
    private ownEdit = false;

    /** The guest's copy of the list, checked piece by piece. */
    private takeTable(raw: unknown): void {
        const table = this.Table!;
        const value = raw as Partial<Table> | null;
        if (typeof value !== "object" || value === null || !Array.isArray(value.stakes) || !Number.isInteger(value.rev)) {
            return;
        }
        const members = table.seats.map((seat) => seat.member);
        const refused = new Map<string, string>();
        table.stakes = value.stakes.slice(0, MAX_STAKES).flatMap((raw: unknown) => {
            const stake = cleanStake(raw, members);
            // Only outfits: they came with this, so whoever sends one can leave pieces out of it again
            const unknown = stake?.kind === "set" && stake.clothes ? this.unknownIn(raw, stake) : [];
            if (stake && unknown.length > 0) {
                this.send("edit", { edit: { drop: stake.id, places: unknown.map((piece) => piece.group) } });
                this.Note = this.leftOut(unknown);
                this.send("note", { text: this.Note });
            } else if (JSON.stringify(stake) !== JSON.stringify(raw)) {
                // Items or rules only the other game knows: they could never agree to the same thing
                refused.set(String((raw as Stake | null)?.id), `${this.myName}'s game does not know everything in it`);
            }
            return stake ? [stake] : [];
        });
        table.game = value.game === "dice" ? "dice" : "coin";
        table.aloud = value.aloud === true;
        table.rev = value.rev!;
        this.Result = null;
        this.newList(!this.ownEdit);
        this.ownEdit = false;
        // What the player cannot pay goes off the table again
        for (const stake of table.stakes) {
            const no = this.stakeRefusal(stake);
            if (no !== null) {
                refused.set(stake.id, no);
            }
        }
        for (const [id, no] of refused) {
            this.send("edit", { edit: { remove: id } });
            this.send("note", { text: `Not possible: ${no}.` });
        }
    }

    /** Why this cannot be put on the table, or null. Exact for the player; for the other one as far as we can see. */
    stakeRefusal(stake: Pick<Stake, "kind" | "who"> & Partial<Stake>): string | null {
        const other = this.Other;
        if (!other) {
            return "there is no bet";
        }
        if (stake.kind === "set" && "clothes" in stake && stake.clothes?.length) {
            const version = parseBCSVersion(getChatroomCharacter(other.member)?.BCSVersion ?? "");
            if (version && BCSVersionCompare(version, parseBCSVersion("0.3.0")!) < 0) {
                return `${other.name}'s BCS does not know outfits yet, it needs an update to 0.3.0`;
            }
        }
        return stake.who === this.me ? this.myRefusal(stake, other) : this.theirRefusal(stake, other);
    }

    private myRefusal(stake: Pick<Stake, "kind" | "who"> & Partial<Stake>, other: Player2): string | null {
        const name = this.myName;
        switch (stake.kind) {
            case "rules":
                return "rules" in stake && Object.keys(stake.rules ?? {}).every((id) => this.fixedRule(id))
                        ? `${name}'s owner has locked these rules` : null;
            case "set":
                return "items" in stake ? this.takenRefusal(name, this.me, stake.items!)
                    ?? ([...stake.items!, ...stake.clothes ?? []].every((item) => this.blocked(item)) ? `${name} blocked these items` : null) : null;
            case "time":
                return this.timed(other.member).length > 0 || (("start" in stake ? stake.start! : 1) > 0 && this.endless(other.member).length > 0)
                    ? null : `there is no time on ${name} to play for`;
            case "double":
                return this.owedTo(other.member).length === 0 ? `${name} owes them nothing with a timer` : null;
            case "freedom":
                return Player.Ownership || Player.Owner ? `${name} has an owner already`
                    : FindCharacterInRoom(other.member, { Name: false, Nickname: false })?.Ownership?.MemberNumber === this.me ? `${name} owns them`
                        : this.rules.ruleInEffect("protect.ownerChanges") ? `a rule forbids ${name} to submit to somebody` : null;
        }
    }

    private theirRefusal(stake: Pick<Stake, "kind" | "who"> & Partial<Stake>, other: Player2): string | null {
        const them = getChatroomCharacter(other.member);
        if (!them) {
            return "they are not in this room";
        }
        const debts = this.remoteDebts(them);
        switch (stake.kind) {
            case "rules":
                return takesNothing(them) ? `${other.name} is Dominant, and rules only work for them once their BCS is updated to 0.3.1` : null;
            case "time": {
                const { left, endless } = this.sentence(other.member);
                return left > 0 || (("start" in stake ? stake.start! : 1) > 0 && endless > 0) ? null : `there is no time on ${other.name} to play for`;
            }
            case "double":
                return debts.some((debt) => debt.winner === this.me && debt.until !== null) ? null : `${other.name} owes you nothing with a timer`;
            case "freedom":
                return them.Character.Ownership || them.Character.Owner ? `${other.name} has an owner already`
                    : Player.Ownership?.MemberNumber === other.member ? `${other.name} owns you`
                        : this.rules.ruleInEffect("protect.newSubs") ? "a rule forbids you to take new submissives" : null;
            case "set":
                return "items" in stake ? this.takenRefusal(other.name, other.member, stake.items!) : null;
        }
    }

    /**
     * What is in this place already, or null when it is free. What somebody wears or has cursed is never
     * part of a bet: it can be a present or their owner's, and nobody could give it back afterwards.
     * Only something lost in an earlier bet may make room.
     */
    takenBy(member: number, group: AssetGroupItemName): string | null {
        const mine = member === this.me;
        const C = mine ? Player : FindCharacterInRoom(member, { Name: false, Nickname: false });
        const them = mine ? null : getChatroomCharacter(member);
        const worn = C && InventoryGet(C, group);
        if (worn) {
            const lost = mine ? this.isLost(worn, group)
                : them !== null && this.remoteDebts(them).some((debt) => Array.isArray(debt.pieces) && debt.pieces.includes(`${group}:${worn.Asset.Name}`));
            return lost ? null : worn.Craft?.Name || worn.Asset.Description;
        }
        const curses = this.ModuleManager.getModule<Curses>("curses");
        const cursed = mine ? curses?.activeGroups().includes(group) || curses?.bcxCurses(group)
            : (them?.BCSData?.["curses"]?.["slots"] as Record<string, { active?: boolean }> | undefined)?.[group]?.active === true;
        return cursed ? `a curse (${placeName(group)})` : null;
    }

    private takenRefusal(name: string, member: number, items: readonly SetItem[]): string | null {
        const there = items.flatMap((item) => this.takenBy(member, item.group) ?? []);
        if (there.length > 0) {
            return `${name} has something on there already: ${listed(there)}. What somebody wears is never part of a bet`;
        }
        const personal = items.some((item) => item.once) ? this.replaceable(member) : [];
        return personal.length === 0 ? null : `${name} wears ${listed(personal)}, and an LSCG curse could replace that. `
            + "Only an owner, lover or family lock keeps it safe";
    }

    /** Collars and crafted items an LSCG curse may take off: it spares only what its maker cannot unlock. */
    private replaceable(member: number): string[] {
        const C = member === this.me ? Player : FindCharacterInRoom(member, { Name: false, Nickname: false });
        return (C?.Appearance ?? []).filter((item) => item.Asset.Group.Category === "Item" && (item.Craft || item.Asset.Group.Name === "ItemNeck")
            && this.takenBy(member, item.Asset.Group.Name as AssetGroupItemName) !== null
            && !InventoryOwnerOnlyItem(item) && !InventoryLoverOnlyItem(item) && !InventoryFamilyOnlyItem(item))
            .map((item) => item.Craft?.Name || item.Asset.Description);
    }

    // --- The toss ---

    /** What exactly was agreed on, the same text on both sides. */
    private agreedText(): string {
        const { id, seats, game, aloud, stakes, rev } = this.Table!;
        return JSON.stringify([id, seats.map((seat) => seat.member), game, aloud, rev, stakes]);
    }

    /** Yes to everything on the table. */
    agree(): Promise<void> {
        return this.inTurn(async () => {
            const table = this.Table;
            if (!table || this.Phase !== "open" || this.mine || table.stakes.length === 0) {
                return;
            }
            const no = this.refusalWith(this.Other!.member)
                ?? table.stakes.map((stake) => this.stakeRefusal(stake)).find((reason) => reason !== null) ?? null;
            if (no !== null) {
                this.Note = `Not possible: ${no}.`;
                return;
            }
            this.Note = "";
            this.NotYet = false;
            const secret = randomText();
            this.mine = { secret, commit: hex(await sha256(secret)), table: hex(await sha256(this.agreedText())) };
            this.send("agree", { table: this.mine.table, commit: this.mine.commit });
            this.ready();
        });
    }

    /** Takes the yes back, as long as the other one has not said it too. */
    think(): void {
        void this.inTurn(() => {
            if (this.Phase === "open" && this.mine) {
                this.mine = null;
                this.send("think");
            }
        });
    }

    private ready(): void {
        if (this.mine && this.theirs) {
            this.setPhase("rolling");
            this.send("secret", { secret: this.mine.secret });
            // Nobody should miss how it falls
            this.ModuleManager.getModule<GUI>("gui")?.openBets();
        }
    }

    private startQuestion: AbortController | null = null;
    /** Shows the question; replaceable, so the tests can answer. */
    askStart: (text: string, withdrawn: AbortSignal, danger: boolean) => Promise<boolean> =
        (text, withdrawn, danger) => modalAsk(text, START_LASTS, withdrawn, danger, ["Start the bet", "Not yet"]);

    /** What betting the own freedom means, said before it can count. */
    freedomWarning(): string {
        return `You are betting your freedom. If you lose, you become ${this.Other!.name}'s submissive: it starts as a trial, `
            + "as always in the club, and your owner always controls your BCS.";
    }

    /** The other one is ready. Said wherever the player is: they may have closed the page, or think they are done. */
    private async askToStart(): Promise<void> {
        const other = this.Other!;
        const question = new AbortController();
        this.startQuestion = question;
        const pays = (who: number): string => this.Table!.stakes.filter((stake) => stake.who === who).map((stake) => {
            const text = stakeText(stake, stake.by === this.me, who === this.me);
            const rules = countedRules(stake);
            const which = rules.length > 6 ? `${rules.slice(0, 5).join(", ")} and ${rules.length - 5} more` : rules.join(", ");
            return `- ${text[0]!.toUpperCase()}${text.slice(1)}${stake.kind === "time" ? `. ${this.timeOutlook(stake)}` : ""}${which ? `: ${which}` : ""}`;
        }).join("\n") || "- Nothing";
        const freedom = this.Table!.stakes.some((stake) => stake.kind === "freedom" && stake.who === this.me);
        InfoBeep(`BCS: ${other.name} is ready to start the bet.`, 8000, true);
        const yes = await this.askStart(`${other.name} is ready to start the bet.\n\nIf you lose:\n${pays(this.me)}\n\nIf ${other.name} loses:\n${pays(other.member)}`
            + (freedom ? `\n\n${this.freedomWarning()}` : ""), question.signal, freedom);
        if (question.signal.aborted) {
            return;
        }
        this.startQuestion = null;
        if (yes) {
            await this.agree();
        } else {
            this.send("notYet");
        }
        if (!this.mine) {
            // To change something, or to see why it could not start
            this.ModuleManager.getModule<GUI>("gui")?.openBets();
        }
    }

    private async reveal(secret: unknown): Promise<void> {
        if (this.Phase !== "rolling" || !this.mine || !this.theirs || typeof secret !== "string" || secret.length > 64) {
            return;
        }
        if (hex(await sha256(secret)) !== this.theirs.commit) {
            this.leave(true, "The bet is off: the other side changed its number.");
            return;
        }
        const table = this.Table!;
        const secrets = this.hosting ? [this.mine.secret, secret] : [secret, this.mine.secret];
        this.finish(table, toss(table.game, await sha256([table.id, table.rev, ...secrets].join(":"))));
    }

    private finish(table: Table, outcome: Outcome): void {
        const winner = table.seats[outcome.winner];
        const loser = table.seats[1 - outcome.winner]!;
        const won = winner.member === this.me;
        const lost = table.stakes.filter((stake) => stake.who === loser.member);
        this.Result = { ...outcome, won, loserName: loser.name, lost: lost.map((stake) => stakeText(stake, true, !won, true)), gained: [], at: Date.now() };
        this.setPhase("done");

        // Paid at once, so leaving during the show helps nobody; told when it is over
        const told: string[] = won ? this.collect(table.stakes, loser) : this.pay(lost, winner);
        const them = getChatroomCharacter(winner.member);
        const owned = !won && them !== null && this.authority.isOwnerOf(them);
        this.Result.gained = won ? told : table.stakes.flatMap((stake) => (stake.kind === "time" && stake.who === winner.member ? [`${winner.name} gets ${timeWon(stake)}${owned ? "" : ", as far as you may change their rules"}.`] : []));
        // Told to others only when it is sure: a stranger's bet may not shorten anything
        const time = table.stakes.find((stake): stake is Stake & { kind: "time" } => stake.kind === "time" && stake.who === winner.member);
        const reward = time && (won ? told.includes(`You won: ${timeWon(time)}.`) : owned) ? timeWon(time) : null;
        this.Events.emit("betEnded", { won });
        const toRoom = lost.length > 0 ? lost.map((stake) => stakeText(stake, false, false, true)).join("; ") : "nothing";
        const mine = won || lost.length === 0 ? toRoom : lost.map((stake) => stakeText(stake, false, true, true)).join("; ");
        this.record(`You ${won ? "won against" : "lost to"} ${won ? loser.name : winner.name} (#${won ? loser.member : winner.member}). `
            + `At stake for ${won ? "them" : "you"}: ${mine}${reward ? `. ${won ? "You" : "They"} got ${reward}` : ""}`);
        const host = this.hosting;
        setTimeout(() => {
            if (host && table.aloud) {
                const how = outcome.rolls
                    ? `roll the dice: ${table.seats.map((seat, i) => `${seat.name} has ${outcome.rolls![i as 0 | 1].reduce((a, b) => a + b)}`).join(", ")}`
                    : `flip a coin: ${outcome.heads ? "heads" : "tails"}`;
                this.tellRoom(`${table.seats[0].name} and ${table.seats[1].name} ${how}. ${winner.name} wins${reward ? ` ${reward}` : ""}${lost.length > 0 ? `, and ${loser.name} pays with ${toRoom}` : ""}.`);
            }
            for (const line of told) {
                BCSNotifyPlayer(line);
            }
            if (won && lost.some((stake) => stake.kind === "freedom")) {
                this.takeFreedom(loser);
            }
            this.changed();
        }, SHOW_MS);
    }

    /** What winning brings the player themselves. */
    private collect(stakes: Stake[], from: Player2): string[] {
        const told: string[] = [];
        for (const stake of stakes.filter((s) => s.who === this.me)) {
            if (stake.kind === "time") {
                told.push(this.moveTime(stake, true, from.member) ? `You won: ${timeWon(stake)}.`
                    : `You won, but ${from.name} may not change your rules, so your time stays as it is.`);
            } else if (stake.kind === "double") {
                this.owedTo(from.member).forEach((debt) => this.endDebt(debt.id));
                told.push(`You won: you owe ${from.name} nothing any more.`);
            }
        }
        return told;
    }

    /** Everything the player lost, put on by their own client. */
    private pay(stakes: Stake[], to: Player2): string[] {
        const told: string[] = [];
        // Time first: it is about what was there before this bet
        const order = (stake: Stake): number => (stake.kind === "time" || stake.kind === "double" ? 0 : 1);
        for (const stake of [...stakes].sort((a, b) => order(a) - order(b))) {
            switch (stake.kind) {
                case "time":
                    this.moveTime(stake, false, to.member);
                    break;
                case "double":
                    for (const debt of this.owedTo(to.member)) {
                        debt.until! += Math.max(0, debt.until! - clubTime());
                    }
                    break;
                case "rules":
                case "set":
                    this.addDebt(stake, to);
                    break;
                case "freedom":
                    this.freedomLost = { to: to.member, name: to.name, until: Date.now() + MINUTE };
                    break;
            }
            told.push(`You lost the bet and pay with ${stakeText(stake, true, true, true)}.`);
        }
        return told;
    }

    // --- Freedom ---

    private freedomLost: { to: number; name: string; until: number } | null = null;

    /** The winner's half of the game's own trial: offer it. */
    private takeFreedom(loser: Player2): void {
        ServerSend("AccountOwnership", { MemberNumber: loser.member, Action: "Propose" });
        SendBCSMessage({ message: "Bet", action: "collar" }, loser.member);
    }

    /** The loser's half: accept it. Only right after a bet that was lost to exactly this person. */
    private collared(sender: Character, member: number): void {
        const lost = this.freedomLost;
        this.freedomLost = null;
        if (lost?.to !== member || Date.now() > lost.until || Player.Ownership?.MemberNumber != null || Player.Owner) {
            return;
        }
        ServerSend("AccountOwnership", { MemberNumber: member, Action: "Accept" });
        setTimeout(() => {
            if (Player.Ownership?.MemberNumber !== member) {
                BCSNotifyPlayer(`You lost your freedom to ${lost.name}, but the game did not start the trial. They can still offer it on your profile.`);
                return;
            }
            // That was at stake, so it counts for a Dominant too
            this.authority.giveControl();
            this.tellRoom(`${this.myName} gambled their freedom away and belongs to ${nameOf(sender)} now.`);
            this.record(`You lost your freedom to ${lost.name} (#${member})`);
        }, 3000);
    }

    // --- What was lost ---

    get Debts(): Debt[] {
        return this.Data.debts as Debt[];
    }

    /** What people in this room lost to the player. */
    owedToMe(): { from: BCSCharacter; debt: DebtInfo }[] {
        return this.candidates().flatMap((from) => this.remoteDebts(from)
            .filter((debt) => debt.winner === this.me).map((debt) => ({ from, debt })));
    }

    /** What others see of a debt. */
    info({ id, winner, winnerName, text, since, until, fewer, items, clothes }: Debt): DebtInfo {
        const on = [...items.map((item) => item.name), ...(clothes ? ["the clothes"] : [])];
        const left = fewer && on.length > 0 ? { left: on.join(", ") } : {};
        // All of them, so nothing has to be sent again whenever one goes on or comes off
        const pieces = items.length > 0 ? { pieces: items.map((item) => `${item.group}:${item.asset}`) } : {};
        return { id, winner, winnerName, text, since, until, ...left, ...pieces };
    }

    /** Debts of somebody else, as they show them. */
    remoteDebts(character: BCSCharacter): DebtInfo[] {
        const raw = character.BCSData?.["bets"]?.["debts"];
        return Array.isArray(raw) ? raw as DebtInfo[] : [];
    }

    /** What everyone with BCS may see. */
    publicBets(): Record<string, unknown> {
        return {
            dominant: this.Preset === "Dominant",
            ask: this.Data.ask !== false,
            table: this.Table !== null ? this.Other?.name : undefined,
            debts: this.Debts.map((debt) => this.info(debt)),
        };
    }

    holdsRule(id: string): boolean {
        return this.Debts.some((debt) => id in debt.rules);
    }

    /** How a lost rule goes on once the bet is over, or null. */
    ruleBefore(id: string): RuleBefore | null {
        return this.Debts.find((debt) => id in debt.rules)?.rules[id] ?? null;
    }

    setRuleBefore(id: string, before: RuleBefore): void {
        this.Debts.filter((debt) => id in debt.rules).forEach((debt) => { debt.rules[id] = jsonClone(before); });
    }

    /** The same for either side of the table, so nobody is offered what cannot be bet. */
    cannotBet(id: string, member: number): boolean {
        if (member === this.me) {
            return this.fixedRule(id);
        }
        const them = getChatroomCharacter(member);
        if (!them) {
            return false;
        }
        const access = new RemoteRuleAccess(this.rules, this.authority, them);
        return access.ownerLocked(id) || access.collarLocked(id);
    }

    /** Rules only the owner may touch are never at stake. */
    private fixedRule(id: string): boolean {
        return this.rules.isRuleOwnerLocked(id) || this.rules.isRuleCollarLocked(id);
    }

    private owedTo(member: number): Debt[] {
        return this.Debts.filter((debt) => debt.winner === member && debt.until !== null);
    }

    private addDebt(stake: Stake & { kind: "rules" | "set" }, to: Player2): void {
        const now = clubTime();
        const debt: Debt = {
            id: newId(), winner: to.member, winnerName: to.name,
            // Without the time: later bets can change how long it lasts
            text: stakeText(stake, true).replace(`, ${howLong(stake.minutes)}`, ""),
            // The set waits until the coin has fallen
            since: now + SHOW_MS, until: stake.minutes === 0 ? null : now + SHOW_MS + stake.minutes * MINUTE, rules: {}, items: [],
        };
        if (stake.kind === "set") {
            debt.items = stake.items.filter((item) => !this.blocked(item) && this.takenBy(this.me, item.group) === null);
            const clothes = stake.clothes?.filter((item) => !this.blocked(item)) ?? [];
            if (clothes.length > 0) {
                debt.clothes = clothes;
            }
            if (stake.cursed && debt.items.some((item) => item.group === stake.cursed)) {
                debt.cursed = stake.cursed;
            }
        } else {
            for (const [id, settings] of Object.entries(stake.rules)) {
                if (this.fixedRule(id)) {
                    continue;
                }
                const { active, enforce, settings: own } = this.rules.peekRuleState(id);
                // Lost before: what counts is how it was before all bets
                debt.rules[id] = jsonClone(this.ruleBefore(id) ?? { active, enforce, settings: own });
                // A rule that was off starts fresh, so nobody can set it to "hardly anything" before losing it
                const fresh = active ? {} : Object.fromEntries((this.rules.getDefinition(id)?.settings ?? [])
                    .flatMap((s) => ("default" in s ? [[s.name, jsonClone(s.default)]] : [])));
                this.rules.asOwner(() => {
                    for (const [name, value] of Object.entries({ ...fresh, ...settings })) {
                        this.rules.setRuleSetting(id, name, value);
                    }
                    this.rules.setRuleEnforce(id, true);
                    this.rules.setRuleActive(id, true, { member: to.member, name: to.name });
                });
            }
        }
        if (stillOwed(debt)) {
            this.Data.debts = [...this.Debts, debt];
        }
    }

    /** Ends a debt: rules go back to how they were, restraints come off. */
    private endDebt(id: string, text?: string): void {
        const debt = this.Debts.find((d) => d.id === id);
        if (!debt) {
            return;
        }
        this.Data.debts = this.Debts.filter((d) => d !== debt);
        this.rules.asOwner(() => {
            for (const [rule, before] of Object.entries(debt.rules)) {
                if (this.holdsRule(rule) || !this.rules.getDefinition(rule)) {
                    continue;
                }
                for (const [name, value] of Object.entries(before.settings)) {
                    this.rules.setRuleSetting(rule, name, value);
                }
                this.rules.setRuleEnforce(rule, before.enforce);
                this.rules.setRuleActive(rule, before.active);
            }
        });
        for (const item of debt.items) {
            const worn = InventoryGet(Player, item.group);
            if (worn && isPiece(worn, item) && !this.pieceFor(item.group) && !this.untouchable(worn)) {
                InventoryRemove(Player, item.group, false);
                this.dirty = true;
            }
        }
        this.holdClothes();
        this.refreshLooks();
        if (text) {
            BCSNotifyPlayer(text);
            this.record(text);
        }
        this.changed();
    }

    /** The owner changed these rules themselves: that stands, also when the bet is over. */
    letGo(rules: readonly string[]): void {
        for (const debt of this.Debts) {
            rules.forEach((id) => delete debt.rules[id]);
        }
        this.Data.debts = this.Debts.filter(stillOwed);
    }

    /** The lost items the player is wearing right now. */
    private heldNow(): SetItem[] {
        return this.Debts.flatMap((debt) => debt.items).filter((item) => {
            const worn = InventoryGet(Player, item.group);
            return worn !== null && this.pieceFor(item.group) === item && isPiece(worn, item);
        });
    }

    /** Whether the player wears this because of a bet. */
    private isLost(worn: Item, group: string): boolean {
        return this.Debts.some((debt) => debt.items.some((item) => item.group === group && isPiece(worn, item)));
    }

    /** Whether this person may end the debt: the owner always, its winner unless somebody else alone controls the player. */
    private mayEnd(debt: Debt, member: number): boolean {
        const sole = this.authority.SoleControl;
        return this.authority.isOwner(member) || (debt.winner === member && (sole === null || sole === member));
    }

    /** Whether only the winner (and the owner) can take it off: when they own the player, or alone control them. */
    private keptByWinner(debt: Debt): boolean {
        return this.authority.isOwner(debt.winner) || this.authority.SoleControl === debt.winner;
    }

    /**
     * Whatever anybody but the player takes off by hand is no longer owed: the
     * winner may never be seen again. A cursed piece takes its sleeping curse along.
     */
    private takenOff(items: SetItem[], by: number): void {
        const debtOf = (item: SetItem): Debt => this.Debts.find((debt) => debt.items.includes(item))!;
        const kept = items.filter((item) => this.keptByWinner(debtOf(item)) && !this.mayEnd(debtOf(item), by));
        if (kept.length > 0) {
            this.explainTo(by, kept[0]!, debtOf(kept[0]!));
        }
        items = items.filter((item) => !kept.includes(item));
        if (items.length === 0) {
            return;
        }
        // Lost more than once: the same place from an older bet would only put something on again
        const places = new Set(items.map((item) => item.group));
        const who = this.authority.isOwner(by) ? "Your owner" : getChatroomCharacter(by)?.Nickname ?? `#${by}`;
        const text = `${who} took off what you had lost in a bet: ${items.map((item) => item.name).join(", ")}. It stays off.`;
        this.Data.debts = this.Debts.map((debt) => {
            const off = this.keptByWinner(debt) && !this.mayEnd(debt, by) ? [] : debt.items.filter((item) => places.has(item.group));
            const broken = !debt.sprung && off.some((item) => item.group === debt.cursed);
            if (off.length === 0) {
                return debt;
            }
            const rest: Debt = { ...debt, fewer: true, items: broken ? [] : debt.items.filter((item) => !off.includes(item)) };
            if (broken) {
                delete rest.clothes;
            }
            return rest;
        }).filter(stillOwed);
        BCSNotifyPlayer(text);
        this.record(text);
        this.changed();
    }

    /** When each explanation was last given, so it does not come with every try. */
    private readonly explained = new Map<string, number>();
    private explainNow(what: string): boolean {
        const now = Date.now();
        if (now - (this.explained.get(what) ?? -Infinity) < EXPLAIN_AGAIN) {
            return false;
        }
        this.explained.set(what, now);
        return true;
    }

    /** Tells somebody who took it off in vain why it goes back on; they may not have BCS. */
    private explainTo(member: number, item: SetItem, debt: Debt): void {
        const them = ChatRoomCharacter.find((c) => c.MemberNumber === member);
        if (them && this.explainNow(`${member}:${debt.id}`)) {
            SendAction(`"${item.name}" goes back on: ${Player.Nickname || Player.Name} lost it in a bet to ${debt.winnerName}, who decides when it comes off.`, them);
        }
    }

    /** How the player gets out of this debt. */
    private howItEnds(debt: Debt): string {
        if (debt.until !== null) {
            return `It is over in ${timeText(debt.until - clubTime())}.`;
        }
        const opens = this.ownWayOut(debt);
        return `You can end it yourself under Bets in BCS${opens === null ? "" : ` in ${duration(opens - clubTime())}`}.`;
    }

    /** Where a lost rule comes from and how it ends; null for every other rule. */
    reasonFor(id: string): string | null {
        const debt = this.Debts.find((d) => id in d.rules);
        return debt ? `you lost it in a bet to ${debt.winnerName}. ${this.howItEnds(debt)}` : null;
    }

    private reminded = false;
    /** After logging in: what the player still owes, in case they forgot. */
    private remind(): void {
        if (this.reminded || !ServerPlayerIsInChatRoom()) {
            return;
        }
        this.reminded = true;
        for (const debt of this.Debts.slice(0, 5)) {
            BCSNotifyPlayer(`You still have a lost bet with ${debt.winnerName}: ${debt.text}. ${this.howItEnds(debt)}`);
        }
        if (this.Debts.length > 5) {
            BCSNotifyPlayer(`${this.Debts.length - 5} more are listed under Bets in BCS.`);
        }
    }

    /** The owner takes the player out of everything: the table and all that was lost. */
    stopAll(character: BCSCharacter): void {
        SendBCSMessage({ message: "Bet", action: "stopAll" }, character.MemberNumber);
    }

    /** Whom somebody is betting with right now, or null. */
    remoteTable(character: BCSCharacter): string | null {
        const name = character.BCSData?.["bets"]?.["table"];
        return typeof name === "string" ? name : null;
    }

    /** Why the player cannot end this debt themselves, or null. */
    ownWayOut(debt: Debt): number | null {
        const opens = debt.until === null ? debt.since + OWN_WAY_OUT : null;
        return opens === null || clubTime() < opens ? opens ?? debt.until : null;
    }

    endMyself(id: string): void {
        const debt = this.Debts.find((d) => d.id === id);
        if (debt && this.ownWayOut(debt) === null) {
            this.endDebt(id, `You ended what you lost to ${debt.winnerName}: ${debt.text}.`);
        }
    }

    letOff(character: BCSCharacter, debt: string): void {
        SendBCSMessage({ message: "Bet", action: "letOff", debt }, character.MemberNumber);
    }

    /** Everything on the player with an end, and whether this person can let them off earlier. */
    private timed(against: number): { left: number; shorten: boolean; move: (ms: number) => void }[] {
        const owner = this.authority.isOwner(against);
        const may = (permission: string, scope: string): boolean => owner || this.authority.hasPermission(against, permission, scope);
        const things: { left: number; shorten: boolean; move: (ms: number) => void }[] = [];
        for (const debt of this.Debts) {
            if (debt.until !== null) {
                things.push({ left: debt.until - clubTime(), shorten: owner || debt.winner === against, move: (ms) => { debt.until! += ms; } });
            }
        }
        for (const { id } of this.rules.Definitions) {
            const state = this.rules.peekRuleState(id);
            const end = state.conditions?.timerEnd;
            if (state.active && typeof end === "number" && !this.holdsRule(id) && (owner || !this.fixedRule(id))) {
                const move = (ms: number): boolean => this.rules.moveTimer(id, ms);
                things.push({ left: end - Date.now(), shorten: may("rules.edit", id), move: (ms) => void (owner ? this.rules.asOwner(() => move(ms)) : move(ms)) });
            }
        }
        for (const slot of this.curseSlots()) {
            const ownersCurse = slot.addedBy !== undefined && this.authority.isOwner(slot.addedBy.member);
            const end = slot.conditions?.timerEnd;
            if (slot.active && typeof end === "number" && (owner || !ownersCurse)) {
                things.push({ left: end - Date.now(), shorten: may("curses.edit", slot.group), move: (ms) => { slot.conditions!.timerEnd! += ms; } });
            }
        }
        return things.filter((thing) => thing.left > 0);
    }

    private curseSlots(): CurseSlotData[] {
        return Object.values(this.ModuleManager.getModule<Curses>("curses")?.Slots ?? {});
    }

    /** What has no end yet and may get one from this person: an end is a way out, so they need the right to change it. */
    private endless(against: number): ((end: number) => void)[] {
        const owner = this.authority.isOwner(against);
        const may = (permission: string, scope: string): boolean => owner || this.authority.hasPermission(against, permission, scope);
        const rules = this.rules.Definitions.map((d) => d.id).filter((id) => {
            const state = this.rules.peekRuleState(id);
            return state.active && typeof state.conditions?.timerEnd !== "number" && !this.holdsRule(id)
                && !this.rules.isRuleCollarLocked(id) && (owner || !this.fixedRule(id)) && may("rules.edit", id);
        }).map((id) => (end: number): void => {
            const start = (): void => this.rules.startTimer(id, end);
            void (owner ? this.rules.asOwner(start) : start());
        });
        const curses = this.curseSlots().filter((slot) => slot.active && typeof slot.conditions?.timerEnd !== "number"
            && (owner || !(slot.addedBy !== undefined && this.authority.isOwner(slot.addedBy.member))) && may("curses.edit", slot.group))
            .map((slot) => (end: number): void => { slot.conditions = { ...slot.conditions, timerEnd: end, timerAction: "deactivate" }; });
        return [...rules, ...curses];
    }

    /** The player won or lost time; returns whether anything on them changed. */
    private moveTime(stake: Stake & { kind: "time" }, won: boolean, against: number): boolean {
        if (stake.start > 0) {
            const end = Date.now() + stake.start * MINUTE;
            this.endless(against).forEach((start) => start(end));
        }
        const things = this.timed(against).filter((thing) => !won || thing.shorten);
        for (const { left, move } of things) {
            move(won ? -(stake.off === 0 ? left / 2 : stake.off * MINUTE)
                : Math.min(stake.minutes === 0 ? left : stake.minutes * MINUTE, Math.max(0, LONGEST - left)));
        }
        return things.length > 0;
    }

    /** How much time somebody at the table has left, at most, and how much on them has no end. */
    sentence(who: number): { left: number; endless: number; shorten: boolean } {
        const other = this.Other!.member;
        if (who === this.me) {
            const things = this.timed(other);
            return {
                left: Math.max(0, ...things.map((thing) => thing.left)), endless: this.endless(other).length,
                shorten: things.length === 0 || things.some((thing) => thing.shorten),
            };
        }
        const them = getChatroomCharacter(who);
        const active = [
            ...Object.values((them?.BCSData?.["rules"]?.["rules"] ?? {}) as Record<string, RuleStateData>),
            ...Object.values((them?.BCSData?.["curses"]?.["slots"] ?? {}) as Record<string, RuleStateData>),
        ].filter((thing) => thing.active);
        const ends = active.map((thing) => thing.conditions?.timerEnd).filter((end) => typeof end === "number");
        const debts = them ? this.remoteDebts(them).flatMap((debt) => (debt.until === null ? [] : [debt.until - clubTime()])) : [];
        return { left: Math.max(0, ...debts, ...ends.map((end) => end - Date.now())), endless: active.length - ends.length, shorten: true };
    }

    /** What a time bet means in numbers right now, for the page. */
    timeOutlook(stake: Pick<Stake & { kind: "time" }, "who" | "minutes" | "off" | "start">): string {
        const mine = stake.who === this.me;
        const now = this.sentence(stake.who);
        const left = Math.max(now.left, now.endless > 0 ? stake.start * MINUTE : 0);
        const lost = left + Math.min(stake.minutes === 0 ? left : stake.minutes * MINUTE, Math.max(0, LONGEST - left));
        const won = stake.off === 0 ? left / 2 : left - stake.off * MINUTE;
        if (left === 0) {
            return "There is no time to play for yet.";
        }
        return `${mine ? "You have" : "They have"} ${timeText(left)} to go. That becomes ${timeText(lost)} when ${mine ? "you lose" : "they lose"}, `
            + (now.shorten ? `and ${won <= 0 ? "nothing" : timeText(won)} when ${mine ? "you win" : "they win"}.`
                : `but stays as it is when you win, because ${this.Other!.name} may not change your rules.`);
    }

    // --- Restraints ---

    private dirty = false;
    /** Pieces that were on already: when one has to go on again, the player learns why. */
    private readonly putOnBefore = new WeakSet<SetItem>();
    private readonly restores = new Map<string, { at: number; row: number; restUntil: number }>();

    private blocked(item: SetItem | ClothItem): boolean {
        return InventoryIsPermissionBlocked(Player, item.asset as AssetName, item.group);
    }

    /** Owner and lover items stay where they are, whatever was bet. */
    private untouchable(item: Item): boolean {
        // Also anything somebody else has put a padlock on, the owner first of all
        const lockedBy = item.Property?.LockedBy ? item.Property.LockMemberNumber : undefined;
        return InventoryOwnerOnlyItem(item) || InventoryLoverOnlyItem(item) || InventoryFamilyOnlyItem(item)
            || (lockedBy !== undefined && lockedBy !== this.me);
    }

    /** Somebody else made it for the player, and it did not come from a bet. */
    private isPresent(worn: Item, group: string): boolean {
        const maker = worn.Craft?.MemberNumber;
        return typeof maker === "number" && maker !== this.me && !this.isLost(worn, group);
    }

    /** What a lost bet wants in this place right now: the latest one counts. */
    private pieceFor(group: string): SetItem | null {
        const now = clubTime();
        for (const debt of [...this.Debts].reverse()) {
            const piece = debt.items.find((item) => item.group === group);
            if (piece && now >= debt.since && (!debt.cursed || debt.cursed === group || debt.sprung)) {
                return piece;
            }
        }
        return null;
    }

    /** While an LSCG curse spreads, what it puts on stays: a lost item in the same place gives way for good. */
    private giveWay(): void {
        const spreading = this.spreading;
        if (!spreading) {
            return;
        }
        const key = InventoryGet(Player, spreading.group);
        if (Date.now() > spreading.until && !(key?.Craft && key.Craft.Name === spreading.craft)) {
            this.spreading = null;
            return;
        }
        const replaced = this.Debts.flatMap((debt) => debt.items).filter((item) => {
            const worn = InventoryGet(Player, item.group);
            return !item.once && worn && worn.Asset.Name !== item.asset && !this.untouchable(worn);
        });
        if (replaced.length > 0) {
            this.Data.debts = this.Debts
                .map((debt) => (debt.items.some((item) => replaced.includes(item))
                    ? { ...debt, fewer: true, items: debt.items.filter((item) => !replaced.includes(item)) } : debt))
                .filter(stillOwed);
            this.changed();
        }
        // The same for the clothes it brings: those are worn from now on
        const dressed = this.outfitNow();
        if (dressed && this.Data.putAway && !this.wearsOutfit(dressed)) {
            this.takeOver(dressed);
        }
    }

    /** An LSCG craft is on: that part of the bet is paid, whatever happens to the item now. */
    private paidOnce(piece: SetItem): void {
        this.spreading = { group: piece.group, craft: piece.craft?.Name ?? piece.name, until: Date.now() + CURSE_STARTS };
        const debt = this.Debts.find((d) => d.items.includes(piece));
        if (!debt) {
            return;
        }
        const items = debt.items.filter((item) => item !== piece);
        const rest: Debt = { ...debt, items };
        if (debt.cursed === piece.group) {
            delete rest.cursed;
        }
        const paid = !stillOwed(rest);
        this.Data.debts = this.Debts.flatMap((d) => (d !== debt ? [d] : paid ? [] : [rest]));
        if (paid) {
            const text = `"${piece.name}" is on you now, so your bet with ${debt.winnerName} is paid.`;
            BCSNotifyPlayer(text);
            this.record(text);
        }
        this.changed();
    }

    /**
     * Whether nothing but lost items keeps the player from this place on somebody they own. What is worn
     * there was never at stake, so the owner gets to it as before: a collar under a lost hood, for example.
     */
    private onlyBetCovers(C: Character, group: string): boolean {
        const them = C.IsPlayer() || typeof C.MemberNumber !== "number" ? null : getChatroomCharacter(C.MemberNumber);
        if (!them || !this.authority.isOwnerOf(them)) {
            return false;
        }
        const lost = this.remoteDebts(them).flatMap((debt) => (Array.isArray(debt.pieces) ? debt.pieces : []));
        return lost.length > 0 && !isCovered(group, C.Appearance.filter((item) => item.Asset.Group.Category === "Item"
            && !lost.includes(`${item.Asset.Group.Name}:${item.Asset.Name}`)).map(coverOf));
    }

    /** For the table: what these items would cover on whoever loses, or null. */
    coverNote(member: number, items: readonly SetItem[]): string | null {
        const C = member === this.me ? Player : FindCharacterInRoom(member, { Name: false, Nickname: false });
        const names = C ? hiddenUnder(C, items.map(coverOfPick)).map((item) => item.Craft?.Name || item.Asset.Description) : [];
        return names.length === 0 ? null : `This covers what ${member === this.me ? "you wear" : "they wear"} now: ${listed(names)}. `
            + `As long as it is on, only ${member === this.me ? "your" : "their"} owner gets to that, with BCS.`;
    }

    /** Something just went on: a collar nobody can take off any more looks like a bug otherwise. */
    private tellCovered(pieces: readonly SetItem[]): void {
        const covering = pieces.flatMap((piece) => {
            const worn = InventoryGet(Player, piece.group);
            return worn ? [{ piece, cover: coverOf(worn) }] : [];
        });
        const lost = new Set(this.Debts.flatMap((debt) => debt.items.map((item) => item.group as string)));
        const hidden = hiddenUnder(Player, covering.map(({ cover }) => cover)).filter((item) => !lost.has(item.Asset.Group.Name));
        if (hidden.length === 0) {
            return;
        }
        const by = covering.filter(({ cover }) => hidden.some((item) => isCovered(item.Asset.Group.Name, [cover]))).map(({ piece }) => `"${piece.name}"`);
        const owner = this.authority.OwnerControls ? " Only your owner still gets to it, with BCS." : "";
        BCSNotifyPlayer(`${listed(by)} ${by.length === 1 ? "covers" : "cover"} what you wear underneath: ${listed(hidden.map((item) => item.Craft?.Name || item.Asset.Description))}. `
            + `That was not part of the bet, but it stays on until ${by.length === 1 ? "this comes" : "these come"} off.${owner}`);
    }

    private holdRestraints(): void {
        this.giveWay();
        const fresh: SetItem[] = [];
        const curses = this.ModuleManager.getModule<Curses>("curses");
        const now = Date.now();
        for (const group of new Set(this.Debts.flatMap((debt) => debt.items.map((item) => item.group)))) {
            const piece = this.pieceFor(group);
            const state = this.restores.get(group) ?? { at: 0, row: 0, restUntil: 0 };
            this.restores.set(group, state);
            if (!piece || now < state.restUntil) {
                continue;
            }
            const slot = curses?.getSlot(group);
            // What others cursed stays as they want it; a curse of the player's own is no way out
            if (slot?.active && slot.addedBy && slot.addedBy.member !== this.me) {
                continue;
            }
            const worn = InventoryGet(Player, group);
            if (worn && isPiece(worn, piece) && !piece.once) {
                this.putOnBefore.add(piece);
                state.row = 0;
                continue;
            }
            if ((worn && (this.untouchable(worn) || this.isPresent(worn, group) || curses?.bcxCurses(group))) || now - state.at < RESTORE_COOLDOWN) {
                continue;
            }
            if (slot?.active) {
                curses!.yieldSlot(group, 10_000);
            }
            state.at = now;
            if (++state.row > RESTORES_IN_A_ROW) {
                // Something else keeps taking it off: no endless fight
                Object.assign(state, { row: 0, restUntil: now + REST });
                warn(`The lost item on ${group} does not hold, trying again in a minute`);
                continue;
            }
            const cameOff = this.putOnBefore.has(piece);
            this.putOnBefore.add(piece);
            if (!this.putOn(piece)) {
                continue;
            }
            if (piece.once) {
                this.paidOnce(piece);
            } else if (cameOff) {
                const debt = this.Debts.find((d) => d.items.includes(piece))!;
                const who = this.keptByWinner(debt) ? `Only ${debt.winnerName}${this.authority.isOwner(debt.winner) ? "" : " or your owner"}` : "Anyone else in the room";
                BCSNotifyPlayer(`"${piece.name}" goes back on because you lost it in a bet to ${debt.winnerName}. `
                    + `${who} can take it off you. ${this.howItEnds(debt)}`);
            } else {
                fresh.push(piece);
            }
        }
        this.refreshLooks();
        if (fresh.length > 0) {
            this.tellCovered(fresh);
        }
    }

    // --- Clothes ---

    private get putAway(): PutAway | null {
        return this.Data.putAway as PutAway | null;
    }

    /** The lost outfit the player has to wear right now: the latest one counts. */
    private outfitNow(): Debt | null {
        const now = clubTime();
        return [...this.Debts].reverse().find((debt) => debt.clothes !== undefined && now >= debt.since && (!debt.cursed || debt.sprung)) ?? null;
    }

    /** Where the outfit has a say; a cursed place is left to its curse. */
    private openPlaces(): AssetGroupName[] {
        const curses = this.ModuleManager.getModule<Curses>("curses");
        const cursed = curses?.activeGroups() ?? [];
        return (this.putAway?.places ?? []).filter((place) => !cursed.includes(place) && !curses?.bcxCurses(place));
    }

    /** What belongs in this place; null for nothing, also when this game does not have it. */
    private clothFor(place: AssetGroupName, clothes: readonly ClothItem[]): ClothItem | null {
        const piece = clothes.find((item) => item.group === place);
        return piece && AssetGet(Player.AssetFamily, place, piece.asset as AssetName) ? piece : null;
    }

    private fitsIn(place: AssetGroupName, clothes: readonly ClothItem[]): boolean {
        const worn = InventoryGet(Player, place);
        const piece = this.clothFor(place, clothes);
        return worn ? piece !== null && isPiece(worn, piece) : piece === null;
    }

    private wearsOutfit(debt: Debt): boolean {
        return this.openPlaces().every((place) => this.fitsIn(place, debt.clothes!));
    }

    /** Changes the player's clothes: everything, or only what is not as it should be. */
    private dress(clothes: readonly ClothItem[], everything: boolean): void {
        const places = this.openPlaces().filter((place) => everything || !this.fitsIn(place, clothes));
        for (const place of places) {
            if (InventoryGet(Player, place)) {
                InventoryRemove(Player, place, false);
                this.dirty = true;
            }
        }
        for (const place of places) {
            const piece = this.clothFor(place, clothes);
            if (piece) {
                this.putOn(piece);
            }
        }
    }

    /** Whether this is a moment to change clothes: not in front of the mirror, and not in the middle of one of the club's own games. */
    private get mayDress(): boolean {
        return !DRESSING.includes(CurrentScreen) && OnlineGameAllowChange()
            && (ServerPlayerIsInChatRoom() || ["MainHall", "ChatSearch"].includes(CurrentScreen));
    }

    private readonly dressing = { at: 0, row: 0, restUntil: 0 };

    /** Keeps a lost outfit on, and gives the player their own clothes back afterwards. */
    private holdClothes(): void {
        const debt = this.outfitNow();
        if ((!debt && !this.putAway) || !this.mayDress) {
            return;
        }
        if (!debt) {
            this.dress(this.putAway!.clothes, true);
            this.Data.putAway = null;
            this.changed();
            BCSNotifyPlayer("You have your own clothes back.");
            return;
        }
        const now = Date.now();
        if (!this.putAway) {
            const places = clothingPlaces(Player);
            this.Data.putAway = { places, clothes: clothesAmong(Player.Appearance).filter((piece) => places.includes(piece.group)) };
            this.dress(debt.clothes!, true);
            this.dressing.at = now;
            this.wornFor = debt.id;
            this.changed();
            BCSNotifyPlayer(`Your own clothes are put away. They come back when the bet is over. Until then ${this.mayRedress(debt)} can change what you wear.`);
            return;
        }
        if (this.wearsOutfit(debt)) {
            this.wornFor = debt.id;
            this.dressing.row = 0;
            return;
        }
        if (now < this.dressing.restUntil || now - this.dressing.at < RESTORE_COOLDOWN) {
            return;
        }
        this.dressing.at = now;
        if (++this.dressing.row > RESTORES_IN_A_ROW) {
            Object.assign(this.dressing, { row: 0, restUntil: now + REST });
            warn("The lost outfit does not hold, trying again in a minute");
            return;
        }
        const again = this.wornFor === debt.id;
        this.dress(debt.clothes!, !again);
        this.wornFor = debt.id;
        if (again) {
            BCSNotifyPlayer(`You are back in what you have to wear because of your bet with ${debt.winnerName}. Only ${this.mayRedress(debt)} can change that. ${this.howItEnds(debt)}`);
        }
    }
    /** Which outfit was on already: when it has to go on again, the player learns why. */
    private wornFor: string | null = null;

    private mayRedress(debt: Debt): string {
        return this.keptByWinner(debt) ? `${debt.winnerName}${this.authority.isOwner(debt.winner) ? "" : " or your owner"}` : "others in the room";
    }

    /** What the player has on now is what they have to wear. */
    private takeOver(debt: Debt): void {
        const places = this.openPlaces();
        const elsewhere = debt.clothes!.filter((piece) => !places.includes(piece.group));
        debt.clothes = [...elsewhere, ...clothesAmong(Player.Appearance).filter((piece) => places.includes(piece.group))];
        this.changed();
    }

    /** Somebody else changed the player's clothes while they wear a lost outfit. */
    private redressed(debt: Debt, by: number): void {
        if (this.keptByWinner(debt) && !this.mayEnd(debt, by)) {
            const them = ChatRoomCharacter.find((c) => c.MemberNumber === by);
            if (them && this.explainNow(`${by}:${debt.id}`)) {
                SendAction(`What ${this.myName} wears goes back on: they lost a bet to ${debt.winnerName}, who decides about their clothes.`, them);
            }
            return;
        }
        this.takeOver(debt);
        if (this.explainNow(`redressed:${by}`)) {
            const who = this.authority.isOwner(by) ? "Your owner" : getChatroomCharacter(by)?.Nickname ?? nameOf(ChatRoomCharacter.find((c) => c.MemberNumber === by) ?? Player);
            BCSNotifyPlayer(`${who} changed what you wear. It stays like that until your bet with ${debt.winnerName} is over.`);
        }
    }

    /** Before BCS forgets everything: the player's own clothes are in its hands. */
    returnClothes(): void {
        if (this.putAway) {
            this.dress(this.putAway.clothes, true);
            this.Data.putAway = null;
            this.refreshLooks();
        }
    }

    /** For the table: clothes that stay off whoever loses, or null. */
    clothesNote(member: number, clothes: readonly ClothItem[]): string | null {
        const C = member === this.me ? Player : FindCharacterInRoom(member, { Name: false, Nickname: false });
        const off = C ? keptOff(C, clothes) : [];
        const whose = member === this.me ? "your" : "their";
        return off.length === 0 ? null : `Without ${listed(off.map((piece) => piece.name))}: ${whose} game settings say that nobody changes ${whose} ears, tail or wings.`;
    }

    private putOn(piece: SetItem | ClothItem): boolean {
        // Never with the lock of the craft: a password or an owner lock would keep everyone from taking it off
        const item = wearSpec(piece, piece.group, piece.craft && { ...piece.craft, Lock: "" });
        if (!item) {
            warn(`${piece.asset} cannot be worn on ${piece.group}`);
            return false;
        }
        if (!isPiece(item, piece)) {
            // The game did not take the craft as it is: what it made of it is the lost item from now on
            piece.craft = item.Craft ? jsonClone(item.Craft) : undefined;
        }
        if (piece.property !== undefined) {
            item.Property = jsonClone(piece.property);
            // It came from somebody else
            ValidationSanitizeProperties(Player, item);
        }
        this.dirty = true;
        return true;
    }

    /** One update for everything that changed: many at once would flood the server. */
    private refreshLooks(): void {
        if (!this.dirty) {
            return;
        }
        this.dirty = false;
        CharacterRefresh(Player, false);
        if (ServerPlayerIsInChatRoom()) {
            ChatRoomCharacterUpdate(Player);
        } else {
            ServerPlayerAppearanceSync();
        }
    }

    /** The cursed piece brings the others along. */
    private springCurses(): void {
        for (const debt of this.Debts) {
            if (!debt.cursed || debt.sprung || clubTime() < debt.since + CURSE_WAITS) {
                continue;
            }
            const cursed = debt.items.find((item) => item.group === debt.cursed)!;
            // Not without the piece itself
            if (InventoryGet(Player, cursed.group)?.Asset.Name === cursed.asset) {
                debt.sprung = true;
                this.tellRoom(`The curse on "${cursed.name}" awakens and puts ${this.myName} in a ${debt.clothes ? "whole new outfit" : "full set of restraints"}.`);
            }
        }
    }

    /** Why an LSCG curse would do nothing on this player, or null. */
    curseNote(member: number): string | null {
        const character = member === this.me ? Player : FindCharacterInRoom(member, { Name: false, Nickname: false });
        return character ? curseSleeps(character, member === this.me ? this.myName : this.Other?.name ?? character.Name) : null;
    }

    // --- Saved sets ---

    private readonly store = new AccountStore<RestraintSet>("BCSOutfits");

    get Sets(): RestraintSet[] {
        return this.store.items;
    }

    /** Before 0.3.0 they were part of the save itself. */
    private moveSets(): void {
        const old = this.Data.sets as RestraintSet[] | undefined;
        if (Array.isArray(old) && old.length > 0 && this.store.keep([...this.Sets, ...jsonClone(old).filter((set) => !this.Sets.some((other) => other.id === set.id))])) {
            this.Data.sets = [];
        }
    }

    /** For a reset. */
    forgetSets(): void {
        this.store.forget();
    }

    /** Saves what somebody wears: only the restraints, or with their clothes as a complete outfit. The reason when that is not possible. */
    saveWorn(worn: readonly Item[], name: string, complete: boolean): RestraintSet | string {
        const parts = this.partsOf(worn, complete);
        return typeof parts === "string" ? parts : this.saveSet(name, parts.items, parts.clothes);
    }

    private partsOf(worn: readonly Item[], complete: boolean): { items: SetItem[]; clothes: ClothItem[] } | string {
        const items = worn.filter((item) => item.Asset.Group.Category === "Item" && !isPersonal(item.Asset))
            .map((item) => ({
                ...captureItemSpec(item, false), group: item.Asset.Group.Name,
                once: item.Craft && (item.Craft.MemberNumber === this.me ? hasOwnCurse(item.Craft) : looksCursed(item.Craft)),
            }));
        const clothes = complete ? clothesAmong(worn) : [];
        if (items.length === 0 && clothes.length === 0) {
            return complete ? "There is nothing to save." : "There are no restraints to save.";
        }
        const [cleanedItems, cleanedClothes] = [cleanItems(items), cleanClothes(clothes)];
        return (items.length > 0 && !cleanedItems) || (clothes.length > 0 && !cleanedClothes) ? "That is too much for one set."
            : { items: cleanedItems ?? [], clothes: cleanedClothes ?? [] };
    }

    saveSet(name: string, items: SetItem[], clothes: ClothItem[] = []): RestraintSet | string {
        if (this.Sets.length >= MAX_SETS) {
            return `You have ${MAX_SETS} sets already. Delete one first.`;
        }
        const set: RestraintSet = {
            id: newId(), name: name.trim().slice(0, 60) || (clothes.length > 0 ? "My outfit" : "My set"), items, ...(clothes.length > 0 ? { clothes } : {}),
        };
        if (!this.store.keep([...this.Sets, set])) {
            return "There is no room for more. Delete a set first.";
        }
        this.changed();
        return set;
    }

    /** Adds the outfits of a file or a code to the saved ones; null when it is something else. Nothing that is there already is replaced. */
    addOutfits(text: string): { added: RestraintSet[]; known: number; broken: number; noRoom: string[] } | null {
        const found = outfitsFromFile(text);
        if (!found) {
            return null;
        }
        const contents = ({ items, clothes, cursed }: Pick<RestraintSet, "items" | "clothes" | "cursed">): string => JSON.stringify([items, clothes ?? [], cursed]);
        const there = new Set(this.Sets.map(contents));
        const names = new Set(this.Sets.map((set) => set.name));
        const result = { added: [] as RestraintSet[], known: 0, broken: found.broken, noRoom: [] as string[] };
        for (const outfit of found.outfits) {
            const parts = "worn" in outfit ? this.partsOf(outfit.worn, true) : outfit;
            if (typeof parts === "string") {
                result.broken++;
                continue;
            }
            const { items, clothes = [], cursed } = parts as { items: SetItem[]; clothes?: ClothItem[]; cursed?: AssetGroupItemName };
            const set: RestraintSet = { id: newId(), name: outfit.name || "My outfit", items, ...(clothes.length > 0 ? { clothes } : {}), ...(cursed ? { cursed } : {}) };
            if (there.has(contents(set))) {
                result.known++;
                continue;
            }
            for (let n = 2; names.has(set.name); n++) {
                set.name = `${(outfit.name || "My outfit").slice(0, 54)} (${n})`;
            }
            there.add(contents(set));
            names.add(set.name);
            result.added.push(set);
        }
        // As many as there is room for
        let [fits, tooMany] = [0, Math.min(result.added.length, MAX_SETS - this.Sets.length) + 1];
        for (let count = tooMany - 1; count > fits; count = Math.floor((fits + tooMany) / 2)) {
            if (this.store.hasRoomFor([...this.Sets, ...result.added.slice(0, count)])) {
                fits = count;
            } else {
                tooMany = count;
            }
        }
        result.noRoom = result.added.splice(fits).map((set) => set.name);
        if (fits > 0) {
            this.store.keep([...this.Sets, ...result.added]);
        }
        this.changed();
        return result;
    }

    /** Changes a saved set, or deletes it. False when there is no room for that. */
    changeSet(id: string, change: Partial<Pick<RestraintSet, "name" | "items" | "clothes" | "cursed">> | null): boolean {
        const kept = this.store.keep(this.Sets.flatMap((set) => {
            if (set.id !== id) {
                return [set];
            }
            const next = change === null ? null : { ...set, ...change };
            if (next && !next.items.some((item) => item.group === next.cursed)) {
                delete next.cursed;
            }
            if (next && !next.clothes?.length) {
                delete next.clothes;
            }
            return next && (next.items.length > 0 || next.clothes) ? [next] : [];
        }));
        this.changed();
        return kept;
    }

    /** The player's own crafted items that can be worn as restraints. */
    crafts(): SetItem[] {
        return (Player.Crafting ?? []).flatMap((craft) => {
            const asset = craft && Asset.find((a) => a.Name === craft.Item && a.Group.Category === "Item" && a.Group.Family === Player.AssetFamily);
            return craft && asset ? cleanItems([{
                group: asset.Group.Name, asset: asset.Name, name: craft.Name || asset.Description, color: craft.Color ? craft.Color.split(",") : undefined,
                craft: { ...craft, MemberNumber: this.me, MemberName: this.myName }, once: hasOwnCurse(craft),
            }]) ?? [] : [];
        });
    }

    /** Everything the player owns that can be worn as a restraint. */
    inventory(): SetItem[] {
        return Asset.filter((a) => a.Group.Category === "Item" && a.Group.Family === Player.AssetFamily && a.Enable && a.Wear && !a.IsLock
            && !a.OwnerOnly && !a.LoverOnly && !a.FamilyOnly && InventoryAvailable(Player, a.Name, a.Group.Name))
            .map((a) => ({ group: a.Group.Name as AssetGroupItemName, asset: a.Name, name: a.Description, strict: false }));
    }

    // --- Messages ---

    private onMessage(sender: Character, content: BCSMessageContent): void {
        const member = sender.MemberNumber;
        if (typeof member !== "number") {
            return;
        }
        if (content.action === "ask") {
            void this.asked(sender, member, content);
        } else if (content.action === "collar") {
            this.collared(sender, member);
        } else if (content.action === "letOff") {
            const debt = this.Debts.find((d) => d.id === content.debt);
            if (debt && this.mayEnd(debt, member)) {
                this.endDebt(debt.id, `${nameOf(sender)} let you off: ${debt.text}.`);
            }
        } else if (content.action === "stopAll") {
            if (this.authority.isOwner(member)) {
                const name = nameOf(sender);
                this.leave(true, this.Table ? `${name} took you away from the table.` : undefined);
                for (const debt of [...this.Debts]) {
                    this.endDebt(debt.id, `${name} let you off: ${debt.text}.`);
                }
                this.changed();
            }
        } else if (content.action === "leave" && this.invitation?.member === member && this.invitation.id === content.id) {
            this.invitation.withdrawn.abort();
        } else if (content.action === "join" && typeof content.id === "string" && content.id !== this.Table?.id) {
            // The yes came just after the player got up: nobody should wait at an empty table
            SendBCSMessage({ message: "Bet", action: "leave", id: content.id.slice(0, 40), reason: "they changed their mind" }, member);
        } else if (this.Other?.member === member && content.id === this.Table?.id) {
            void this.inTurn(() => (this.Other?.member === member && content.id === this.Table?.id ? this.atTable(content) : undefined));
        }
    }

    private async atTable(content: BCSMessageContent): Promise<void> {
        const other = this.Other!;
        switch (content.action) {
            case "join":
                if (this.hosting && this.Phase === "asking") {
                    this.setPhase("open");
                    this.send("table", { table: this.Table });
                    this.tellRoom(`${this.myName} and ${other.name} sit down to make a bet.`);
                    this.ModuleManager.getModule<GUI>("gui")?.openBets();
                }
                break;
            case "leave":
                this.leave(false, typeof content.reason === "string" ? `No bet with ${other.name}${SafeReasonSuffix(content.reason)}` : `${other.name} left the bet.`);
                break;
            case "table":
                if (!this.hosting) {
                    this.takeTable(content.table);
                }
                break;
            case "edit":
                if (this.hosting) {
                    this.applyEdit(content.edit as TableEdit, other.member);
                }
                break;
            case "note":
                this.Note = typeof content.text === "string" ? content.text.slice(0, 200) : "";
                break;
            case "agree":
                // An answer to an older list does not count
                if (this.Phase === "open" && typeof content.commit === "string" && content.table === hex(await sha256(this.agreedText()))) {
                    this.theirs = { table: content.table, commit: content.commit };
                    this.ready();
                    if (!this.mine) {
                        this.askToStart().catch((e) => err("Asking to start the bet failed:", e));
                    }
                }
                break;
            case "notYet":
                if (this.Phase === "open" && this.mine) {
                    this.NotYet = true;
                    InfoBeep(`BCS: ${other.name} is not ready to start the bet yet.`, 6000);
                }
                break;
            case "think":
                if (this.Phase === "open") {
                    this.theirs = null;
                }
                break;
            case "secret":
                await this.reveal(content.secret);
                break;
        }
    }

    // --- Life ---

    private timer: ReturnType<typeof setInterval> | null = null;

    tick(): void {
        if (this.invitation && !FindCharacterInRoom(this.invitation.member, { Name: false, Nickname: false })) {
            this.invitation.withdrawn.abort();
        }
        if (this.Table !== null && this.Other) {
            const waited = Date.now() - this.phaseSince;
            if (!FindCharacterInRoom(this.Other.member, { Name: false, Nickname: false })) {
                this.leave(false, this.Phase === "done" ? undefined : `${this.Other.name} is gone, so the bet is off.`);
            } else if (this.Phase === "asking" && waited > ASKING_LASTS) {
                this.leave(true, `${this.Other.name} did not answer.`);
            } else if (this.Phase === "rolling" && waited > ROLLING_LASTS) {
                this.leave(true, `${this.Other.name} backed out in the middle of the toss. The bet is off.`);
            }
        }
        if (typeof Player === "undefined" || !Array.isArray(Player.Appearance) || !ServerIsConnected) {
            return;
        }
        for (const debt of [...this.Debts]) {
            if (debt.until !== null && clubTime() >= debt.until) {
                this.endDebt(debt.id, `What you lost to ${debt.winnerName} is over: ${debt.text}.`);
            }
        }
        this.remind();
        this.springCurses();
        this.holdClothes();
        this.holdRestraints();
    }

    override Load(): void {
        this.moveSets();
        for (const name of CHANGED_BY_OTHERS) {
            this.addHook(name, 0, (args, next) => {
                const data = args[0] as { Source?: number; SourceMemberNumber?: number } | undefined;
                const from = data?.Source ?? data?.SourceMemberNumber;
                if (typeof from !== "number" || from === this.me || this.Debts.length === 0) {
                    return next(args);
                }
                const held = this.heldNow();
                const outfit = this.putAway && this.outfitNow();
                const dressed = outfit && this.wearsOutfit(outfit) ? JSON.stringify(clothesAmong(Player.Appearance)) : null;
                const result = next(args);
                if (outfit && dressed !== null && this.outfitNow() === outfit && dressed !== JSON.stringify(clothesAmong(Player.Appearance))) {
                    this.redressed(outfit, from);
                }
                this.takenOff(held.filter((item) => !this.heldNow().includes(item)), from);
                return result;
            });
        }
        this.addHook("InventoryGroupIsBlockedForCharacter", 0, (args, next) => {
            const [C, group, activity] = args;
            return next(args) && !(activity !== true && this.onlyBetCovers(C, group));
        });
        this.addSyncListener("Bet", (sender, content) => this.onMessage(sender, content));
        this.timer = setInterval(() => {
            try {
                this.tick();
            } catch (e) {
                err("Bet tick failed:", e);
            }
        }, TICK_MS);
    }

    override Unload(): void {
        this.leave();
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
        super.Unload();
    }
}
