import { sanitizeConditions } from "@/system/conditions/Conditions";
import type { ConditionData } from "@/system/conditions/Conditions";
import type { Originator } from "@/system/module/ModuleTypes";

/**
 * What another player's BCS tells about itself, before anything here looks at
 * it. A broken or nasty one in the room must not leave the pages of everybody
 * else empty, and a newer one may send things this version does not know.
 */

type Shared = Record<string, unknown>;

const isObject = (value: unknown): value is Shared => typeof value === "object" && value !== null && !Array.isArray(value);
const list = <T>(value: unknown, read: (raw: unknown) => T | null): T[] => (Array.isArray(value) ? value.flatMap((raw) => read(raw) ?? []) : []);
const map = <T>(value: unknown, read: (raw: Shared, key: string) => T | null): Record<string, T> =>
    Object.fromEntries(Object.entries(isObject(value) ? value : {}).flatMap(([key, raw]) => {
        const clean = isObject(raw) ? read(raw, key) : null;
        return clean === null ? [] : [[key, clean] as const];
    }));

const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
const number = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
/** A switch that is on unless they say otherwise. */
const unlessOff = (value: unknown): boolean => value !== false;

const conditions = (raw: unknown): { conditions?: ConditionData } => {
    const clean = sanitizeConditions(raw ?? null);
    return clean === null || Object.keys(clean).length === 0 ? {} : { conditions: clean };
};
const addedBy = (raw: unknown): { addedBy?: Originator } =>
    (isObject(raw) && number(raw["member"]) !== null ? { addedBy: { member: raw["member"] as number, name: text(raw["name"]) ?? "?" } } : {});

const rule = ({ conditions: when, addedBy: by, ...raw }: Shared): Shared => ({
    ...raw, active: raw["active"] === true, enforce: unlessOff(raw["enforce"]), log: unlessOff(raw["log"]), announce: unlessOff(raw["announce"]),
    settings: isObject(raw["settings"]) ? raw["settings"] : {}, ...conditions(when), ...addedBy(by),
});

const slot = ({ conditions: when, addedBy: by, lock, ...raw }: Shared, group: string): Shared => ({
    ...raw, group, active: raw["active"] === true, allowEmpty: raw["allowEmpty"] === true,
    items: list(raw["items"], (item) => (isObject(item) && typeof item["asset"] === "string"
        ? { ...item, name: text(item["name"]) ?? item["asset"], strict: item["strict"] === true } : null)),
    ...(typeof lock === "string" ? { lock } : {}), ...conditions(when), ...addedBy(by),
});

const debt = (raw: unknown): Shared | null => (isObject(raw) && typeof raw["id"] === "string" && number(raw["winner"]) !== null ? {
    id: raw["id"], winner: raw["winner"], winnerName: text(raw["winnerName"]) ?? "?", text: text(raw["text"]) ?? "?",
    since: number(raw["since"]) ?? 0, until: number(raw["until"]),
    ...(typeof raw["left"] === "string" ? { left: raw["left"] } : {}), ...(Array.isArray(raw["pieces"]) ? { pieces: list(raw["pieces"], text) } : {}),
} : null);

const CATEGORIES: Record<string, (value: Shared) => Shared> = {
    rules: (value) => ({ ...value, rules: map(value["rules"], rule) }),
    curses: (value) => ({ ...value, slots: map(value["slots"], slot) }),
    bets: (value) => ({
        dominant: value["dominant"] === true, ask: value["ask"] === true, debts: list(value["debts"], debt),
        ...(typeof value["table"] === "string" ? { table: value["table"].slice(0, 60) } : {}),
    }),
    roles: (value) => ({
        ...value, owners: list(value["owners"], number), mistresses: list(value["mistresses"], number),
        customRoles: map(value["customRoles"], (raw) => ({ name: text(raw["name"]) ?? "?", members: list(raw["members"], number), grants: list(raw["grants"], text) })),
    }),
};

/** One category of somebody's shared data, in the shape everything here relies on. */
export function cleanShared(category: string, value: unknown): Shared {
    const own = isObject(value) ? value : {};
    return Object.hasOwn(CATEGORIES, category) ? CATEGORIES[category]!(own) : own;
}

/** All of it. */
export function cleanAllShared(value: unknown): Record<string, Shared> {
    return Object.fromEntries(Object.entries(isObject(value) ? value : {}).map(([category, data]) => [category, cleanShared(category, data)]));
}
