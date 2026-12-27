import { ModuleInstance } from "@/system/module/ModuleInstance";
import { ModuleConfig } from "@/system/module/ModuleTypes";
import { BCS_AUTHOR, BCS_VERSION } from "@/system/Constants";
import { BCSNotifyPlayer, nameOf, SafeReasonSuffix, SendAction, SendBCSMessage } from "@/utils/Messaging";
import { DAY, MINUTE } from "@/utils/Duration";
import { clubTime } from "@/modules/Strict";
import type { BCSCharacter } from "@/utils/BCSCharacter";
import type Core from "@/modules/Core";
import type Logging from "@/modules/Logging";
import type Rules from "@/modules/Rules";

/** Held on, for everyone, as long as the collar is worn. */
export const COLLAR_RULES: readonly string[] = ["protect.ownerChanges"];

const TICK_MS = 5000;
/** This many looks in a row without the owner before the collar opens: the game may be between two states. */
const GONE_AFTER = 3;
/** How long the owner's yes to the wearer's wish counts. */
const WISH_MINUTES = 5;

export interface EternalCollar {
    owner: number;
    ownerName: string;
    since: number;
}

/** on/off come from the owner; wish from the wearer, answered on the owner's side. */
export type CollarCommand = "on" | "off" | "wish";

export function readCollar(raw: unknown): EternalCollar | null {
    const value = raw as Partial<EternalCollar> | null | undefined;
    return typeof value === "object" && value !== null && typeof value.owner === "number" && typeof value.since === "number"
        ? { owner: value.owner, ownerName: String(value.ownerName ?? "?"), since: value.since }
        : null;
}

/** The line on the profile page, or null when there is none to show. */
export function collarLine(data: Record<string, unknown> | undefined | null): string | null {
    const collar = readCollar(data?.["collar"]);
    if (!collar || data?.["onProfile"] === false) {
        return null;
    }
    const days = Math.max(0, Math.floor((clubTime() - collar.since) / DAY));
    return `Wears the eternal collar of ${collar.ownerName}${days > 0 ? `, for ${days} day${days === 1 ? "" : "s"}` : ""}`;
}

/** Whether someone is fully collared by this member; a trial is not enough. */
function collaredBy(character: Character, owner: number | undefined): boolean {
    return owner !== undefined && character.Ownership?.MemberNumber === owner && character.Ownership.Stage === 1;
}

/**
 * The eternal collar: owner and submissive decide together that there is no
 * way out for the submissive any more. They cannot leave their owner and
 * cannot reset their BCS. One of them starts it, the other says yes. Only the
 * owner can take it off, here or by releasing them in the game.
 *
 * Everything is decided on the wearer's side, which trusts no request.
 */
export default class Eternal extends ModuleInstance {

    protected readonly SystemConfig: ModuleConfig = {
        Name: "Eternal collar",
        Version: BCS_VERSION,
        Author: BCS_AUTHOR,
        Description: "Belong to your owner for good",
        Active: true,
        HoverText: "",
        PublicData: true,
        Reference: "eternal",
        MenuString: "Eternal collar",
    };

    override get Defaults(): Record<string, unknown> {
        return { collar: null, onProfile: true, tellYears: true, years: 0 };
    }

    override get HasGUI(): boolean {
        return true;
    }

    override get SupportsRemote(): boolean {
        return true;
    }

    private get main(): Core {
        return this.ModuleManager.getModule<Core>("core")!;
    }

    get Collar(): EternalCollar | null {
        return readCollar(this.Data.collar);
    }

    remoteCollar(character: BCSCharacter): EternalCollar | null {
        return readCollar(character.BCSData?.["eternal"]?.["collar"]);
    }

    /** The rules nobody can change while the collar is on. */
    lockedRuleIds(): readonly string[] {
        return this.Collar ? COLLAR_RULES : [];
    }

    private get me(): string {
        return Player.Nickname || Player.Name;
    }

    private record(text: string): void {
        this.ModuleManager.getModule<Logging>("logging")?.log("eternal", text);
    }

    /** Why the collar cannot go on right now, or null. */
    refusal(): string | null {
        if (this.main.isFirstRun()) {
            return "BCS is not set up yet";
        }
        if (this.Collar) {
            return "the eternal collar is on already";
        }
        if (!Player.Ownership) {
            return "there is no owner";
        }
        if (!collaredBy(Player, Player.Ownership.MemberNumber)) {
            return "the collar is still on trial, and it has to be a full one";
        }
        return ChatRoomCharacter.some((c) => c.MemberNumber === Player.Ownership!.MemberNumber)
            ? null : "the owner is not in this room";
    }

    /** What both of them get into, for the question. */
    static readonly MEANING = "There is no way out of it for the one who wears it: they cannot leave their owner, "
        + "and cannot reset their BCS unless the owner is gone for 30 days. Only the owner can take it off.";

    /** What asking for it means, for the question. */
    static readonly WISH_MEANING = `This is your yes for the next ${WISH_MINUTES} minutes: if they agree in that time, it locks right away. `
        + "After that, or if they say no, you are asked again first.";

    /** Until when a yes from the owner is the answer to the player's own wish. */
    private wishUntil = 0;

    /** The wearer would like it: their owner gets the question. */
    wish(): string | null {
        const no = this.refusal();
        if (no === null) {
            this.wishUntil = Date.now() + WISH_MINUTES * MINUTE;
            this.send(Player.Ownership!.MemberNumber!, "wish");
        }
        return no;
    }

    send(member: number, action: CollarCommand): void {
        SendBCSMessage({ message: "Eternal", action }, member);
    }

    private async onCommand(sender: Character, member: number, action: CollarCommand): Promise<string | null> {
        if (action === "wish") {
            return this.onWish(sender, member);
        }
        if (Player.Ownership?.MemberNumber !== member) {
            return "only their owner can do that";
        }
        const bound = this.main.hardcoreSenderBlock(member);
        if (bound !== null) {
            return bound;
        }
        if (action === "off") {
            if (this.Collar) {
                this.takeOff(`${nameOf(sender)} took your eternal collar off. The rule that keeps you with your owner is still on, but can be changed again.`);
            }
            return null;
        }
        // Asked twice: things may have changed while the player was thinking
        const wished = Date.now() < this.wishUntil;
        const no = this.refusal()
            ?? (wished ? null : await this.main.askFirst(sender, member,
                `${nameOf(sender)} wants to lock their eternal collar around your neck.\n\n${Eternal.MEANING}\n\nDo you want to wear it?`))
            ?? (Player.Ownership?.MemberNumber === member ? this.refusal() : "only their owner can do that");
        if (no === null) {
            this.putOn(wished);
        }
        return no;
    }

    /** On the owner's side: someone of theirs would like to wear it. */
    private async onWish(sender: Character, member: number): Promise<string | null> {
        if (!collaredBy(sender, Player.MemberNumber)) {
            return "they are not fully collared by you";
        }
        const no = await this.main.askFirst(sender, member,
            `${nameOf(sender)} asks to wear your eternal collar.\n\n${Eternal.MEANING}\n\nDo you lock it around their neck?`);
        if (no === null) {
            this.send(member, "on");
        }
        return no;
    }

    private putOn(wished: boolean): void {
        const { MemberNumber: owner, Name: ownerName } = Player.Ownership!;
        this.wishUntil = 0;
        this.missed = 0;
        this.Data.collar = { owner: owner!, ownerName: ownerName!, since: clubTime() } satisfies EternalCollar;
        this.Data.years = 0;
        this.holdRules();
        SendAction(`${ownerName} locks an eternal collar around ${this.me}'s neck. ${this.me} belongs to them for good.`);
        BCSNotifyPlayer(`You wear ${ownerName}'s eternal collar now. Only they can take it off.`
            + (wished ? " You asked them for it a moment ago, so you were not asked again." : ""));
        this.record(`${ownerName} (#${owner}) locked the eternal collar`);
        this.changed();
    }

    private takeOff(text: string): void {
        this.wishUntil = 0;
        this.Data.collar = null;
        this.Data.years = 0;
        BCSNotifyPlayer(text);
        this.record(text);
        this.changed();
    }

    /** Let go in the game: what kept them with this owner would only keep them from the next one. */
    private released(collar: EternalCollar): void {
        this.takeOff(`${collar.ownerName} released you, so your eternal collar is off.`);
        const rules = this.ModuleManager.getModule<Rules>("rules");
        rules?.asOwner(() => COLLAR_RULES.forEach((id) => rules.setRuleActive(id, false)));
    }

    private changed(): void {
        this.Events.emit("characterSyncReceived", { memberNumber: Player.MemberNumber! });
    }

    /** Switches the held rules on; also after a start or an import of rules. */
    holdRules(): void {
        const collar = this.Collar;
        const rules = this.ModuleManager.getModule<Rules>("rules");
        if (!collar || !rules) {
            return;
        }
        for (const id of COLLAR_RULES) {
            if (!rules.peekRuleState(id).active) {
                rules.setRuleActive(id, true, { member: collar.owner, name: collar.ownerName });
            }
            rules.setRuleEnforce(id, true);
        }
    }

    /** Looks in a row in which the owner was not the owner any more */
    private missed = 0;

    tick(): void {
        const collar = this.Collar;
        if (!collar) {
            return;
        }
        if (collaredBy(Player, collar.owner)) {
            this.missed = 0;
            this.celebrate(collar);
        } else if (++this.missed >= GONE_AFTER) {
            this.missed = 0;
            this.released(collar);
        }
    }

    /** Every full year is told once, in the first room after it. */
    private celebrate(collar: EternalCollar): void {
        const from = new Date(collar.since), now = new Date(clubTime());
        let years = now.getFullYear() - from.getFullYear();
        from.setFullYear(now.getFullYear());
        if (from > now) {
            years--;
        }
        if (years <= (this.Data.years as number) || (this.Data.tellYears !== false && !ServerPlayerIsInChatRoom())) {
            return;
        }
        this.Data.years = years;
        if (this.Data.tellYears !== false) {
            SendAction(`${this.me} has been wearing ${collar.ownerName}'s eternal collar for ${years} year${years === 1 ? "" : "s"}.`);
        }
    }

    private timer: ReturnType<typeof setInterval> | null = null;

    override Load(): void {
        this.holdRules();
        this.addSyncListener("Eternal", (sender, content) => {
            const member = sender.MemberNumber;
            const action = content.action;
            if (typeof member === "number" && (action === "on" || action === "off" || action === "wish")) {
                void this.onCommand(sender, member, action).then((reason) => {
                    if (reason !== null) {
                        SendBCSMessage({ message: "EternalNo", reason }, member);
                    }
                });
            }
        });
        this.addSyncListener("EternalNo", (sender, content) => {
            // Whoever is turned down has to be asked the next time
            if (sender.MemberNumber === Player.Ownership?.MemberNumber) {
                this.wishUntil = 0;
            }
            BCSNotifyPlayer(`No eternal collar with ${nameOf(sender)}${SafeReasonSuffix(content.reason)}`);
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
