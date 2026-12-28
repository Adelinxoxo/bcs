import { deflateSync, inflateSync, strFromU8, strToU8 } from "fflate";

// Text made small enough for the player's account. Takes about half the room
// that LZString, which the game brings along, needs for the same outfits.

export function pack(text: string): string {
    return btoa(strFromU8(deflateSync(strToU8(text), { level: 9 }), true));
}

/** Throws when it is not something `pack` made. */
export function unpack(packed: string): string {
    return strFromU8(inflateSync(strToU8(atob(packed), true)));
}
