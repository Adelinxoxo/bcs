import { getAllCharactersInRoom } from "@/utils/BCSCharacter";
import type { BCSCharacter } from "@/utils/BCSCharacter";

export interface UserCandidate {
    memberNumber: number;
    name: string;
    /** Where this candidate comes from (relationship, room, friend list) */
    note: string;
}

/**
 * Everybody in the room the player can make out, themselves included. The same as with a click in the
 * game: whoever is blind must not learn from a list who is there.
 */
export function peopleInSight(): BCSCharacter[] {
    const room = getAllCharactersInRoom();
    const blind = Player.GetBlindLevel();
    const me = room.findIndex((c) => c.isPlayer());
    if (blind >= 3 && Player.GameplaySettings?.BlindDisableExamine) {
        return room.filter((c) => c.isPlayer());
    }
    return blind > 0 && Player.ImmersionSettings?.BlindAdjacent ? room.filter((_, i) => Math.abs(i - me) <= 1) : room;
}

/**
 * People the player can browse: their BC relationships, the current room
 * (respecting blindness settings) and their friend list.
 */
export function collectMemberCandidates(excluded: number[] = []): UserCandidate[] {
    const result = new Map<number, UserCandidate>();
    const add = (memberNumber: number, name: string, note: string): void => {
        if (memberNumber === Player.MemberNumber || excluded.includes(memberNumber) || result.has(memberNumber)) {
            return;
        }
        result.set(memberNumber, { memberNumber, name, note });
    };

    // The player's own BC relationships first
    if (Player.Ownership && typeof Player.Ownership.MemberNumber === "number") {
        add(Player.Ownership.MemberNumber, Player.Ownership.Name, "Your BC Owner");
    }
    for (const lover of Player.Lovership ?? []) {
        if (typeof lover.MemberNumber === "number") {
            add(lover.MemberNumber, lover.Name, "Your Lover");
        }
    }

    peopleInSight().forEach((character) => add(character.MemberNumber, character.Name, "In this room"));

    // Friends
    for (const [memberNumber, name] of Player.FriendNames?.entries() ?? []) {
        add(memberNumber, name, "Friend");
    }

    return [...result.values()];
}
