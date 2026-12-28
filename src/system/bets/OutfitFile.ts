import { cleanClothes, cleanItems } from "@/system/bets/BetTypes";
import type { RestraintSet, SetItem } from "@/system/bets/BetTypes";
import { outfitFromCode, pieceToBundle } from "@/system/bets/Outfit";
import type { ClothItem } from "@/system/bets/Outfit";

// All saved outfits in one file on the player's own computer, and back.

/** Far more than all outfits together ever are. */
export const MAX_FILE_SIZE = 5_000_000;

/** An outfit as it comes out of a file: what somebody wears, or a set the way BCS keeps it. */
export type FromFile = { name: string } & ({ worn: Item[] } | { items: SetItem[]; clothes?: ClothItem[]; cursed?: AssetGroupItemName });

export function outfitsToFile(sets: readonly RestraintSet[]): string {
    return JSON.stringify({ bcs: "outfits", version: 1, outfits: sets.map(({ name, items, clothes, cursed }) => ({ name, items, clothes, cursed })) }, null, 1);
}

/** One outfit the way BCX, WCE and BCOM write it, to use it there. */
export function outfitToCode({ items, clothes = [] }: RestraintSet): string {
    return LZString.compressToBase64(JSON.stringify([...clothes, ...items].flatMap((piece) => pieceToBundle(piece) ?? [])));
}

const record = (value: unknown): Record<string, unknown> | null =>
    (typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null);
const nameIn = (entry: Record<string, unknown>): string => (typeof entry.name === "string" ? entry.name.trim().slice(0, 60) : "");

/** What is in a file: one of ours, a backup of BCOM, or a single outfit code. `broken` counts what cannot be read; null when it is something else entirely. */
export function outfitsFromFile(text: string): { outfits: FromFile[]; broken: number } | null {
    const single = outfitFromCode(text);
    if (single) {
        return { outfits: [{ name: "", worn: single }], broken: 0 };
    }
    let content: Record<string, unknown> | null;
    try {
        content = text.length <= MAX_FILE_SIZE ? record(JSON.parse(text)) : null;
    } catch {
        return null;
    }
    // BCOM keeps every outfit as a code, one level further down
    const others = record(content?.data)?.outfits;
    const list = content?.bcs === "outfits" ? content.outfits : others;
    if (!Array.isArray(list)) {
        return null;
    }
    let broken = 0;
    const outfits = list.slice(0, 1000).flatMap((raw: unknown): FromFile[] => {
        const entry = record(raw);
        if (list === others) {
            const worn = typeof entry?.data === "string" ? outfitFromCode(entry.data) : null;
            if (entry && worn) {
                return [{ name: nameIn(entry), worn }];
            }
            broken++;
            return [];
        }
        const items = cleanItems(entry?.items) ?? [];
        const clothes = cleanClothes(entry?.clothes);
        if (!entry || (items.length === 0 && !clothes)) {
            broken++;
            return [];
        }
        const cursed = items.find((item) => item.group === entry.cursed)?.group;
        return [{ name: nameIn(entry), items, ...(clothes ? { clothes } : {}), ...(cursed ? { cursed } : {}) }];
    });
    return { outfits, broken };
}
