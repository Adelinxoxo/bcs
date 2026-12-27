import { ModuleInstance } from "@/system/module/ModuleInstance";
import { ModuleConfig } from "@/system/module/ModuleTypes";
import { BCS_AUTHOR, BCS_VERSION } from "@/system/Constants";
import { modalConfirm, modalInfo } from "@/gui/Modal";
import { BCSNotifyPlayer, nameOf, SafeReasonSuffix, SendAction, SendBCSMessage } from "@/utils/Messaging";
import { DAY, HOUR, duration } from "@/utils/Duration";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import type { BCSCharacter } from "@/utils/BCSCharacter";
import type { CurseSlotData } from "@/system/curses/CurseTypes";
import type { RuleStateData } from "@/system/rules/RuleTypes";
import type Authority from "@/modules/Authority";
import type Bets from "@/modules/Bets";
import type Core from "@/modules/Core";
import type Logging from "@/modules/Logging";
import type Rules from "@/modules/Rules";

/** Someone who switched strict mode on without their owner can end it after this long. */
export const STRICT_MINIMUM = 7 * DAY;
/** How long a reset takes to open for someone who is under control. */
export const RESET_WAIT = 24 * HOUR;
export const RESET_WAIT_STRICT = 7 * DAY;
/** An opened reset closes again, so nobody keeps one ready just in case. */
export const RESET_OPEN = 24 * HOUR;
/** An owner who was not seen for this long no longer keeps the way out shut. */
export const OWNER_ABSENT = 30 * DAY;

const TICK_MS = 30_000;
const COMMANDS = ["on", "off", "permanent", "denyReset"] as const;
export type StrictCommand = typeof COMMANDS[number];
const DONE: Record<StrictCommand, string> = {
    on: "strict mode is on",
    off: "strict mode is off",
    permanent: "strict mode is permanent now",
    denyReset: "their reset is refused",
};

export interface StrictState {
    since: number;
    by: number;
    name: string;
    /** The player gave up the right to end it themselves. */
    permanent: boolean;
}

export type ResetStatus =
    | { kind: "blocked"; reason: string }
    /** Nobody has any say over the player: at once */
    | { kind: "free" }
    | { kind: "ask"; wait: number }
    | { kind: "waiting"; opens: number }
    | { kind: "open"; closes: number };

function readStrict(raw: unknown): StrictState | null {
    const state = raw as Partial<StrictState> | null | undefined;
    return typeof state?.since === "number" && typeof state.by === "number"
        ? { since: state.since, by: state.by, name: String(state.name ?? `#${state.by}`), permanent: state.permanent === true }
        : null;
}

/** The club's clock: it comes from the server, so changing the computer's clock does nothing. */
export const clubTime = (): number => (CurrentTime > 0 ? CurrentTime : Date.now())
    // Test builds only: window.BCS.ahead skips the waiting
    + (BCS_DEV_ENV ? (window.BCS as { ahead?: number } | undefined)?.ahead ?? 0 : 0);

/**
 * Strict mode takes the player's own say away for at least a week. The
 * reset lives here too: whoever is under control has to wait for it.
 */
export default class Strict extends ModuleInstance {

    protected readonly SystemConfig: ModuleConfig = {
        Name: "Strict mode",
        Version: BCS_VERSION,
        Author: BCS_AUTHOR,
        Description: "No way back for a while",
        Active: true,
        HoverText: "",
        PublicData: true,
        Reference: "strict",
        MenuString: "Strict mode and reset",
    };

    override get Defaults(): Record<string, unknown> {
        return {
            strict: null,
            /** When the player asked for a reset, or null */
            resetAsked: null,
            ownerSeen: null,
            /** Whether anyone has a say over the player; the save's own guard reads it before anything runs */
            held: false,
            /** Tells one save from the next one after a reset */
            born: 0,
        };
    }

    override get HasGUI(): boolean {
        return true;
    }

    override get SupportsRemote(): boolean {
        return true;
    }

    private get authority(): Authority {
        return this.ModuleManager.getModule<Authority>("authority")!;
    }

    private get main(): Core {
        return this.ModuleManager.getModule<Core>("core")!;
    }

    get State(): StrictState | null {
        return readStrict(this.Data.strict);
    }

    remoteState(character: BCSCharacter): StrictState | null {
        return readStrict(character.BCSData?.["strict"]?.["strict"]);
    }

    private record(text: string): void {
        this.ModuleManager.getModule<Logging>("logging")?.log("authority", text);
    }

    private tell(text: string): void {
        this.Events.emit("characterSyncReceived", { memberNumber: Player.MemberNumber! });
        BCSNotifyPlayer(text);
        this.record(text);
    }

    private tellRoom(text: string): void {
        if (ServerPlayerIsInChatRoom()) {
            SendAction(`${Player.Nickname || Player.Name} ${text}`);
        }
    }

    // --- Strict mode ---

    /** Whether the owner has been away for so long that the player may help themselves. */
    ownerAbsent(): boolean {
        const seen = this.Data.ownerSeen as { member: number; at: number } | null;
        return Player.Ownership != null && seen?.member === Player.Ownership.MemberNumber
            && clubTime() - seen.at > OWNER_ABSENT;
    }

    private set(by: number, name: string, permanent = false): void {
        this.Data.strict = { since: clubTime(), by, name, permanent };
    }

    /** Why strict mode makes no sense for the player, or null. */
    startRefusal(): string | null {
        if (this.main.isFirstRun()) {
            return "BCS is not set up yet";
        }
        return this.Preset === "Dominant" ? "nobody controls anything in the Dominant setup" : null;
    }

    /** The player's own switch for strict mode: asks or explains, and then does it. */
    async flipMyself(): Promise<void> {
        const no = this.State ? this.endRefusal() : this.startRefusal();
        if (no !== null) {
            await modalInfo(this.State ? `Strict mode stays on. ${no}` : `Strict mode is not possible: ${no}.`);
        } else if (this.State) {
            this.endMyself();
        } else if (await modalConfirm(`Switch strict mode on for yourself?\n\n${this.question()}`, true)) {
            this.startMyself();
        }
    }

    startMyself(): void {
        if (this.State === null && this.startRefusal() === null) {
            this.set(Player.MemberNumber!, Player.Nickname || Player.Name);
            this.tell("Strict mode is on.");
        }
    }

    makePermanentMyself(): void {
        const state = this.State;
        if (state) {
            this.Data.strict = { ...state, permanent: true };
            this.tell("Your strict mode is permanent now.");
        }
    }

    /** Why the player cannot end strict mode themselves right now, or null. */
    endRefusal(): string | null {
        const state = this.State;
        if (!state) {
            return "Strict mode is not on.";
        }
        if (!this.ownerAbsent()) {
            if (this.authority.isOwner(state.by)) {
                return "Only your owner can end it.";
            }
            if (state.permanent) {
                return "It is permanent. You cannot end it yourself.";
            }
        }
        const left = state.since + STRICT_MINIMUM - clubTime();
        return left > 0 ? `You can end it yourself in ${duration(left)}.` : null;
    }

    endMyself(): void {
        if (this.endRefusal() === null) {
            this.Data.strict = null;
            this.tell("Strict mode is off.");
        }
    }

    /** What strict mode means, for the question before it. */
    question(theirs?: string): string {
        return "In strict mode you cannot change anything in your BCS yourself, and a full reset takes 7 days.\n"
            + `It lasts at least 7 days.${theirs ? ` ${theirs} can end it earlier.` : " Your owner, if you have one, can end it earlier."}`;
    }

    send(character: BCSCharacter, action: StrictCommand): void {
        SendBCSMessage({ message: "Strict", action }, character.MemberNumber);
    }

    /** Someone else wants to change strict mode. Resolves to why not, or null. */
    private async onCommand(sender: Character, member: number, action: StrictCommand): Promise<string | null> {
        const owner = this.authority.isOwner(member);
        const bound = this.main.hardcoreSenderBlock(member);
        if (bound !== null) {
            return bound;
        }
        if (action === "denyReset") {
            if (!owner) {
                return "only their owner can do that";
            }
            if (this.Data.resetAsked !== null) {
                this.Data.resetAsked = null;
                this.tell(`${nameOf(sender)} refused your reset.`);
            }
            return null;
        }
        if (action === "off") {
            const state = this.State;
            if (state && !owner && (state.by !== member || this.authority.OwnerOnly)) {
                return "only their owner or whoever switched it on can end it";
            }
            if (state) {
                this.Data.strict = null;
                this.tell(`${nameOf(sender)} switched your strict mode off.`);
            }
            return null;
        }

        /** Asked twice: things may have changed while the player was thinking */
        const refusal = (): string | null => {
            const state = this.State;
            if (!owner && !this.authority.hasPermission(member, "rules.edit")) {
                return "no permission";
            }
            if (action === "permanent") {
                return !state ? "strict mode is not on" : state.permanent ? "it is permanent already" : null;
            }
            return state && (!owner || this.authority.isOwner(state.by)) ? "it is on already" : this.startRefusal();
        };
        const name = `${nameOf(sender)} (#${member})`;
        const no = refusal() ?? (owner ? null : await this.main.askFirst(sender, member, action === "on"
            ? `${name} wants to put you in strict mode.\n\n${this.question(nameOf(sender))}\n\nDo you accept?`
            : `${name} wants to make your strict mode permanent.\n\nYou can never end it yourself then. Only your owner, `
                + "whoever switched it on, or a full reset after 7 days can.\n\nDo you accept?")) ?? refusal();
        if (no !== null) {
            return no;
        }
        if (action === "on") {
            this.set(member, nameOf(sender));
            this.tell(`${nameOf(sender)} put you in strict mode.`);
        } else {
            this.Data.strict = { ...this.State!, permanent: true };
            this.tell(`${nameOf(sender)} made your strict mode permanent.`);
        }
        return null;
    }

    // --- Reset ---

    /** Whether anyone has a say over the player right now, or anything is on them. */
    underControl(): boolean {
        if (this.main.isFirstRun()) {
            return false;
        }
        const rules = Object.values(this.ModuleManager.getModule<Rules>("rules")?.Data.rules ?? {}) as RuleStateData[];
        const slots = Object.values(this.ModuleManager.getModule("curses")?.Data.slots ?? {}) as CurseSlotData[];
        return this.State !== null || this.main.isHeld() || this.authority.KeyHolder !== null
            || (this.ModuleManager.getModule<Bets>("bets")?.Debts.length ?? 0) > 0
            || (this.Preset !== "Dominant" && (rules.some((rule) => rule.active) || slots.some((slot) => slot.active)));
    }

    private resetWait(): number {
        return this.State !== null || this.main.hasOwnerLocks() ? RESET_WAIT_STRICT : RESET_WAIT;
    }

    resetStatus(): ResetStatus {
        const reason = this.main.resetRefusal();
        if (reason !== null) {
            return { kind: "blocked", reason };
        }
        // Starting over must not be the quick way out of an owner's control either, even with nothing on right now
        if (!this.underControl() && (this.main.isFirstRun() || !this.authority.OwnerControls || this.ownerAbsent())) {
            return { kind: "free" };
        }
        const asked = this.Data.resetAsked;
        const opens = typeof asked === "number" ? asked + this.resetWait() : null;
        if (opens === null || clubTime() >= opens + RESET_OPEN) {
            return { kind: "ask", wait: this.resetWait() };
        }
        return clubTime() < opens ? { kind: "waiting", opens } : { kind: "open", closes: opens + RESET_OPEN };
    }

    /** Shows the question; replaceable, so the tests can answer. */
    confirm: (text: string) => Promise<boolean> = (text) => modalConfirm(text);

    /** The next step towards a reset, whatever that is. Resolves to what to tell the player. */
    async reset(): Promise<string> {
        const status = this.resetStatus();
        switch (status.kind) {
            case "blocked":
                return status.reason;
            case "waiting":
                return `You can reset your BCS in ${duration(status.opens - clubTime())}.`;
            case "ask": {
                const wait = duration(status.wait);
                if (!await this.confirm(`Ask for a full reset?\n\nYou can do it in ${wait}, and then have ${duration(RESET_OPEN)} for it. `
                    + "It wipes your whole BCS. People here are told that you asked, and again when you do it.")) {
                    return "Nothing was changed.";
                }
                if (this.resetStatus().kind !== "ask") {
                    return "That is not possible any more.";
                }
                this.Data.resetAsked = clubTime();
                this.record("You asked for a full reset");
                this.tellRoom(`asked for a full reset of their BCS. They can do it in ${wait}.`);
                return `You can reset your BCS in ${wait}.`;
            }
            default:
                return await this.main.factoryReset() ? "BCS has been reset." : "Nothing was changed.";
        }
    }

    cancelReset(): void {
        this.Data.resetAsked = null;
        this.record("You took your reset back");
    }

    /** One line about someone's strict mode and reset for the top of the window; null when there is nothing to say. */
    summary(character: BCSCharacter | null): string | null {
        const state = character ? this.remoteState(character) : this.State;
        const data = character ? character.BCSData?.["strict"] : this.Data;
        const lines: string[] = [];
        if (state) {
            lines.push(`${state.permanent ? "Permanent strict" : "Strict"} mode, switched on by ${
                state.by === Player.MemberNumber ? "you" : character && state.by === character.MemberNumber ? "themselves" : state.name}.`);
        }
        const asked = data?.["resetAsked"];
        if (typeof asked === "number") {
            lines.push(character ? "They asked for a full reset." : "You asked for a full reset.");
        }
        return lines.length > 0 ? lines.join(" ") : null;
    }

    // --- Housekeeping ---

    private timer: ReturnType<typeof setInterval> | null = null;
    private toldOpen = false;

    /** The owner was here, or let hear from them. */
    private ownerSeen(): void {
        const owner = Player.Ownership?.MemberNumber;
        const seen = this.Data.ownerSeen as { member: number; at: number } | null;
        // Once an hour is precise enough, and saves writing all the time
        if (typeof owner === "number" && (seen?.member !== owner || Math.abs(clubTime() - seen.at) > HOUR)) {
            this.Data.ownerSeen = { member: owner, at: clubTime() };
        }
    }

    tick(): void {
        const owner = Player.Ownership?.MemberNumber;
        const seen = this.Data.ownerSeen as { member: number } | null;
        if (typeof owner === "number" && (seen?.member !== owner || ChatRoomCharacter.some((c) => c.MemberNumber === owner))) {
            this.ownerSeen();
        }
        const held = this.underControl();
        if (this.Data.held !== held) {
            this.Data.held = held;
        }
        const reset = this.resetStatus();
        if (this.Data.resetAsked !== null && (reset.kind === "ask" || reset.kind === "free")) {
            this.Data.resetAsked = null;
        }
        if (reset.kind === "open" && !this.toldOpen && ServerPlayerIsInChatRoom()) {
            BCSNotifyPlayer(`You can reset your BCS now, for another ${duration(reset.closes - clubTime())}. Type /bcs reset`);
        }
        this.toldOpen = reset.kind === "open" && (this.toldOpen || ServerPlayerIsInChatRoom());
    }

    override Load(): void {
        if (typeof this.Data.born !== "number" || this.Data.born === 0) {
            this.Data.born = Date.now();
        }
        this.addSyncListener("Strict", (sender, content) => {
            const action = content.action as StrictCommand;
            const member = sender.MemberNumber;
            if (typeof member === "number" && COMMANDS.includes(action)) {
                void this.onCommand(sender, member, action).then((reason) => {
                    this.tick();
                    // With how things are now: their data only follows once it is saved, and until then the switch would look dead
                    SendBCSMessage({ message: "StrictAnswer", ok: reason === null, reason, action, strict: this.State, resetAsked: this.Data.resetAsked }, member);
                });
            }
        });
        this.addSyncListener("StrictAnswer", (sender, content) => {
            const character = getChatroomCharacter(sender.MemberNumber ?? -1);
            // BCS before 0.2.0 does not say
            if (character && content.strict !== undefined) {
                const { strict, resetAsked } = content;
                (character.BCSData ??= {})["strict"] = { ...character.BCSData["strict"], strict, resetAsked };
                this.Events.emit("characterSyncReceived", { memberNumber: character.MemberNumber });
            }
            BCSNotifyPlayer(content.ok === true
                ? `${nameOf(sender)}: ${DONE[content.action as StrictCommand] ?? "done"}.`
                : `${nameOf(sender)}: not possible${SafeReasonSuffix(content.reason)}`);
        });
        this.addHook("ServerAccountBeep", 0, (args, next) => {
            if (args[0]?.MemberNumber === Player.Ownership?.MemberNumber) {
                this.ownerSeen();
            }
            return next(args);
        });
        this.addHook("ServerAccountQueryResult", 0, (args, next) => {
            const data = args[0] as unknown as { Query?: string; Result?: { MemberNumber?: number }[] } | undefined;
            if (data?.Query === "OnlineFriends" && Array.isArray(data.Result)
                && data.Result.some((friend) => friend.MemberNumber === Player.Ownership?.MemberNumber)) {
                this.ownerSeen();
            }
            return next(args);
        });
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
