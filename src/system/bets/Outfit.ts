import { captureItemSpec } from "@/system/curses/CurseTypes";
import type { CurseItemSpec } from "@/system/curses/CurseTypes";

// The clothes of an outfit. Everybody keeps their own body, face, skin and hair.

/** One piece of clothing. */
export interface ClothItem extends CurseItemSpec {
    group: AssetGroupName;
}

/** What somebody wore before a lost outfit went on, and which places on their body that is about. */
export interface PutAway {
    places: AssetGroupName[];
    clothes: ClothItem[];
}

/** Makeup is part of the face, whatever the game counts it as. */
const FACE: readonly string[] = ["EyeShadow"];

/** Places for clothes and jewellery, those of clothing add-ons too. */
export const isClothing = (group: AssetGroup): boolean =>
    group.Category === "Appearance" && group.Clothing === true && group.AllowNone !== false && !FACE.includes(group.Name);

/** Ears, tails and wings count as part of the body for those who say so in the game's settings. */
const keepsCosplay = (C: Character): boolean => C.OnlineSharedSettings?.BlockBodyCosplay === true;

/** All places where a lost outfit may change something on this person. */
export const clothingPlaces = (C: Character): AssetGroupName[] =>
    AssetGroup.filter((group) => group.Family === C.AssetFamily && isClothing(group) && !(group.BodyCosplay && keepsCosplay(C)))
        .map((group) => group.Name);

export const clothesAmong = (worn: readonly Item[]): ClothItem[] =>
    worn.filter((item) => isClothing(item.Asset.Group)).map((item) => ({ ...captureItemSpec(item, false), group: item.Asset.Group.Name }));

/** Pieces that stay off this person because they keep their own ears, tail and wings. */
export function keptOff(C: Character, clothes: readonly ClothItem[]): ClothItem[] {
    const places = clothingPlaces(C);
    return keepsCosplay(C) ? clothes.filter((piece) => !places.includes(piece.group)) : [];
}

/** A saved piece the way the game writes items down; null when this game does not have it. */
export function pieceToBundle(piece: CurseItemSpec & { group: AssetGroupName }): ItemBundle | null {
    const asset = AssetGet("Female3DCG", piece.group, piece.asset as AssetName);
    return asset && ServerBundledItemFromAppearanceItem({
        Asset: asset, Color: piece.color ?? "Default", Difficulty: piece.difficulty ?? 0, Property: piece.property ?? {}, Craft: piece.craft,
    } as Item);
}

export function pieceToItem(piece: CurseItemSpec & { group: AssetGroupName }, wearer: Character): Item | null {
    const bundle = pieceToBundle(piece);
    return bundle && ServerBundledItemToAppearanceItem("Female3DCG", bundle, { C: wearer });
}

const MAX_CODE = 100_000;
const MAX_DECODED = 1_000_000;

/** Reads an outfit code as BCX, WCE and BCOM write it; null when it is none. */
export function outfitFromCode(text: string): Item[] | null {
    const code = text.replace(/`/g, "").trim();
    if (code === "" || code.length > MAX_CODE) {
        return null;
    }
    try {
        // Chat programs break long lines
        const json = code.startsWith("[") ? code : LZString.decompressFromBase64(code.replace(/\s+/g, ""));
        const list: unknown = json && json.length <= MAX_DECODED ? JSON.parse(json) : null;
        if (!Array.isArray(list)) {
            return null;
        }
        const items = list.slice(0, 300).flatMap((raw: unknown) => {
            const entry = raw as { Craft?: { Name?: unknown; Description?: unknown } } | null;
            const craft = entry?.Craft;
            const readable = typeof craft === "object" && craft !== null && typeof craft.Name === "string"
                && (craft.Description === undefined || typeof craft.Description === "string");
            return ServerBundledItemToAppearanceItem("Female3DCG", { ...entry, Craft: readable ? craft : undefined } as ItemBundle) ?? [];
        });
        return items.length > 0 ? items : null;
    } catch {
        return null;
    }
}
