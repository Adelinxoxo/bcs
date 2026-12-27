import { ModuleInstance } from "@/system/module/ModuleInstance";
import { ModuleConfig } from "@/system/module/ModuleTypes";
import { BCS_AUTHOR, BCS_VERSION } from "@/system/Constants";
import { modalConfirm, modalTyped } from "@/gui/Modal";
import { BCSNotifyPlayer, MemberNumberToName, nameOf, SafeReasonSuffix, SendAction, SendBCSMessage } from "@/utils/Messaging";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import type { BCSCharacter } from "@/utils/BCSCharacter";
import { BCSVersionCompare, parseBCSVersion } from "@/utils/Version";
import { MINUTE, fullYears, lasted } from "@/utils/Duration";
import { clubTime } from "@/modules/Strict";
import type Authority from "@/modules/Authority";
import type Core from "@/modules/Core";
import type Logging from "@/modules/Logging";
import type Rules from "@/modules/Rules";
import type Watch from "@/modules/Watch";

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
    /** The name of who was there as a witness */
    witness: string | null;
}

/** on comes from the owner; wish from the wearer, answered on the owner's side. Older versions also send off, which is refused. */
export type CollarCommand = "on" | "off" | "wish";

export function readCollar(raw: unknown): EternalCollar | null {
    const value = raw as Partial<EternalCollar> | null | undefined;
    return typeof value === "object" && value !== null && typeof value.owner === "number" && typeof value.since === "number"
        ? {
            owner: value.owner, ownerName: String(value.ownerName ?? "?"), since: value.since,
            witness: typeof value.witness === "string" ? value.witness.slice(0, 40) : null,
        }
        : null;
}

/** The line on the profile page, or null when there is none to show. */
export function collarLine(data: Record<string, unknown> | undefined | null): string | null {
    const collar = readCollar(data?.["collar"]);
    if (!collar || data?.["onProfile"] === false) {
        return null;
    }
    return `Wears the eternal collar of ${collar.ownerName} for ${lasted(collar.since, clubTime())}`;
}

const WORD = "FOREVER";
/** How long the last question and the witness's stay open, like every question to somebody else */
const ANSWER_TIME = 2 * MINUTE;
export const STOPPED = "you stopped";
const WITNESS_NO = "the witness said no";
const TOO_OLD = "their BCS is too old for it. They get the new one when they reload the club";
/** Older versions know neither witnesses nor collars that stay on */
const FOREVER_SINCE = parseBCSVersion("0.1.6")!;

function knowsForever(character: BCSCharacter | null): boolean {
    const version = parseBCSVersion(character?.BCSVersion ?? "");
    return version !== null && BCSVersionCompare(version, FOREVER_SINCE) >= 0;
}

/** Whether someone is fully collared by this member; a trial is not enough. */
function collaredBy(character: Character, owner: number | undefined): boolean {
    return owner !== undefined && character.Ownership?.MemberNumber === owner && character.Ownership.Stage === 1;
}

/**
 * The eternal collar: owner and submissive decide together that there is no
 * way out for the submissive any more. They cannot leave their owner and
 * cannot reset their BCS. One of them starts it, the other says yes, and a
 * witness too if they want one. Nobody can take it off again: it ends only
 * when the owner releases them in the game.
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

    // --- What both of them get into ---

    /** The first warning, for whoever starts it and for whoever is asked. */
    static meaning(wearer: string, owner: string, witness: string | null): string {
        return "Please read this first. The eternal collar is meant to be forever:\n\n"
            + `- Once it is on, nobody can take it off again. Not ${wearer}, not ${owner}, and there is no button for it in BCS.\n`
            + `- It only ends if ${owner} releases ${wearer} in the game. Then ${owner} no longer owns them.\n`
            + `- There is no time limit. If ${owner} stops playing and never comes back, the collar stays on.\n`
            + `- ${wearer} cannot leave ${owner} and cannot reset their BCS.`
            + (witness ? `\n\nThe witness is ${witness}, who is asked last.` : "\n\nThere is no witness.");
    }

    /** The second one, with the word to type. */
    static last(wearer: string, owner: string): string {
        return `Last question. There is no way back after this.\n\n${wearer} will wear ${owner}'s eternal collar for as long as ${owner} owns them. `
            + `Only go on if you have both talked about it and are sure.\n\nType ${WORD} to go on.`;
    }

    /** Replaceable, so the tests can answer. */
    confirm: (text: string) => Promise<boolean> = (text) => modalConfirm(text, true);
    typeWord: (text: string, word: string, yes: string) => Promise<boolean> = (text, word, yes) => modalTyped(text, word, yes, ANSWER_TIME);

    /** Somebody Dominant whose owner has no control yet: the collar gives it to them. */
    private controlNote(): string {
        return this.ModuleManager.getModule<Authority>("authority")?.OwnerLeftOut
            ? `\n\nYou use the Dominant setup, so ${Player.Ownership!.Name} does not control your BCS yet. With the eternal collar they do, in everything.` : "";
    }

    /** Both warnings for whoever starts it. */
    private async sure(wearer: string, owner: string, witness: number | null, more = ""): Promise<boolean> {
        return await this.confirm(`${Eternal.meaning(wearer, owner, witness === null ? null : MemberNumberToName(witness))}${more}\n\nDo you want to go on?`)
            && this.typeWord(Eternal.last(wearer, owner), WORD, "Lock it forever");
    }

    /** The same for whoever is asked. Resolves to why not, or null. */
    private async agreed(sender: Character, member: number, question: string, wearer: string, owner: string, witness: number | null): Promise<string | null> {
        const no = await this.main.askFirst(sender, member, `${question}\n\n${Eternal.meaning(wearer, owner, witness === null ? null : MemberNumberToName(witness))}\n\nDo you want that?`, undefined, true);
        if (no !== null || await this.typeWord(Eternal.last(wearer, owner), WORD, "Lock it forever")) {
            return no;
        }
        // The log has the yes to the first question
        this.record("You stopped at the last question, so there is no eternal collar");
        return "they said no";
    }

    // --- The witness ---

    /** Why this person cannot be the witness, or null. */
    witnessRefusal(witness: number | null, wearer = Player.MemberNumber, owner = Player.Ownership?.MemberNumber): string | null {
        if (witness === null) {
            return null;
        }
        if (witness === wearer || witness === owner) {
            return "the witness has to be somebody else";
        }
        return ChatRoomCharacter.some((c) => c.MemberNumber === witness) ? null : "the witness is not in this room";
    }

    /** Who the player waits for, and what to do with the answer. */
    private waiting: { member: number; answer: (no: string | null) => void } | null = null;

    /** Asks the witness on their screen, or by whisper if their BCS is missing or older. Resolves to why not, or null. */
    private askWitness(member: number): Promise<string | null> {
        const character = ChatRoomCharacter.find((c) => c.MemberNumber === member)!;
        const owner = Player.Ownership!.Name;
        return new Promise((resolve) => {
            const timer = setTimeout(() => answer("the witness did not answer"), ANSWER_TIME);
            const answer = (no: string | null): void => {
                clearTimeout(timer);
                this.waiting = null;
                resolve(no);
            };
            this.waiting = { member, answer };
            BCSNotifyPlayer(`${nameOf(character)} is asked to be the witness.`);
            const keeper = ChatRoomCharacter.find((c) => c.MemberNumber === Player.Ownership!.MemberNumber);
            if (keeper) {
                SendAction(`${nameOf(character)} is asked to be the witness of the eternal collar.`, keeper);
            }
            if (knowsForever(getChatroomCharacter(member))) {
                SendBCSMessage({ message: "EternalWitness", action: "ask", owner }, member);
            } else {
                SendAction(`${owner} is about to lock an eternal collar around ${this.me}'s neck, forever. ${this.me} asks you to be the witness: `
                    + `whisper (!bcs yes) or (!bcs no) to them within 2 minutes, with the brackets.`, character);
            }
        });
    }

    /** On the witness's side. */
    private async onWitnessAsked(sender: Character, member: number, owner: string): Promise<void> {
        const wearer = nameOf(sender);
        const no = Player.BlackList?.includes(member) || Player.GhostList?.includes(member) ? "they said no"
            : await this.main.askFirst(sender, member, `${wearer} asks you to be the witness of an eternal collar.\n\n`
                + `${owner} is about to lock it around ${wearer}'s neck, and nobody can take it off again. Your name will stand next to it in their BCS.\n\nAre you the witness?`);
        SendBCSMessage({ message: "EternalWitness", action: no === null ? "yes" : "no" }, member);
    }

    /** "!bcs yes" from the witness, in brackets if they are gagged; anything else is not for this. */
    private onWhisper(data: ServerChatRoomMessage): boolean {
        const said = data.Type === "Whisper" && data.Sender === this.waiting?.member && /^\(*!bcs (yes|no)\)*$/i.exec(String(data.Content).trim());
        if (!said) {
            return false;
        }
        this.waiting!.answer(said[1]!.toLowerCase() === "yes" ? null : WITNESS_NO);
        return true;
    }

    // --- The way there ---

    /** Until when a yes from the owner is the answer to the player's own wish, and with which witness. */
    private wishUntil = 0;
    private wishWitness: number | null = null;
    /** The player is on the way to a collar of their own, or somebody asks for the player's */
    private busy = false;
    private asked = false;

    /** The wearer would like it: after the warnings their owner gets the question. Resolves to why not, or null. */
    async wish(witness: number | null = null): Promise<string | null> {
        const refusal = (): string | null => this.refusal() ?? this.witnessRefusal(witness)
            ?? (knowsForever(getChatroomCharacter(Player.Ownership!.MemberNumber!)) ? null : TOO_OLD);
        const no = refusal() ?? (await this.sure(this.me, Player.Ownership!.Name, witness,
            `${this.controlNote()}\n\nAsking is your yes: if ${Player.Ownership!.Name} agrees within ${WISH_MINUTES} minutes, you are not asked again.`) ? refusal() : STOPPED);
        if (no === null) {
            this.wishUntil = Date.now() + WISH_MINUTES * MINUTE;
            this.wishWitness = witness;
            this.send(Player.Ownership!.MemberNumber!, "wish", witness);
        }
        return no;
    }

    /** The owner starts it: after the warnings the wearer gets the question. Resolves to why not, or null. */
    async offer(character: BCSCharacter, witness: number | null = null): Promise<string | null> {
        const refusal = (): string | null => (!collaredBy(character.Character, Player.MemberNumber) ? "they are not fully collared by you"
            : getChatroomCharacter(character.MemberNumber) === null ? "they are no longer in this room"
                : !knowsForever(character) ? TOO_OLD
                    : this.witnessRefusal(witness, character.MemberNumber, Player.MemberNumber));
        const no = refusal() ?? (await this.sure(character.Nickname, this.me, witness) ? refusal() : STOPPED);
        if (no === null) {
            this.send(character.MemberNumber, "on", witness);
        }
        return no;
    }

    send(member: number, action: CollarCommand, witness: number | null = null): void {
        SendBCSMessage({ message: "Eternal", action, witness }, member);
    }

    private async onCommand(sender: Character, member: number, action: CollarCommand, witness: number | null = null): Promise<string | null> {
        if (action === "wish") {
            return this.onWish(sender, member, witness);
        }
        if (Player.Ownership?.MemberNumber !== member) {
            return "only their owner can do that";
        }
        const bound = this.main.hardcoreSenderBlock(member);
        if (bound !== null) {
            return bound;
        }
        if (action === "off") {
            return "nobody can take it off. It only ends when you release them in the game";
        }
        if (this.busy) {
            return "they are still being asked";
        }
        this.busy = true;
        try {
            const wished = Date.now() < this.wishUntil && this.wishWitness === witness;
            // Asked twice: things may have changed while everyone was thinking
            const refusal = (): string | null => (Player.Ownership?.MemberNumber === member ? this.refusal() : "only their owner can do that");
            const mine = refusal() ?? this.witnessRefusal(witness)
                // An older one warned its owner of nothing
                ?? (knowsForever(getChatroomCharacter(member)) ? null : "your BCS is too old for it. Reload the club to get the new one")
                ?? (wished ? null : await this.agreed(sender, member, `${nameOf(sender)} wants to lock their eternal collar around your neck.${this.controlNote()}`, this.me, nameOf(sender), witness));
            if (mine !== null) {
                return mine;
            }
            const no = refusal() ?? this.witnessRefusal(witness)
                ?? (witness === null ? null : await this.askWitness(witness))
                ?? refusal() ?? this.witnessRefusal(witness);
            if (no === null) {
                this.putOn(wished, witness === null ? null : MemberNumberToName(witness));
            } else {
                BCSNotifyPlayer(`The eternal collar is not on: ${no}.${witness === null ? "" : " You can start again with somebody else, or without a witness."}`);
            }
            return no;
        } finally {
            this.busy = false;
            this.wishUntil = 0;
        }
    }

    /** On the owner's side: someone of theirs would like to wear it. */
    private async onWish(sender: Character, member: number, witness: number | null): Promise<string | null> {
        if (!collaredBy(sender, Player.MemberNumber)) {
            return "they are not fully collared by you";
        }
        if (this.asked) {
            return "they still have another question to answer";
        }
        this.asked = true;
        try {
            const no = this.witnessRefusal(witness, member, Player.MemberNumber)
                ?? await this.agreed(sender, member, `${nameOf(sender)} asks to wear your eternal collar.`, nameOf(sender), this.me, witness);
            if (no === null) {
                this.send(member, "on", witness);
            }
            return no;
        } finally {
            this.asked = false;
        }
    }

    // --- Letting go ---

    /** Whom the player releases right now, after the warnings */
    private releasing: number | null = null;

    /** What someone who wears the player's eternal collar is called, or null. They may be somewhere else. */
    private wearsMine(member: number): string | null {
        const character = getChatroomCharacter(member);
        return character && this.remoteCollar(character)?.owner === Player.MemberNumber ? character.Nickname
            : this.ModuleManager.getModule<Watch>("watch")?.wearsEternal(member) ?? null;
    }

    private async release(member: number, name: string): Promise<void> {
        if (await this.confirm(`${name} wears your eternal collar.\n\nIf you release them, you no longer own them and the collar is gone, with all the time they have worn it. `
            + "It cannot be brought back.\n\nDo you want to go on?")
            && await this.typeWord(`Last question. There is no way back after this.\n\nType RELEASE to let ${name} go.`, "RELEASE", "Release them")) {
            this.releasing = member;
            try {
                ServerSend("AccountOwnership", { MemberNumber: member, Action: "Release" });
            } finally {
                this.releasing = null;
            }
        }
    }

    private putOn(wished: boolean, witness: string | null): void {
        const { MemberNumber: owner, Name: ownerName } = Player.Ownership!;
        this.missed = 0;
        this.ModuleManager.getModule<Authority>("authority")?.giveControl();
        this.Data.collar = { owner: owner!, ownerName: ownerName!, since: clubTime(), witness } satisfies EternalCollar;
        this.Data.years = 0;
        this.holdRules();
        SendAction(`${ownerName} locks an eternal collar around ${this.me}'s neck. `
            + `${this.me} belongs to them forever.${witness ? ` ${witness} is the witness.` : ""}`);
        BCSNotifyPlayer(`You wear ${ownerName}'s eternal collar now, and nobody can take it off. It only ends if they release you in the game.`
            + (wished ? " You asked them for it a moment ago, so you were not asked again." : ""));
        this.record(`${ownerName} (#${owner}) locked the eternal collar${witness ? `, with ${witness} as the witness` : ""}`);
        this.changed();
    }

    /** Let go in the game, the only end there is. What kept them with this owner would only keep them from the next one. */
    private released(collar: EternalCollar): void {
        const text = `${collar.ownerName} released you, so your eternal collar is off.`;
        this.wishUntil = 0;
        this.Data.collar = null;
        this.Data.years = 0;
        BCSNotifyPlayer(text);
        this.record(text);
        this.changed();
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
        const years = fullYears(collar.since, clubTime());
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
                const witness = typeof content.witness === "number" ? content.witness : null;
                void this.onCommand(sender, member, action, witness).then((reason) => {
                    if (reason !== null) {
                        SendBCSMessage({ message: "EternalNo", reason }, member);
                    }
                });
            }
        });
        this.addSyncListener("EternalWitness", (sender, content) => {
            const member = sender.MemberNumber;
            if (typeof member !== "number") {
                return;
            }
            if (content.action === "ask") {
                void this.onWitnessAsked(sender, member, String(content.owner ?? "Their owner").slice(0, 40));
            } else if (member === this.waiting?.member) {
                this.waiting.answer(content.action === "yes" ? null : WITNESS_NO);
            }
        });
        // Above the whispered commands (10), which would call it unknown
        this.addHook("ChatRoomMessage", 11, (args, next) => (this.onWhisper(args[0] as ServerChatRoomMessage) ? undefined : next(args)));
        // The one way to end it deserves a warning too, wherever in the game it starts
        this.addHook("ServerSend", 0, (args, next) => {
            const [event, data] = args as unknown as [string, { Action?: string; MemberNumber?: number } | undefined];
            const member = event === "AccountOwnership" && data?.Action === "Release" ? data.MemberNumber : undefined;
            const name = member === undefined || member === this.releasing ? null : this.wearsMine(member);
            if (name === null) {
                return next(args);
            }
            void this.release(member!, name);
            return undefined;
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
