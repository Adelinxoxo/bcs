import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { err } from "@/system/Console";
import { forgetProblems, guarded, isOurs, knownProblems, noteProblem } from "@/system/Problems";
import { browserName, withoutPeople, writeReport } from "@/system/Report";
import { command, core, g, person, rules } from "./world";
import { ME, OWNER, STRANGER } from "./world";

const parentOf = (module: unknown): never => (module as { core: unknown }).core as never;
const quiet = (run: () => void): void => {
    const real = console.error;
    console.error = () => {};
    try { run(); } finally { console.error = real; }
};

beforeEach(() => {
    forgetProblems();
    g.GameVersion = "R135";
    g.innerWidth = 1000;
    g.innerHeight = 700;
});

test("the report says what is needed, and nobody's name or number", () => {
    const player = g.Player as Record<string, unknown>;
    player["Name"] = "Lovely";
    player["Nickname"] = "Kitten";
    player["AccountName"] = "LOVELY77";
    player["FriendNames"] = new Map([[777123, "Sam"]]);
    player["MemberNumber"] = ME;
    const somebody = person(888456) as unknown as Record<string, unknown>;
    somebody["Name"] = "R.O.S.E";
    g.ChatRoomCharacter = [player, somebody];
    command(OWNER, "applyPreset", "", { id: "doll" });
    quiet(() => err("Could not dress R.O.S.E (#888456):", new Error("kitten has no Appearance")));
    const report = writeReport(parentOf(core), "Kitten clicked Sam's collar (777123), and samurai kittens came. LOVELY77 too.");
    for (const secret of ["Kitten clicked", "Sam's", "R.O.S.E", "888456", "777123", "LOVELY77", "kitten has"]) {
        assert.equal(report.includes(secret), false, secret);
    }
    assert.match(report, /\[name\] clicked \[name\]'s collar \(\[number\]\), and samurai kittens came/);
    assert.match(report, /game R135/);
    assert.match(report, /preset Doll, \d+ rules and 0 curses on/);
    assert.match(report, /Could not dress \[name\] \(#\[number\]\): Error: \[name\] has no Appearance/);
    assert.ok(report.length < 4000, `${report.length}`);
});

test("a preset the player made keeps its name to itself", () => {
    rules.applyRulePreset({ id: "own", name: "For Sam only", rules: { "speech.forbidTalking": {} } });
    const report = writeReport(parentOf(core), "");
    assert.equal(report.includes("For Sam"), false);
    assert.match(report, /a preset of their own, 1 rule and/);
    assert.match(report, /please write here/);
});

test("where it broke stays readable", () => {
    g.ChatRoomCharacter = [g.Player, person(STRANGER)];
    assert.equal(withoutPeople(`at x (bcs.js:12:${STRANGER}) by ${STRANGER}`), `at x (bcs.js:12:${STRANGER}) by [number]`);
});

test("the same mistake is counted, and only the last few are kept", () => {
    const broke = new Error("again");
    assert.equal(noteProblem("Drawing:", broke), true);
    assert.equal(noteProblem("Drawing:", broke), false);
    assert.equal(knownProblems()[0]!.times, 2);
    assert.equal(noteProblem({ secret: "what somebody said" }), false);
    for (let i = 0; i < 30; i++) {
        noteProblem(`Problem ${i}`);
    }
    assert.deepEqual([knownProblems().length, knownProblems().at(-1)!.what], [8, "Problem 29"]);
});

test("only our own mistakes are ours", () => {
    const thrown = (...frames: string[]): Error => Object.assign(new Error("x"), { stack: ["Error: x", ...frames].join("\n") });
    const own = "https://adelinxoxo.github.io/bcs/bcs.js";
    assert.equal(isOurs(thrown("    at Array.map (<anonymous>)", `    at foo (${own}?_=17:1:2345)`), own), true);
    assert.equal(isOurs(thrown(`foo@${own}?_=17:1:2345`), own), true, "Firefox");
    assert.equal(isOurs(thrown("    at Draw (https://club/R135/Drawing.js:5:1)", `    at foo (${own}?_=17:1:2345)`), own), false);
    assert.equal(isOurs("x", own), false);
    noteProblem(thrown(`    at foo (${own}?_=17:1:2345)`));
    assert.match(knownProblems()[0]!.what, /\n?at foo \(bcs\.js:1:2345\)/);
});

test("a hook of ours that breaks does not take the game along", () => {
    const told: unknown[][] = [];
    const run = (hook: (args: unknown[], next: (args: unknown[]) => unknown) => unknown, game: (args: unknown[]) => unknown): unknown =>
        (guarded("Draw", hook as never, (...args) => { told.push(args); }) as unknown as (args: unknown[], next: unknown) => unknown)([5], game);
    let calls = 0;
    const game = ([n]: unknown[]): unknown => { calls++; return (n as number) * 2; };
    assert.equal(run((args, next) => next(args), game), 10);
    assert.equal(told.length, 0);
    assert.equal(run(() => { throw new Error("before"); }, game), 10, "the game goes on without us");
    assert.equal(run((args, next) => { next([7]); throw new Error("after"); }, game), 14, "and is not asked twice");
    assert.deepEqual([calls, told.length], [3, 2]);
    // What the game or another add-on throws is not ours to hide
    assert.throws(() => run((args, next) => next(args), () => { throw new Error("theirs"); }), /theirs/);
    assert.equal(told.length, 2);
    assert.equal(run((args, next) => { try { next(args); } catch { /* handled */ } throw new Error("ours"); }, () => { throw new Error("theirs"); }), undefined);
    assert.equal(told.length, 3);
});

test("browsers by their name", () => {
    const chrome = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
    assert.equal(browserName(chrome), "Chrome 159 on Windows");
    assert.equal(browserName(`${chrome} Edg/159.0`), "Edge 159 on Windows");
    assert.equal(browserName("Mozilla/5.0 (Android 15; Mobile; rv:150.0) Gecko/150.0 Firefox/150.0"), "Firefox 150 on Android");
    assert.equal(browserName("Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1"), "Safari 26 on iOS");
    assert.equal(browserName(""), "Another browser on another system");
});
