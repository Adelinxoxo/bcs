import { ModuleInstance } from "@/system/module/ModuleInstance";
import { ModuleConfig } from "@/system/module/ModuleTypes";
import { BCS_AUTHOR, BCS_VERSION, REPORTS_MAILBOX, REPORTS_TO } from "@/system/Constants";
import { debug } from "@/system/Console";
import { AccountStore } from "@/system/storage/AccountStore";
import { GetBCSMessageFromBeep, SendBCSBeep, TellPlayer } from "@/utils/Messaging";
import type { BCSMessageContent } from "@/utils/Messaging";
import { DAY, MINUTE } from "@/utils/Duration";

/** A report of the player that has not arrived yet. */
export interface WaitingReport {
    id: string;
    /** When it was written */
    at: number;
    text: string;
}

/** A report somebody sent, on the account that gets them. */
export interface PlayerReport extends WaitingReport {
    from: number;
    name: string;
    /** When it arrived */
    came: number;
    read?: true;
}

/** Longer than any report BCS writes itself. */
export const MAX_REPORT = 9000;
const MAX_WAITING = 3;
/** From one player: a lot for somebody who found a problem, and nothing for somebody who wants to be a nuisance. */
export const MAX_A_DAY = 5;
const TRY_EVERY = 5 * MINUTE;
/** Not in the busy moment right after the login. */
const FIRST_TRY = 20_000;
/** Google takes a second or two; later than this nothing comes any more. */
export const MAIL_TIMEOUT = 15_000;

const lately = (at: number, now: number): boolean => Math.abs(now - at) < DAY;

/**
 * Brings what a player writes under "Report a problem" to whoever works on BCS: as an email, by way of the script
 * in mailbox/Code.gs. Where that cannot be reached, it goes through the game as a hidden beep to REPORTS_TO. The
 * server only passes that on while the account is online and says nothing when it is not. So the player's BCS keeps
 * a report, and tries again until one of the two says that it got it.
 */
export default class Reports extends ModuleInstance {

    protected readonly SystemConfig: ModuleConfig = {
        Name: "Reports",
        Version: BCS_VERSION,
        Author: BCS_AUTHOR,
        Description: "Sends reports of problems",
        Active: true,
        HoverText: "",
        // What somebody writes there is not for the room
        PublicData: false,
        Reference: "reports",
    };

    override get Defaults(): Record<string, unknown> {
        return { waiting: [], sent: [] };
    }

    // --- The player's own reports ---

    get Waiting(): readonly WaitingReport[] {
        return this.Data.waiting as WaitingReport[];
    }

    /** Sends it, or keeps it until it can be. Says why not, or how to recognize it. */
    send(text: string): { id: string } | { refused: string } {
        const now = Date.now();
        const sent = (this.Data.sent as number[]).filter((at) => lately(at, now));
        if (this.Waiting.length >= MAX_WAITING) {
            return { refused: `${MAX_WAITING} reports of yours are still waiting. Delete one of them, or copy this one and send it on Discord.` };
        }
        if (sent.length >= MAX_A_DAY) {
            return { refused: `You sent ${MAX_A_DAY} reports within a day, thank you! Copy this one and send it on Discord, or try again tomorrow.` };
        }
        const report: WaitingReport = { id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`, at: now, text: text.slice(0, MAX_REPORT) };
        this.Data.sent = [...sent, now];
        this.Data.waiting = [...this.Waiting, report];
        void this.deliver();
        this.Events.emit("reportsChanged", undefined);
        return { id: report.id };
    }

    /** One after the other: the next goes out when this one has arrived. */
    async deliver(): Promise<void> {
        const next = this.Waiting[0];
        if (!next || this.busy) {
            return;
        }
        this.busy = true;
        const mailed = await this.mail(next);
        this.busy = false;
        if (mailed) {
            this.arrived(next.id);
        } else if (this.Waiting.some(({ id }) => id === next.id)) {
            SendBCSBeep({ message: "Report", ...next }, REPORTS_TO, true);
        }
    }

    private busy = false;
    mailbox = REPORTS_MAILBOX;

    /** Whether it is in the mailbox now. */
    private async mail(report: WaitingReport): Promise<boolean> {
        if (this.mailbox === "") {
            return false;
        }
        try {
            const response = await fetch(this.mailbox, {
                method: "POST",
                // Text: for anything else the browser asks first whether it may, and Google has no answer to that
                headers: { "Content-Type": "text/plain;charset=utf-8" },
                body: JSON.stringify({ ...report, from: Player.MemberNumber, name: Player.Name }),
                // Nothing about whom the player is at Google, or where they play
                credentials: "omit",
                referrerPolicy: "no-referrer",
                signal: AbortSignal.timeout(MAIL_TIMEOUT),
            });
            return (await response.json() as { ok?: unknown } | null)?.ok === true;
        } catch (e) {
            debug("The mailbox cannot be reached:", e);
            return false;
        }
    }

    /** The player does not want to send it any more. */
    withdraw(id: string): void {
        this.Data.waiting = this.Waiting.filter((report) => report.id !== id);
        this.Events.emit("reportsChanged", undefined);
    }

    private arrived(id: unknown): void {
        if (this.Waiting.some((report) => report.id === id)) {
            this.withdraw(id as string);
            TellPlayer("Your report has arrived. Thank you for helping!");
            void this.deliver();
        }
    }

    // --- The account that gets them through the game ---

    private readonly store = new AccountStore<PlayerReport>("BCSReports");

    get Receives(): boolean {
        return Player.MemberNumber === REPORTS_TO;
    }

    /** What players sent, the newest first. */
    get Received(): PlayerReport[] {
        return this.Receives ? [...this.store.items].reverse() : [];
    }

    private onReport(from: number, name: unknown, content: BCSMessageContent): void {
        const { id, at, text } = content as Partial<WaitingReport>;
        if (!this.Receives || typeof id !== "string" || id === "" || id.length > 40 || typeof at !== "number" || !Number.isFinite(at)
            || typeof text !== "string" || text.trim() === "" || text.length > MAX_REPORT
            // The way to stop somebody who only sends nonsense
            || Player.BlackList.includes(from) || Player.GhostList.includes(from)) {
            return;
        }
        if (this.take(from, typeof name === "string" ? name.slice(0, 40) : `#${from}`, { id, at, text })) {
            SendBCSBeep({ message: "ReportArrived", id }, from, true);
        }
    }

    /** False when it is not kept: their BCS tries again later. */
    private take(from: number, name: string, { id, at, text }: WaitingReport): boolean {
        const came = Date.now();
        const theirs = this.store.items.filter((report) => report.from === from);
        if (theirs.some((report) => report.id === id)) {
            // They did not hear that it arrived
            return true;
        }
        if (theirs.filter((report) => lately(report.came, came)).length >= MAX_A_DAY) {
            return false;
        }
        const items = [...this.store.items, { id, at, text, from, name, came }];
        while (!this.store.keep(items)) {
            // Full: the oldest one that was read makes room
            const oldest = items.findIndex((report) => report.read);
            if (oldest < 0) {
                return false;
            }
            items.splice(oldest, 1);
        }
        TellPlayer(`${name} (${from}) sent a report. It is on Home, under "Reports from players".`);
        this.Events.emit("reportsChanged", undefined);
        return true;
    }

    markAllRead(): void {
        if (this.Received.some((report) => !report.read)) {
            this.store.keep(this.store.items.map((report) => ({ ...report, read: true })));
            this.Events.emit("reportsChanged", undefined);
        }
    }

    remove(report: PlayerReport): void {
        this.store.keep(this.store.items.filter(({ id, from }) => id !== report.id || from !== report.from));
        this.Events.emit("reportsChanged", undefined);
    }

    // --- Start and end ---

    private first: ReturnType<typeof setTimeout> | undefined;
    private timer: ReturnType<typeof setInterval> | undefined;

    override Load(): void {
        // Before everything else that listens to beeps: nobody else can do anything with these
        this.addHook("ServerAccountBeep", 10, (args, next) => {
            const beep = args[0] as { MemberNumber?: unknown; MemberName?: unknown } | undefined;
            const content = GetBCSMessageFromBeep(beep);
            if (typeof beep?.MemberNumber === "number" && content?.message === "Report") {
                this.onReport(beep.MemberNumber, beep.MemberName, content);
            } else if (content?.message === "ReportArrived") {
                if (beep?.MemberNumber === REPORTS_TO) {
                    this.arrived(content["id"]);
                }
            } else {
                return next(args);
            }
            return undefined;
        });
        this.first = setTimeout(() => void this.deliver(), FIRST_TRY);
        this.timer = setInterval(() => void this.deliver(), TRY_EVERY);
    }

    override Unload(): void {
        clearTimeout(this.first);
        clearInterval(this.timer);
        super.Unload();
    }
}
