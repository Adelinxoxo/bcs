import { err, warn } from "@/system/Console";
import { pack, unpack } from "@/utils/Pack";

/** The game's server hangs up on whoever sends more than 180,000 at once. */
const MAX_SIZE = 170_000;

interface Saved<T> {
    /** When it was saved. Always goes up, to tell which copy is the newer one, also on another computer */
    count: number;
    /** Called that because outfits were the first */
    sets: T[];
}

/**
 * A list with a place of its own next to the save of BCS, in the player's account
 * of the game: for what gets big, because the save goes to the server again and again.
 * A copy stays on this computer, for when the connection breaks while saving.
 */
export class AccountStore<T> {
    private saved: Saved<T> | null = null;
    /** Whose they are: somebody can log in with another account without loading the game again */
    private member: number | undefined;

    constructor(private readonly key: string) {}

    private get account(): Record<string, unknown> {
        return Player.ExtensionSettings as unknown as Record<string, unknown>;
    }

    private get copyName(): string {
        return `${this.key}_${Player.MemberNumber}`;
    }

    private open(): Saved<T> {
        if (!this.saved || this.member !== Player.MemberNumber) {
            this.member = Player.MemberNumber;
            const [online, copy] = [this.read(this.account[this.key]), this.read(localStorage.getItem(this.copyName))];
            this.saved = online ?? { count: 0, sets: [] };
            if (copy && copy.count > this.saved.count) {
                // The last change never got there
                this.saved = copy;
                this.send(localStorage.getItem(this.copyName)!);
            }
        }
        return this.saved;
    }

    private read(text: unknown): Saved<T> | null {
        if (typeof text !== "string") {
            return null;
        }
        try {
            const saved = JSON.parse(unpack(text)) as Partial<Saved<T>> | null;
            return typeof saved?.count === "number" && Array.isArray(saved.sets) ? saved as Saved<T> : null;
        } catch (e) {
            warn(`${this.key} cannot be read:`, e);
            return null;
        }
    }

    get items(): T[] {
        return this.open().sets;
    }

    private write(sets: T[]): { saved: Saved<T>; text: string } {
        const saved: Saved<T> = { count: Math.max(Date.now(), this.open().count + 1), sets };
        return { saved, text: pack(JSON.stringify(saved)) };
    }

    private send(text: string): void {
        this.account[this.key] = text;
        try {
            ServerPlayerExtensionSettingsSync(this.key as keyof ExtensionSettings, true);
        } catch (e) {
            err(`Saving ${this.key} failed:`, e);
        }
    }

    hasRoomFor(items: T[]): boolean {
        return this.write(items).text.length <= MAX_SIZE;
    }

    /** Saves these instead; false when that is more than there is room for. */
    keep(items: T[]): boolean {
        const { saved, text } = this.write(items);
        if (text.length > MAX_SIZE) {
            return false;
        }
        this.saved = saved;
        try {
            localStorage.setItem(this.copyName, text);
        } catch (e) {
            // Full: the one in the account is what counts
            warn(`No room for a copy of ${this.key} on this computer:`, e);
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
        if (this.account[this.key] != null) {
            this.send(text);
        }
    }
}
