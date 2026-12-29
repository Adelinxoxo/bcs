import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, test } from "node:test";
import { REPORTS_MAILBOX, REPORTS_TO } from "@/system/Constants";
import type Reports from "@/modules/Reports";
import { MAX_A_DAY, MAX_REPORT } from "@/modules/Reports";
import { settle } from "./dom";
import { ME, STRANGER, beeps, g, modules, runHook, sent } from "./world";

interface Beep { MemberNumber: number; BeepType: string; IsSecret: boolean; Message: { BCS: { message: string; id: string; at: number; text: string } } }
let reports: Reports;
const outgoing = (): Beep[] => sent.filter((m) => m.event === "AccountBeep").map((m) => m.data as unknown as Beep);
/** As the server hands it to the other side. False when the game got to see it. */
const arrive = (from: number, BCS: unknown, MemberName: unknown = "Sam"): boolean =>
    !runHook("ServerAccountBeep", [{ MemberNumber: from, MemberName, BeepType: "Leash", Message: { BCS } }]);
const report = (id: string, text = "It broke"): Record<string, unknown> => ({ message: "Report", id, at: 5, text });
const player = (): Record<string, unknown> => g.Player as Record<string, unknown>;

beforeEach(() => {
    g.CurrentScreen = "MainHall";
    reports = modules.reports as Reports;
    reports.Load();
});
afterEach(() => reports.Unload());

test("a report goes to the right account, is kept until it arrives, and then the next one goes", async () => {
    const first = reports.send("One"), second = reports.send("Two");
    assert.ok("id" in first && "id" in second);
    await settle();
    const [beep] = outgoing();
    // Only a beep of this kind gets to somebody who is no friend, and it does not say which room it is from
    assert.deepEqual([beep!.MemberNumber, beep!.BeepType, beep!.IsSecret, beep!.Message.BCS.text], [REPORTS_TO, "Leash", true, "One"]);
    assert.deepEqual(reports.Waiting.map(({ text }) => text), ["One", "Two"]);
    sent.length = 0;
    await reports.deliver();
    assert.deepEqual(outgoing().map((b) => b.Message.BCS.text), ["One"], "again, and one at a time");
    // Nobody else can say that it arrived, and not for something else
    assert.equal(arrive(STRANGER, { message: "ReportArrived", id: first.id }), true);
    arrive(REPORTS_TO, { message: "ReportArrived", id: "other" });
    assert.equal(reports.Waiting.length, 2);
    assert.equal(beeps.length, 0);
    arrive(REPORTS_TO, { message: "ReportArrived", id: first.id });
    assert.deepEqual(reports.Waiting.map(({ text }) => text), ["Two"]);
    assert.match(beeps.join(), /has arrived/);
    await settle();
    assert.equal(outgoing().at(-1)!.Message.BCS.text, "Two");
    arrive(REPORTS_TO, { message: "ReportArrived", id: second.id });
    sent.length = 0;
    await reports.deliver();
    assert.equal(outgoing().length, 0, "nothing is left to send");
});

test("without a connection it waits, and it can be taken back", async () => {
    g.ServerIsConnected = false;
    const answer = reports.send("One");
    await settle();
    assert.deepEqual([outgoing().length, reports.Waiting.length], [0, 1]);
    g.ServerIsConnected = true;
    reports.withdraw((answer as { id: string }).id);
    await reports.deliver();
    assert.equal(outgoing().length, 0);
});

test("nobody can send a flood of them", () => {
    for (let i = 0; i < 3; i++) {
        assert.ok("id" in reports.send(`${i}`));
    }
    assert.match((reports.send("4") as { refused: string }).refused, /still waiting/);
    for (let i = 3; i < MAX_A_DAY; i++) {
        reports.withdraw(reports.Waiting[0]!.id);
        assert.ok("id" in reports.send(`${i}`));
    }
    reports.withdraw(reports.Waiting[0]!.id);
    assert.match((reports.send("6") as { refused: string }).refused, /within a day/);
    reports.Data.sent = (reports.Data.sent as number[]).map((at) => at - 25 * 3_600_000);
    assert.ok("id" in reports.send("the next day"));
});

test("only the one account takes reports", () => {
    assert.equal(arrive(STRANGER, report("a")), true, "and the game never sees it");
    assert.deepEqual([outgoing().length, reports.Received.length, player()["ExtensionSettings"]], [0, 0, {}]);
    assert.equal(arrive(STRANGER, { message: "AreYouThere" }), false, "other messages go on");
    assert.equal(runHook("ServerAccountBeep", [{ MemberNumber: STRANGER, MemberName: "Sam", Message: "hello" }]), true);
});

test("what arrives is kept once, told, and answered", () => {
    player()["MemberNumber"] = REPORTS_TO;
    arrive(STRANGER, report("a", "<img src=x onerror=alert(1)>"));
    assert.deepEqual(outgoing().map((b) => [b.MemberNumber, b.BeepType, b.Message.BCS.message, b.Message.BCS.id]), [[STRANGER, "Leash", "ReportArrived", "a"]]);
    assert.match(beeps.join(), /Sam \(9\) sent a report/);
    assert.equal(beeps.join().includes("<img"), false);
    // The answer got lost: the same one comes again
    arrive(STRANGER, report("a"));
    assert.deepEqual([outgoing().length, reports.Received.length, beeps.length], [2, 1, 1]);
    arrive(ME, report("a", "Mine"));
    assert.deepEqual(reports.Received.map(({ from, text, read }) => [from, text, read]), [[ME, "Mine", undefined], [STRANGER, "<img src=x onerror=alert(1)>", undefined]]);
    reports.markAllRead();
    assert.ok(reports.Received.every(({ read }) => read));
    reports.remove(reports.Received[0]!);
    assert.deepEqual(reports.Received.map(({ from }) => from), [STRANGER]);
});

test("nonsense, too much and unwanted people get no answer", () => {
    player()["MemberNumber"] = REPORTS_TO;
    for (const wrong of [{}, { id: 5 }, { id: "" }, { id: "x".repeat(41) }, { at: "now" }, { at: null }, { text: 7 }, { text: "  " }, { text: "x".repeat(MAX_REPORT + 1) }]) {
        const bad = { ...report("a"), ...wrong };
        if (Object.keys(wrong).length > 0) {
            assert.equal(arrive(STRANGER, bad), true);
        }
    }
    arrive(STRANGER, { message: "Report" });
    player()["GhostList"] = [STRANGER];
    arrive(STRANGER, report("a"));
    player()["GhostList"] = [];
    assert.deepEqual([reports.Received.length, outgoing().length], [0, 0]);
    for (let i = 0; i < MAX_A_DAY + 2; i++) {
        arrive(STRANGER, report(`${i}`));
    }
    assert.deepEqual([reports.Received.length, outgoing().length], [MAX_A_DAY, MAX_A_DAY]);
    arrive(ME, report("b"), { evil: true });
    assert.equal(reports.Received[0]!.name, `#${ME}`);
});

test("when it is full, what was read makes room, and what was not is never lost", () => {
    player()["MemberNumber"] = REPORTS_TO;
    let n = 0;
    // Letters that cannot be packed small
    const noise = (): string => Array.from({ length: MAX_REPORT }, () => String.fromCharCode(33 + Math.floor(Math.random() * 90))).join("");
    const next = (): boolean => {
        const before = outgoing().length;
        arrive(1000 + n, report(`${n++}`, noise()));
        return outgoing().length > before;
    };
    while (next()) {
        assert.ok(n < 100);
    }
    const full = reports.Received.length;
    assert.ok(full >= 10, `${full}`);
    const oldest = reports.Received.at(-1)!.id;
    reports.markAllRead();
    assert.equal(next(), true);
    assert.equal(reports.Received.some(({ id }) => id === oldest), false);
    assert.equal(reports.Received[0]!.id, `${n - 1}`);
});

/** What the mailbox was sent, and what it says to that. */
function mailbox(answer: () => Promise<unknown>): { url: string; init: RequestInit }[] {
    const posts: { url: string; init: RequestInit }[] = [];
    reports.mailbox = "https://mail.example/exec";
    g.fetch = (url: string, init: RequestInit) => {
        posts.push({ url, init });
        return answer().then((json) => ({ json: () => Promise.resolve(json) }));
    };
    return posts;
}

test("a report becomes an email, with nothing about the player but their character", async (t) => {
    const real = g.fetch;
    t.after(() => { g.fetch = real; });
    const posts = mailbox(() => Promise.resolve({ ok: true }));
    reports.send("One");
    reports.send("Two");
    await settle();
    assert.deepEqual([reports.Waiting.length, outgoing().length, beeps.length], [0, 0, 2]);
    assert.deepEqual(posts.map(({ init }) => (JSON.parse(init.body as string) as { text: string }).text), ["One", "Two"]);
    const { url, init } = posts[0]!;
    assert.equal(url, "https://mail.example/exec");
    assert.deepEqual(Object.keys(JSON.parse(init.body as string) as object).sort(), ["at", "from", "id", "name", "text"]);
    assert.deepEqual([init.credentials, init.referrerPolicy, new Headers(init.headers).get("content-type")], ["omit", "no-referrer", "text/plain;charset=utf-8"]);
});

test("when the mailbox cannot be reached, it goes through the game and is kept", async (t) => {
    const real = g.fetch;
    t.after(() => { g.fetch = real; });
    for (const answer of [() => Promise.reject(new Error("offline")), () => Promise.resolve({ ok: false }), () => Promise.resolve(null), () => Promise.resolve("<html>")]) {
        sent.length = 0;
        mailbox(answer);
        const report = reports.send("One");
        await settle();
        assert.deepEqual([reports.Waiting.length, outgoing().length], [1, 1]);
        reports.withdraw((report as { id: string }).id);
        reports.Data.sent = [];
    }
    // It answers again later, and is never asked twice at once
    let finish: (json: unknown) => void = () => {};
    const posts = mailbox(() => new Promise((resolve) => { finish = resolve; }));
    reports.send("Later");
    void reports.deliver();
    await settle();
    assert.equal(posts.length, 1);
    // Taken back while it is on its way: nobody is told anything
    sent.length = 0;
    reports.withdraw(reports.Waiting[0]!.id);
    finish({ ok: false });
    await settle();
    assert.deepEqual([outgoing().length, beeps.length], [0, 0]);
});

interface Mail { to: string; subject: string; body: string; htmlBody?: string }
/** The script as it runs at Google, with a stand-in for Google. */
function script(): { post: (body: unknown) => { ok: boolean; reason?: string }; mails: Mail[]; google: { quota: number; locked: boolean } } {
    const mails: Mail[] = [], memory = new Map<string, string>(), google = { quota: 100, locked: false };
    const world: Record<string, unknown> = {
        console: { error: () => {} },
        ContentService: { MimeType: { JSON: "json" }, createTextOutput: (text: string) => ({ setMimeType: () => text }) },
        LockService: { getScriptLock: () => ({ tryLock: () => !google.locked, releaseLock: () => {} }) },
        CacheService: { getScriptCache: () => ({ get: (key: string) => memory.get(key) ?? null, put: (key: string, value: string) => { memory.set(key, value); } }) },
        Session: { getEffectiveUser: () => ({ getEmail: () => "me@example.com" }) },
        MailApp: { sendEmail: (mail: Mail) => { if (mails.length >= google.quota) { throw new Error("Limit exceeded"); } mails.push(mail); } },
    };
    runInNewContext(readFileSync("mailbox/Code.gs", "utf8"), world);
    const doPost = world["doPost"] as (e: unknown) => string;
    return { mails, google, post: (body) => JSON.parse(doPost({ postData: { contents: typeof body === "string" ? body : JSON.stringify(body) } })) as { ok: boolean } };
}

test("the script at Google makes one email of a report, and says no to everything else", () => {
    const { post, mails, google } = script();
    const good = { id: "a", at: 0, text: "**What happened**\nThe collar\tis gone\n\n**Setup**", from: 9, name: "Sam" };
    assert.equal(post(good).ok, true);
    assert.deepEqual([mails.length, mails[0]!.to, mails[0]!.subject, mails[0]!.htmlBody], [1, "me@example.com", "BCS report from Sam (9): The collar is gone", undefined]);
    assert.match(mails[0]!.body, /^\*\*What happened[\s\S]*Sent from BCS by Sam \(9\)/);
    assert.deepEqual([post(good).ok, mails.length], [true, 1], "the same one comes only once");
    for (const wrong of ["", "nonsense", "null", "[]", { ...good, id: 5 }, { ...good, text: " " }, { ...good, text: "x".repeat(MAX_REPORT + 1) }, { ...good, name: "x".repeat(41) }, { ...good, from: "9" }]) {
        assert.equal(post(wrong).ok, false, JSON.stringify(wrong).slice(0, 60));
    }
    google.locked = true;
    assert.equal(post({ ...good, id: "b" }).ok, false);
    google.locked = false;
    google.quota = 1;
    assert.equal(post({ ...good, id: "b" }).ok, false, "no more email today");
    google.quota = 100;
    assert.equal(post({ ...good, id: "b" }).ok, true, "and it can come again");
    for (let i = 0; i < 40; i++) {
        post({ ...good, id: `flood ${i}` });
    }
    assert.equal(mails.length, 20, "a flood stops");
});

test("the script and BCS agree on how long a report may be, and it names no email address", () => {
    const code = readFileSync("mailbox/Code.gs", "utf8");
    assert.equal(Number(/MAX_REPORT = (\d+)/.exec(code)![1]), MAX_REPORT);
    assert.equal(/[\w.]+@[\w-]+\.\w+/.test(code), false);
    assert.match(REPORTS_MAILBOX, /^$|^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/);
});
