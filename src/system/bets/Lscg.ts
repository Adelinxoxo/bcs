/**
 * Cursed crafts of the add-on LSCG. Its side of it: a worn craft with "cursed" or "enchanted" in its name or
 * description makes the wearer's LSCG ask the maker's LSCG for the outfit, which then spreads over the wearer
 * until the craft itself falls off. BCS only puts the craft on; everything after that is between the two LSCGs.
 */
interface LscgCurses {
    enabled?: boolean;
    /** Whether this person lets cursed items work on them */
    Vulnerable?: boolean;
    CursedItems?: { Name?: string; Enabled?: boolean }[];
}

function cursesOf(character: Character): LscgCurses | null {
    const lscg = (character as { LSCG?: { CursedItemModule?: LscgCurses } }).LSCG;
    return lscg ? lscg.CursedItemModule ?? {} : null;
}

function mentions(text: string, phrase: string): boolean {
    const escaped = phrase.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return escaped !== "" && new RegExp(`(^|\\W)${escaped}(\\W|$)`, "i").test(text);
}

const textOf = (craft: { Name?: string; Description?: string }): string =>
    `${craft.Name ?? ""} | ${typeof CraftingDescription === "undefined" ? craft.Description ?? "" : CraftingDescription.Decode(craft.Description ?? "")}`;

/** Whether LSCG would treat this craft as cursed at all. */
export function looksCursed(craft: { Name?: string; Description?: string } | undefined): boolean {
    return craft !== undefined && ["cursed", "enchanted"].some((word) => mentions(textOf(craft), word));
}

/** Whether the player's own LSCG has a working curse for this craft of theirs. */
export function hasOwnCurse(craft: { Name?: string; Description?: string }): boolean {
    const curses = cursesOf(Player);
    return curses?.enabled === true && looksCursed(craft)
        && (curses.CursedItems ?? []).some((curse) => curse.Enabled === true && mentions(textOf(craft), curse.Name ?? ""));
}

/** Why a cursed craft would do nothing on this person, or null. */
export function curseSleeps(character: Character, name: string): string | null {
    const curses = cursesOf(character);
    if (!curses) {
        return `${name} does not have LSCG, so the curse will not work on them.`;
    }
    return curses.enabled === true && curses.Vulnerable === true ? null : `${name} has cursed items switched off in LSCG, so the curse will not work on them.`;
}
