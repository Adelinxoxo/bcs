import type { SetItem } from "@/system/bets/BetTypes";

// Many restraints cover other places: nobody gets to the collar under a hood, or to anything in a box.

export interface Cover {
    group: string;
    /** Places nobody can reach while it is worn */
    blocks: readonly string[];
    /** Around the whole person: only the item itself can be reached */
    encloses: boolean;
}

export const coverOf = (item: Item): Cover => ({
    group: item.Asset.Group.Name,
    blocks: [...item.Asset.Block ?? [], ...item.Property?.Block ?? []],
    encloses: InventoryItemHasEffect(item, "Enclose", true),
});

/** The same for something that is only picked so far. */
export function coverOfPick(item: SetItem): Cover {
    const asset = AssetGet("Female3DCG", item.group, item.asset as AssetName);
    return {
        group: item.group,
        blocks: [...asset?.Block ?? [], ...item.property?.Block ?? []],
        encloses: asset?.Effect?.includes("Enclose") === true || item.property?.Effect?.includes("Enclose") === true,
    };
}

export const isCovered = (group: string, covers: readonly Cover[]): boolean =>
    covers.some((cover) => cover.group !== group && (cover.encloses || cover.blocks.includes(group)));

/** What somebody wears that nobody would get to any more, apart from what is in the places of the covering things themselves. */
export function hiddenUnder(C: Character, covers: readonly Cover[]): Item[] {
    return C.Appearance.filter((item) => item.Asset.Group.Category === "Item"
        && !covers.some((cover) => cover.group === item.Asset.Group.Name) && isCovered(item.Asset.Group.Name, covers));
}

/** "A, B and C", and never a wall of text. */
export function listed(all: readonly string[]): string {
    const names = all.length > 5 ? [...all.slice(0, 4), `${all.length - 4} more`] : all;
    return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)!}`;
}
