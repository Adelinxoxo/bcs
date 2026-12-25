import { ModuleInstance } from "@/system/module/ModuleInstance";
import { ModuleConfig } from "@/system/module/ModuleTypes";
import { BCS_AUTHOR, BCS_VERSION } from "@/system/Constants";
import { BCSNotifyPlayer, SendAction, SendBCSMessage } from "@/utils/Messaging";
import { MINUTE, duration } from "@/utils/Duration";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import type Authority from "@/modules/Authority";
import type Curses from "@/modules/Curses";
import type DataSync from "@/modules/DataSync";
import type Logging from "@/modules/Logging";
import type Strict from "@/modules/Strict";

/** Someone in the room this long without a sign of their BCS runs without it. */
export const SILENT_AFTER = 5 * MINUTE;
const ASK_AGAIN_AFTER = 2 * MINUTE;
const TICK_MS = 30_000;
/** A longer gap between two looks means this computer slept: start counting anew. */
const SLEPT = 3 * TICK_MS;
/** Long enough for a curse, or another add-on, to put the item back on. */
const LOOK_AGAIN_MS = 1500;
const MAX_WAITING = 5;

/** Someone the player owns or has the keys of. */
interface Charge {
    name: string;
    born: unknown;
    /** They were here without BCS: from when to when */
    missing?: { from: number; to: number };
}

/** While the game runs one of these, a locked item may come off. */
const ALLOWED = [
    "ChatRoomSync", "ChatRoomSyncCharacter", "ChatRoomSyncSingle", "ChatRoomSyncItem",
    "StruggleProgressCheckEnd", "ChatRoomSafewordRevert", "ChatRoomSafewordRelease",
] as const;

/**
 * Notices ways around BCS and says so, in facts: a crash, a lost connection
 * or a slow start must never look like cheating. It only watches people who
 * are under someone's control.
 */
export default class Watch extends ModuleInstance {

    protected readonly SystemConfig: ModuleConfig = {
        Name: "Watch",
        Version: BCS_VERSION,
        Author: BCS_AUTHOR,
        Description: "Notices ways around BCS",
        Active: true,
        HoverText: "",
        PublicData: false,
        Reference: "watch",
    };

    override get Defaults(): Record<string, unknown> {
        return { charges: {}, waiting: [] };
    }

    // --- The player's own BCS ---

    /** Tells the room, now or in the next one, and writes it down. */
    caught(text: string): void {
        this.ModuleManager.getModule<Logging>("logging")?.log("other", `Noticed: ${text}`);
        const waiting = this.Data.waiting as string[];
        if (waiting.length < MAX_WAITING && !waiting.includes(text)) {
            waiting.push(text);
        }
        this.announce();
    }

    private announce(): void {
        const waiting = this.Data.waiting as string[];
        if (waiting.length > 0 && ServerPlayerIsInChatRoom() && ServerIsConnected) {
            this.Data.waiting = [];
            for (const text of [...waiting]) {
                SendAction(text);
            }
        }
    }

    private get held(): boolean {
        return this.ModuleManager.getModule<Strict>("strict")?.underControl() === true;
    }

    private get me(): string {
        return Player.Nickname || Player.Name;
    }

    private allowed = 0;

    private watchLocks(): void {
        for (const name of ALLOWED) {
            this.addHook(name, 100, ((args: never, next: (args: never) => unknown) => {
                this.allowed++;
                try {
                    return next(args);
                } finally {
                    this.allowed--;
                }
            }) as never);
        }
        this.addHook("InventoryRemoveItems", 0, (args, next) => {
            const [character, items] = args;
            if (character === Player && this.allowed === 0 && ServerPlayerIsInChatRoom()) {
                for (const item of [items].flat()) {
                    if (item.Property?.LockedBy && character.Appearance.includes(item)) {
                        setTimeout(() => this.lockedItemGone(item), LOOK_AGAIN_MS);
                    }
                }
            }
            return next(args);
        });
    }

    /** A locked item was taken off without opening its lock. */
    lockedItemGone(item: Item): void {
        const group = item.Asset.Group.Name;
        const curses = this.ModuleManager.getModule<Curses>("curses");
        // Curses take things off too, ours and BCX's
        if (!this.held || Player.Appearance.some((worn) => worn.Asset === item.Asset && worn.Property?.LockedBy)
            || curses?.getSlot(group)?.active || curses?.bcxActedOn(group)) {
            return;
        }
        this.caught(`The locked ${item.Asset.Description} came off ${this.me} without its lock being opened.`);
    }

    /** When this page was opened. */
    pageOpened: () => number = () => Date.now() - performance.now();

    /** Someone in charge saw the player without BCS. */
    onUnwatched(member: number, minutes: unknown, ago: unknown): void {
        const authority = this.ModuleManager.getModule<Authority>("authority");
        if (!authority || (!authority.isOwner(member) && authority.KeyHolder?.member !== member) || !this.held
            || typeof minutes !== "number" || !(minutes >= SILENT_AFTER / MINUTE && minutes < 100_000)
            || typeof ago !== "number" || !(ago >= 0)) {
            return;
        }
        // Same page all along: BCS was here but slow, or its messages got lost
        if (this.pageOpened() < Date.now() - ago - MINUTE) {
            return;
        }
        this.caught(`${this.me} was in the room for ${duration(Math.floor(minutes) * MINUTE)} without BCS.`);
    }

    // --- The people the player controls ---

    private get charges(): Record<string, Charge> {
        return this.Data.charges as Record<string, Charge>;
    }

    /** Since when they are in this room, as far as this client saw. */
    private readonly here = new Map<number, number>();
    private readonly answered = new Set<number>();
    /** Which visit without BCS the player was told about already */
    private readonly told = new Map<number, number>();
    private lastTick = 0;

    private forget(member?: number): void {
        if (member === undefined) {
            this.here.clear();
            this.answered.clear();
        } else {
            this.here.delete(member);
            this.answered.delete(member);
        }
    }

    /** Their BCS said something, so it runs. */
    heard(member: number): void {
        this.answered.add(member);
        const character = getChatroomCharacter(member);
        const data = character?.BCSData;
        const authority = this.ModuleManager.getModule<Authority>("authority");
        if (!character || !data?.["strict"] || !authority) {
            return;
        }
        const known = this.charges[member];
        const { born, held } = data["strict"];
        if (known && known.born !== born) {
            BCSNotifyPlayer(`${character.Nickname}'s BCS was started over since you last saw it.`);
        } else if (known?.missing) {
            const { from, to } = known.missing;
            SendBCSMessage({ message: "Unwatched", minutes: Math.floor((to - from) / MINUTE), ago: Date.now() - to }, member);
        }
        if (held === true && (authority.isOwnerOf(character) || authority.remoteKeyHolder(character)?.member === Player.MemberNumber)) {
            if (!known || known.missing || known.born !== born || known.name !== character.Nickname) {
                this.charges[member] = { name: character.Nickname, born };
            }
        } else if (known) {
            delete this.charges[member];
        }
    }

    tick(now = Date.now()): void {
        this.announce();
        if (now - this.lastTick > SLEPT || !ServerIsConnected || !ServerPlayerIsInChatRoom()) {
            this.forget();
        }
        this.lastTick = now;
        if (!ServerIsConnected || !ServerPlayerIsInChatRoom()) {
            return;
        }
        for (const [key, charge] of Object.entries(this.charges)) {
            const member = Number(key);
            if (!ChatRoomCharacter.some((c) => c.MemberNumber === member)) {
                this.forget(member);
                continue;
            }
            const since = this.here.get(member) ?? now;
            this.here.set(member, since);
            if (this.answered.has(member)) {
                continue;
            }
            const silent = now - since;
            if (silent >= SILENT_AFTER) {
                // An earlier visit that was not reported yet stays the one to report
                if (!charge.missing || charge.missing.from === since) {
                    this.charges[member] = { ...charge, missing: { from: since, to: now } };
                }
                if (this.told.get(member) !== since) {
                    this.told.set(member, since);
                    BCSNotifyPlayer(`${charge.name} has been here for ${duration(silent)} without BCS.`);
                }
            } else if (silent >= ASK_AGAIN_AFTER) {
                this.ModuleManager.getModule<DataSync>("data-sync")?.settingSync(true, member);
            }
        }
    }

    // --- Start and end ---

    private timer: ReturnType<typeof setInterval> | null = null;

    override Load(): void {
        const trouble = this.Storage.Trouble;
        if (trouble !== null) {
            this.caught(trouble === "edited"
                ? `The saved BCS of ${this.me} was changed by hand.`
                : `The saved BCS of ${this.me} was gone. It was put back from a copy.`);
        }
        this.watchLocks();
        for (const message of ["SettingSync", "CategorySync"]) {
            this.addSyncListener(message, (sender) => {
                if (typeof sender.MemberNumber === "number") {
                    this.heard(sender.MemberNumber);
                }
            });
        }
        this.addSyncListener("Unwatched", (sender, content) => {
            if (typeof sender.MemberNumber === "number") {
                this.onUnwatched(sender.MemberNumber, content.minutes, content.ago);
            }
        });
        // Coming and going starts the count anew, for them and for us
        this.addHook("ChatRoomSync", 0, (args, next) => {
            this.forget();
            return next(args);
        });
        this.addHook("ChatRoomSyncMemberJoin", 0, (args, next) => {
            this.forget(args[0]?.SourceMemberNumber);
            return next(args);
        });
        this.lastTick = Date.now();
        this.timer = setInterval(() => this.tick(), TICK_MS);
    }

    override Unload(): void {
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
        super.Unload();
    }
}
