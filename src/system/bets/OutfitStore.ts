import { err, warn } from "@/system/Console";
import type { RestraintSet } from "@/system/bets/BetTypes";
import { pack, unpack } from "@/utils/Pack";

/** Next to the save of BCS, in the player's account of the game. */
const KEY = "BCSOutfits";
/** The game's server hangs up on whoever sends more than 180,000 at once. */
const MAX_SIZE = 170_000;

interface Saved {
    /** When it was saved. Always goes up, to tell which copy is the newer one, also on another computer */
    count: number;
    sets: RestraintSet[];
}

/**
 * The saved outfits and restraints. They have a place of their own: many of
 * them are big, and the save of BCS goes to the server again and again.
 * A copy stays on this computer, for when the connection breaks while saving.
 */
export class OutfitStore {
    private saved: Saved | null = null;
    /** Whose they are: somebody can log in with another account without loading the game again */
    private member: number | undefined;

    private get account(): Record<string, unknown> {
        return Player.ExtensionSettings as unknown as Record<string, unknown>;
    }

    private get copyName(): string {
        return `${KEY}_${Player.MemberNumber}`;
    }

    private open(): Saved {
        if (!this.saved || this.member !== Player.MemberNumber) {
            this.member = Player.MemberNumber;
            const [online, copy] = [this.read(this.account[KEY]), this.read(localStorage.getItem(this.copyName))];
            this.saved = online ?? { count: 0, sets: [] };
            if (copy && copy.count > this.saved.count) {
                // The last change never got there
                this.saved = copy;
                this.send(localStorage.getItem(this.copyName)!);
            }
        }
        return this.saved;
    }

    private read(text: unknown): Saved | null {
        if (typeof text !== "string") {
            return null;
        }
        try {
            const saved = JSON.parse(unpack(text)) as Partial<Saved> | null;
            return typeof saved?.count === "number" && Array.isArray(saved.sets) ? saved as Saved : null;
        } catch (e) {
            warn("The saved outfits cannot be read:", e);
            return null;
        }
    }

    get sets(): RestraintSet[] {
        return this.open().sets;
    }

    private write(sets: RestraintSet[]): { saved: Saved; text: string } {
        const saved: Saved = { count: Math.max(Date.now(), this.open().count + 1), sets };
        return { saved, text: pack(JSON.stringify(saved)) };
    }

    private send(text: string): void {
        this.account[KEY] = text;
        try {
            ServerPlayerExtensionSettingsSync(KEY as keyof ExtensionSettings, true);
        } catch (e) {
            err("Saving the outfits failed:", e);
        }
    }

    hasRoomFor(sets: RestraintSet[]): boolean {
        return this.write(sets).text.length <= MAX_SIZE;
    }

    /** Saves these instead; false when that is more than there is room for. */
    keep(sets: RestraintSet[]): boolean {
        const { saved, text } = this.write(sets);
        if (text.length > MAX_SIZE) {
            return false;
        }
        this.saved = saved;
        try {
            localStorage.setItem(this.copyName, text);
        } catch (e) {
            // Full: the one in the account is what counts
            warn("No room for a copy of the outfits on this computer:", e);
        }
        this.send(text);
        return true;
    }

    /**
     * For a reset: everything is deleted. An empty list stays in the account, so that an old
     * copy on another computer does not bring them back.
     */
    forget(): void {
        const { saved, text } = this.write([]);
        this.saved = saved;
        localStorage.removeItem(this.copyName);
        if (this.account[KEY] != null) {
            this.send(text);
        }
    }
}
