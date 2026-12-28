import { DAY, HOUR, MINUTE } from "@/utils/Duration";
import { RULE_DEFINITIONS } from "@/rules/index";
import { listed } from "@/system/bets/Cover";
import { isClothing } from "@/system/bets/Outfit";
import type { ClothItem } from "@/system/bets/Outfit";
import { stripLockState } from "@/system/curses/CurseTypes";
import type { CurseItemSpec } from "@/system/curses/CurseTypes";
import type { PresetRules } from "@/system/rules/RulePresets";
import { jsonClone } from "@/utils/BCUtils";

/**
 * What two people can bet, and how the toss is decided. Pure data and logic:
 * everything that arrives from the other side goes through here first.
 */

export type Game = "coin" | "dice";
export const GAMES: readonly { id: Game; label: string }[] = [
    { id: "coin", label: "Flip a coin" },
    { id: "dice", label: "Roll dice" },
];

/** One piece of a set of restraints. */
export interface SetItem extends CurseItemSpec {
    group: AssetGroupItemName;
    /** A cursed craft of LSCG: put on one time, and then it is LSCG's business */
    once?: boolean;
}

/** Restraints saved to bet with, or a complete outfit. */
export interface RestraintSet {
    id: string;
    name: string;
    items: SetItem[];
    /** With these it is an outfit: they replace everything the loser has on */
    clothes?: ClothItem[];
    /** The cursed piece: it goes on alone, and then brings all the others along */
    cursed?: AssetGroupItemName;
}

interface StakeBase {
    id: string;
    /** Who has to pay it when they lose */
    who: number;
    /** Who put it on the table */
    by: number;
}

export type Stake = StakeBase & (
    /** Rules that go on; `rules` says which, with settings */
    | { kind: "rules"; name: string; rules: PresetRules; minutes: number }
    /** Restraints that go on and come back when taken off */
    | { kind: "set"; name: string; items: SetItem[]; clothes?: ClothItem[]; cursed?: AssetGroupItemName; hidden: boolean; minutes: number }
    /**
     * Playing for the time that is left on them. Lost: `minutes` more on everything
     * with a timer, 0 = twice what is left. Won: `off` less, 0 = half of it.
     * `start` first gives an end to what has none, 0 = leaves that alone.
     */
    | { kind: "time"; minutes: number; off: number; start: number }
    /** What they still owe the other one: twice as long when lost, gone when won */
    | { kind: "double" }
    /** They become the other one's submissive */
    | { kind: "freedom" }
);

export type StakeKind = Stake["kind"];

/** How long something lost stays on; 0 = until the winner lets go. */
export const LENGTHS: readonly { minutes: number; label: string }[] = [
    { minutes: 10, label: "10 minutes" },
    { minutes: 30, label: "30 minutes" },
    { minutes: 60, label: "1 hour" },
    { minutes: 120, label: "2 hours" },
    { minutes: 360, label: "6 hours" },
    { minutes: 720, label: "12 hours" },
    { minutes: 1440, label: "1 day" },
    { minutes: 2880, label: "2 days" },
    { minutes: 4320, label: "3 days" },
    { minutes: 10080, label: "7 days" },
    { minutes: 0, label: "until the winner lets go" },
];
export const LONGEST = 30 * DAY;
export const MAX_STAKES = 12;
const MAX_ITEMS = 60;
const MAX_CLOTHES = 100;
/** One set travels in one hidden chat message, together with everything else on the table. */
const MAX_SET_SIZE = 40_000;
/** The game's server hangs up on whoever sends more than 180,000 bytes at once. */
const MAX_TABLE_SIZE = 120_000;
export const tooMuch = (table: unknown): boolean => new TextEncoder().encode(JSON.stringify(table)).length > MAX_TABLE_SIZE;

/** "90 minutes", "2 hours": exact, unlike the rounded duration(). */
export function lengthText(minutes: number): string {
    for (const [unit, size] of [["day", DAY / MINUTE], ["hour", HOUR / MINUTE]] as const) {
        if (minutes >= size && minutes % size === 0) {
            return `${minutes / size} ${unit}${minutes === size ? "" : "s"}`;
        }
    }
    return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

/** Time left with its two biggest parts: "1 day and 12 hours". */
export function timeText(ms: number): string {
    let minutes = Math.max(1, Math.round(ms / MINUTE));
    // Next to days nobody counts minutes
    if (minutes >= DAY / MINUTE) {
        minutes = Math.round(minutes / 60) * 60;
    }
    const parts: string[] = [];
    for (const [unit, size] of [["day", DAY / MINUTE], ["hour", HOUR / MINUTE], ["minute", 1]] as const) {
        const count = Math.floor(minutes / size);
        minutes -= count * size;
        if (count > 0) {
            parts.push(`${count} ${unit}${count === 1 ? "" : "s"}`);
        }
    }
    return parts.slice(0, 2).join(" and ");
}

export const howLong = (minutes: number): string => (minutes === 0 ? "until the winner lets go" : `for ${lengthText(minutes)}`);

/** What winning takes off the time of whoever plays for it. */
export function timeWon(stake: Stake & { kind: "time" }): string {
    return stake.off === 0 ? "half the time off everything with a timer" : `${lengthText(stake.off)} off everything with a timer`;
}

export const piecesText = (count: number): string => `${count} piece${count === 1 ? "" : "s"} of clothing`;
/** What is in an outfit: "8 pieces of clothing and 2 restraints: Rope and Gag". */
function outfitText(stake: Stake & { kind: "set" }): string {
    const { items, clothes = [] } = stake;
    const restraints = `${items.length} restraint${items.length === 1 ? "" : "s"}: ${listed(items.map((item) => item.name))}`;
    return items.length === 0 ? piecesText(clothes.length) : `${piecesText(clothes.length)} and ${restraints}`;
}

/** What a stake is called that was put together at the table; sets and presets have a name of their own. */
export const pickedName = (names: readonly string[]): string => (names.length === 1 ? names[0]!.slice(0, 60) : `${names[0]!.slice(0, 40)} and more`);
const pickedByHand = (name: string, names: readonly string[]): boolean => names.length > 0 && name === pickedName(names);
const quoted = (names: readonly string[]): string => listed(names.map((name) => `"${name}"`));

const rulesOf = (stake: Stake & { kind: "rules" }): string[] =>
    Object.keys(stake.rules).map((id) => RULE_DEFINITIONS.find((d) => d.id === id)?.name ?? id);

/** The rules that `stakeText` only counts: the name of a preset says little about what is in it. */
export function countedRules(stake: Stake): string[] {
    const names = stake.kind === "rules" ? rulesOf(stake) : [];
    return names.length < 2 || pickedByHand((stake as { name: string }).name, names) ? [] : names;
}

/** A stake in words. `open` also says what is in a hidden one; `own` speaks to the one who pays it, `lost` is after the toss. */
export function stakeText(stake: Stake, open: boolean, own = false, lost = false): string {
    switch (stake.kind) {
        case "rules": {
            const names = rulesOf(stake);
            return `${names.length === 1 ? `the rule "${names[0]}"` : pickedByHand(stake.name, names) ? `the rules ${quoted(names)}`
                : `"${stake.name}" (${names.length} rules)`}, ${howLong(stake.minutes)}`;
        }
        case "set": {
            // An LSCG curse has no time: it is paid the moment it is on
            const once = !stake.clothes && stake.items.every((item) => item.once);
            if (stake.hidden && !open) {
                return once ? "a mystery item" : `a mystery ${stake.clothes ? "outfit" : "item"}, ${howLong(stake.minutes)}`;
            }
            if (once) {
                return `${stake.items.map((item) => `"${item.name}"`).join(" and ")}, with an LSCG curse on it`;
            }
            const names = stake.items.map((item) => item.name);
            const cursed = stake.items.find((item) => item.group === stake.cursed);
            if (stake.clothes) {
                return `${cursed ? `the cursed "${cursed.name}", which brings the whole outfit "${stake.name}" along` : `the outfit "${stake.name}"`} (${outfitText(stake)}), ${howLong(stake.minutes)}`;
            }
            const others = stake.items.length - 1;
            const what = !cursed ? (pickedByHand(stake.name, names) ? quoted(names) : `the set "${stake.name}" (${listed(names)})`)
                : `the cursed "${cursed.name}"${others > 0 ? `, which brings ${others} more item${others === 1 ? "" : "s"} along` : ""}`;
            return `${what}, ${howLong(stake.minutes)}`;
        }
        case "time":
            return (stake.start === 0 ? "" : `an end for what has none, in ${lengthText(stake.start)}, and then `)
                + (stake.minutes === 0 ? "twice the time" : `${lengthText(stake.minutes)} more`) + " on everything with a timer"
                + (lost ? "" : `. Winning ${stake.off === 0 ? "cuts the time in half" : `takes ${lengthText(stake.off)} off`}`);
        case "double":
            return lost ? `twice the time for what ${own ? "you" : "they"} still owed`
                : `double or nothing: what ${own ? "you" : "they"} still owe lasts twice as long. Winning ends it`;
        case "freedom":
            return own ? "your freedom: you become the winner's submissive" : "their freedom: they become the winner's submissive";
    }
}

const isText = (value: unknown, max: number): value is string => typeof value === "string" && value.length > 0 && value.length <= max;

function cleanMinutes(raw: unknown, open: boolean): number | null {
    return Number.isInteger(raw) && (raw as number) >= (open ? 0 : 1) && (raw as number) * MINUTE <= LONGEST ? raw as number : null;
}

/** Only an owner, a lover or the family puts these on, and nobody else could take them off again. */
export const isPersonal = (asset: Asset): boolean => asset.OwnerOnly || asset.LoverOnly || asset.FamilyOnly;

/** Restraints that exist in this game, without locks; null when nothing usable is left. */
export const cleanItems = (raw: unknown): SetItem[] | null =>
    cleanPieces<SetItem>(raw, MAX_ITEMS, (asset) => asset.Group.Category === "Item" && !isPersonal(asset));

/** The same for clothes. */
export const cleanClothes = (raw: unknown): ClothItem[] | null => cleanPieces<ClothItem>(raw, MAX_CLOTHES, (asset) => isClothing(asset.Group));

function cleanPieces<T extends SetItem | ClothItem>(raw: unknown, max: number, fits: (asset: Asset) => boolean): T[] | null {
    if (!Array.isArray(raw) || raw.length > max || JSON.stringify(raw).length > MAX_SET_SIZE) {
        return null;
    }
    const items: T[] = [];
    for (const entry of raw as (Partial<SetItem> | null)[]) {
        const asset = entry && isText(entry.group, 40) && isText(entry.asset, 100)
            ? AssetGet("Female3DCG", entry.group, entry.asset as AssetName) : null;
        // A padlock worn as an item is never valid: the game would correct it again and again, forever
        if (!asset || asset.IsLock || !fits(asset) || items.some((item) => item.group === entry!.group)) {
            continue;
        }
        const { color, difficulty, property, craft } = entry!;
        items.push(jsonClone({
            group: entry!.group!,
            asset: asset.Name,
            name: isText(entry!.name, 100) ? entry!.name : asset.Description,
            strict: false,
            color: typeof color === "string" || Array.isArray(color) ? color : undefined,
            difficulty: typeof difficulty === "number" ? difficulty : undefined,
            property: stripLockState(property),
            craft: typeof craft === "object" && craft !== null ? craft : undefined,
            once: entry!.once === true && typeof craft === "object" && craft !== null ? true : undefined,
        }) as unknown as T);
    }
    return items.length > 0 ? items : null;
}

function cleanRules(raw: unknown): PresetRules | null {
    const rules: PresetRules = {};
    for (const [id, settings] of Object.entries((typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>)) {
        const definition = RULE_DEFINITIONS.find((d) => d.id === id);
        if (definition && typeof settings === "object" && settings !== null) {
            rules[id] = Object.fromEntries(Object.entries(settings).filter(([name]) => definition.settings?.some((s) => s.name === name)));
        }
    }
    return Object.keys(rules).length > 0 ? rules : null;
}

/** A stake from anywhere, rebuilt from its known parts; null when it makes no sense. */
export function cleanStake(raw: unknown, players: readonly number[]): Stake | null {
    const value = raw as Record<string, unknown> | null;
    if (typeof value !== "object" || value === null || !isText(value.id, 40)
        || !players.includes(value.who as number) || !players.includes(value.by as number)) {
        return null;
    }
    const base = { id: value.id, who: value.who as number, by: value.by as number };
    const minutes = cleanMinutes(value.minutes, true);
    switch (value.kind) {
        case "rules": {
            const rules = cleanRules(value.rules);
            return rules && minutes !== null && isText(value.name, 60) ? { ...base, kind: "rules", name: value.name, rules, minutes } : null;
        }
        case "set": {
            const items = cleanItems(value.items) ?? [];
            const clothes = cleanClothes(value.clothes);
            if ((items.length === 0 && !clothes) || minutes === null || !isText(value.name, 60)) {
                return null;
            }
            const cursed = items.find((item) => item.group === value.cursed)?.group;
            return { ...base, kind: "set", name: value.name, items, ...(clothes ? { clothes } : {}), ...(cursed ? { cursed } : {}), hidden: value.hidden === true, minutes };
        }
        case "time": {
            const off = cleanMinutes(value.off, true);
            const start = cleanMinutes(value.start, true);
            return minutes === null || off === null || start === null ? null : { ...base, kind: "time", minutes, off, start };
        }
        case "double":
        case "freedom":
            return { ...base, kind: value.kind };
        default:
            return null;
    }
}

export interface Outcome {
    /** Index of the winner: 0 = whoever started the bet */
    winner: 0 | 1;
    /** Coin: which side came up. The one who started has heads */
    heads?: boolean;
    /** Dice: both rolls, two dice each */
    rolls?: [[number, number], [number, number]];
}

/** Turns the shared random bytes into a result, the same on both sides. */
export function toss(game: Game, bytes: Uint8Array): Outcome {
    if (game === "dice") {
        const dice = [...bytes].map((b) => 1 + (b % 6));
        // The same for both: they roll again
        for (let i = 0; i + 3 < dice.length; i += 4) {
            const [a, b, c, d] = dice.slice(i, i + 4) as [number, number, number, number];
            if (a + b !== c + d) {
                return { winner: a + b > c + d ? 0 : 1, rolls: [[a, b], [c, d]] };
            }
        }
    }
    const heads = (bytes[0]! & 1) === 0;
    return { winner: heads ? 0 : 1, heads };
}
