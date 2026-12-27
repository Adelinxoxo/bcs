import { ModuleInstance } from "@/system/module/ModuleInstance";
import { ModuleConfig } from "@/system/module/ModuleTypes";
import { BCS_AUTHOR, BCS_VERSION } from "@/system/Constants";
import { InfoBeep } from "@/utils/BCUtils";
import { BCSNotifyPlayer, GetBCSMessageFromBeep, SendAction, SendBCSBeep, SendBCSMessage } from "@/utils/Messaging";
import { MINUTE, duration } from "@/utils/Duration";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import { readCollar } from "@/modules/Eternal";
import type Authority from "@/modules/Authority";
import type Core from "@/modules/Core";
import type Curses from "@/modules/Curses";
import type DataSync from "@/modules/DataSync";
import type Logging from "@/modules/Logging";
import type Strict from "@/modules/Strict";

/** Someone in the room this long without a sign of their BCS runs without it: then the room may hear it. */
export const SILENT_AFTER = 5 * MINUTE;
const TICK_MS = 30_000;
/** Who is in charge hears it sooner, in private: at the fourth look, a little early because timers are never exact. */
const TELL_AFTER = 85_000;
/** After a crash the server shows someone as online for up to 80 more seconds, and their last answer may be 30 older. */
const TELL_AFTER_ANSWER = 115_000;
/** That many questions have to stay without an answer. In a background tab browsers allow only one look a minute. */
const QUESTIONS = 2;
/** Other add-ons fetch the list of friends every 20 seconds, and theirs will do. */
const LOOK_EVERY = 19_000;
const FETCH_EVERY = 25_000;
/** A longer gap between two looks means this computer slept: start counting anew. */
const SLEPT = 3 * TICK_MS;
/** Long enough for a curse, or another add-on, to put the item back on. */
const LOOK_AGAIN_MS = 1500;
const MAX_WAITING = 5;

/** Someone the player owns or has the keys of. */
interface Charge {
    name: string;
    born: unknown;
    /** Whether the player owns them; otherwise the player has their keys */
    owner?: boolean;
    /** Their BCS answered a question sent as a beep before, so no answer means something */
    answers?: true;
    /** They wear the player's eternal collar */
    eternal?: true;
    /** They were here without BCS: from when to when */
    missing?: { from: number; to: number };
}

/** Someone who is online, but not in the player's room. */
interface Away {
    /** Since when nothing came from their BCS */
    quietSince: number;
    questions: number;
    /** Whether it answered since they came online */
    answered: boolean;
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
    /** Who is online elsewhere, as far as the server says. */
    private readonly away = new Map<number, Away>();
    /** Who the player was told about, until their BCS runs again or they go offline. */
    private readonly told = new Set<number>();
    /** Who was sent a question in this room, to find out whether answers get through. */
    private readonly tried = new Set<number>();
    private lastTick = 0;
    private lastLook = 0;

    private forget(member?: number): void {
        if (member === undefined) {
            this.here.clear();
            this.answered.clear();
            this.tried.clear();
        } else {
            this.here.delete(member);
            this.answered.delete(member);
            this.tried.delete(member);
        }
        // Without answers from other rooms nobody knows when they go offline: every visit counts anew
        for (const told of member === undefined ? [...this.told] : [member]) {
            if (!this.charges[told]?.answers) {
                this.told.delete(told);
            }
        }
    }

    /** What someone is called who wore the player's eternal collar when they last met, or null. */
    wearsEternal(member: number): string | null {
        const charge = this.charges[member];
        return charge?.eternal ? charge.name : null;
    }

    private drop(member: number): void {
        delete this.charges[member];
        this.away.delete(member);
        this.told.delete(member);
    }

    private get wanted(): boolean {
        return this.ModuleManager.getModule<Core>("core")?.getSetting<boolean>("watchMissing") !== false;
    }

    private note(text: string): void {
        BCSNotifyPlayer(text);
        // For whoever was not looking, or is in no room and so has no chat
        this.ModuleManager.getModule<Logging>("logging")?.log("other", `Noticed: ${text}`, true);
    }

    /** Once, until their BCS runs again. */
    private tell(member: number, text: string): void {
        if (this.told.has(member) || !this.wanted) {
            return;
        }
        this.told.add(member);
        this.note(text);
        InfoBeep(`BCS: ${text}`, 10_000);
    }

    private runsAgain(member: number, name: string): void {
        if (this.told.delete(member)) {
            this.note(`${name}'s BCS is running again.`);
        }
    }

    // --- In other rooms ---

    /** Someone asks whether BCS runs here. That is only for whoever is in charge; friends hear that they are not. */
    private onQuestion(member: number): void {
        const authority = this.ModuleManager.getModule<Authority>("authority");
        const inCharge = authority?.isOwner(member) === true || authority?.KeyHolder?.member === member;
        if (inCharge || Player.FriendList?.includes(member)) {
            // Whoever owns someone need not have them as a friend, and would not get the answer otherwise
            SendBCSBeep({ message: "Here", yours: inCharge && this.held }, member, true);
        }
    }

    private onAnswer(member: number, yours: unknown): void {
        const charge = this.charges[member];
        if (!charge) {
            return;
        }
        if (yours !== true) {
            this.drop(member);
            return;
        }
        if (!charge.answers) {
            this.charges[member] = { ...charge, answers: true };
        }
        if (this.isHere(member)) {
            this.answered.add(member);
        }
        const away = this.away.get(member);
        if (away) {
            Object.assign(away, { quietSince: Date.now(), questions: 0, answered: true } satisfies Away);
        }
        this.runsAgain(member, charge.name);
    }

    private isHere(member: number): boolean {
        return ServerPlayerIsInChatRoom() && ChatRoomCharacter.some((c) => c.MemberNumber === member);
    }

    /** Asks the server who is online, unless nobody needs watching or another add-on just did. */
    private fetchOnline(now: number): void {
        if (this.wanted && now - this.lastLook >= FETCH_EVERY && !["FriendList", "Relog", "Login"].includes(CurrentScreen)
            && Object.entries(this.charges).some(([member, charge]) => charge.answers && !this.isHere(Number(member)))) {
            ServerSend("AccountQuery", { Query: "OnlineFriends" });
        }
    }

    /** The server's list: friends, lovers and submissives who are online. */
    onOnline(list: readonly { MemberNumber?: number; Type?: string }[], now = Date.now()): void {
        if (!this.wanted || now - this.lastLook < LOOK_EVERY) {
            return;
        }
        this.lastLook = now;
        for (const [key, charge] of Object.entries(this.charges)) {
            const member = Number(key);
            if (this.isHere(member)) {
                this.away.delete(member);
                continue;
            }
            const online = list.find((friend) => friend.MemberNumber === member);
            if (!online) {
                this.away.delete(member);
                this.told.delete(member);
                continue;
            }
            if (charge.owner && online.Type !== "Submissive") {
                // Released in the meantime
                this.drop(member);
                continue;
            }
            if (!charge.answers) {
                continue;
            }
            const away = this.away.get(member) ?? { quietSince: now, questions: 0, answered: false };
            this.away.set(member, away);
            const quiet = now - away.quietSince;
            if (away.questions >= QUESTIONS && quiet >= (away.answered ? TELL_AFTER_ANSWER : TELL_AFTER)) {
                this.tell(member, `${charge.name} is online, but their BCS has not answered for ${duration(quiet)}. They may be playing without it.`);
            }
            away.questions++;
            SendBCSBeep({ message: "AreYouThere" }, member);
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
        const owner = authority.isOwnerOf(character);
        this.away.delete(member);
        this.runsAgain(member, character.Nickname);
        if (known && known.born !== born) {
            BCSNotifyPlayer(`${character.Nickname}'s BCS was started over since you last saw it.`);
        } else if (known?.missing) {
            const { from, to } = known.missing;
            SendBCSMessage({ message: "Unwatched", minutes: Math.floor((to - from) / MINUTE), ago: Date.now() - to }, member);
        }
        if (held === true && (owner || authority.remoteKeyHolder(character)?.member === Player.MemberNumber)) {
            const eternal = owner && readCollar(data["eternal"]?.["collar"]) !== null;
            if (!known || known.missing || known.born !== born || known.name !== character.Nickname || known.owner !== owner || (known.eternal === true) !== eternal) {
                this.charges[member] = {
                    name: character.Nickname, born, owner, ...(known?.answers ? { answers: true } : {}), ...(eternal ? { eternal } : {}),
                };
            }
            if (!known?.answers && !this.tried.has(member)) {
                this.tried.add(member);
                SendBCSBeep({ message: "AreYouThere" }, member);
            }
        } else if (known) {
            this.drop(member);
        }
    }

    tick(now = Date.now()): void {
        this.announce();
        const lost = now - this.lastTick > SLEPT || !ServerIsConnected;
        if (lost) {
            this.away.clear();
        }
        if (lost || !ServerPlayerIsInChatRoom()) {
            this.forget();
        }
        this.lastTick = now;
        if (!ServerIsConnected) {
            return;
        }
        this.fetchOnline(now);
        if (!ServerPlayerIsInChatRoom()) {
            return;
        }
        for (const [key, charge] of Object.entries(this.charges)) {
            const member = Number(key);
            const character = ChatRoomCharacter.find((c) => c.MemberNumber === member);
            if (!character) {
                this.forget(member);
                continue;
            }
            if (charge.owner && character.Ownership?.MemberNumber !== Player.MemberNumber) {
                this.drop(member);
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
            } else if (silent > 0) {
                this.ModuleManager.getModule<DataSync>("data-sync")?.settingSync(true, member);
            }
            if (silent >= TELL_AFTER) {
                this.tell(member, `${charge.name} has been here for ${duration(silent)} without BCS.`);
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
        // After Strict's own look: a question from the owner shows that they are around
        this.addHook("ServerAccountBeep", -1, (args, next) => {
            const beep = args[0] as { MemberNumber?: unknown } | undefined;
            const content = GetBCSMessageFromBeep(beep);
            if (!content || typeof beep?.MemberNumber !== "number") {
                return next(args);
            }
            if (content.message === "AreYouThere") {
                this.onQuestion(beep.MemberNumber);
            } else if (content.message === "Here") {
                this.onAnswer(beep.MemberNumber, content["yours"]);
            }
            // Ours alone: neither the game nor another add-on can do anything with it
            return undefined;
        });
        this.addHook("ServerAccountQueryResult", 0, (args, next) => {
            const data = args[0] as unknown as { Query?: string; Result?: unknown } | undefined;
            if (data?.Query === "OnlineFriends" && Array.isArray(data.Result)) {
                this.onOnline(data.Result as { MemberNumber?: number; Type?: string }[]);
            }
            return next(args);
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
