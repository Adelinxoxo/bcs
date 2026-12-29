import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type Roles from "@/modules/Roles";
import { setupById, describePlan } from "@/system/setup/Setups";
import type { SetupId } from "@/system/setup/Setups";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import { CO_OWNER, ME, OWNER, STRANGER, SUMMON, TALK, authority, bets, command, core, eternal, g, modules, openToAll, person, rules, runHook, sent, strict } from "./world";

// Dominant and collared at the same time: nobody has control until the player gives it to their owner.

type Inner = {
    onControlAsk(s: Character, n: number): Promise<void>;
    onControlBack(s: Character, n: number): void;
    onOnlyMe(s: Character, n: number, on: boolean): void;
};
const inner = () => authority as unknown as Inner;
const player = () => g.Player as { Ownership: { MemberNumber: number; Name: string; Stage: number } | null; BlackList: number[] };
const use = (id: SetupId): boolean => core.applySetup(id, setupById(id)!.plan);
const start = (id: SetupId): void => { core.Data.firstRun = true; assert.equal(use(id), true); };
const settle = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
const changing = () => authority.PermissionDefs.filter((def) => !def.id.endsWith(".view") && def.id !== "bets.join");
beforeEach(() => {
    g.ServerPlayerIsInChatRoom = () => true;
    // Belongs to the window module, which the stand-in game lacks
    authority.registerPermissions([{ id: "gui.view", label: "", defaultRole: 5, defaultSelf: true }]);
});
/** Whether the owner can do everything, or nothing but look and ask for a bet. */
function ownerCan(everything: boolean, why = ""): void {
    for (const def of changing()) {
        assert.equal(authority.hasPermission(OWNER, def.id), everything, `${def.id} ${why}`);
    }
    assert.equal(command(OWNER, "setActive", TALK, true).ok, everything, why);
    assert.equal(rules.ruleInEffect(TALK), everything, why);
    assert.equal(authority.isOwner(OWNER), everything, why);
}
/** Answers every question of somebody else, and collects them. */
function answering(yes: boolean): string[] {
    const asked: string[] = [];
    core.askPlayer = (text) => { asked.push(text); return Promise.resolve(yes); };
    return asked;
}
const answered = () => sent.map((m) => JSON.stringify(m)).filter((m) => m.includes("ControlAnswer"));

test("nobody controls a Dominant, not even their owner, who may still look", () => {
    start("Dominant");
    ownerCan(false);
    assert.equal(rules.Preset, "Dominant");
    assert.equal(authority.hasPermission(OWNER, "gui.view"), true);
    assert.equal(authority.hasPermission(OWNER, "bets.join"), true);
    inner().onOnlyMe(person(OWNER), OWNER, true);
    assert.equal(authority.OwnerOnly, false);
    // Blocking them works as with anyone else
    assert.equal(runHook("ChatRoomListUpdate", [player().BlackList, true, OWNER]), true);
    // Whoever they do let in is no worse off than before, and neither is the owner above them
    (modules.roles as Roles).Data.owners = [CO_OWNER];
    authority.setSetting("commands.use.role", "Co-Owner");
    assert.equal(authority.hasPermission(OWNER, "commands.use"), true);
});

test("every other setup leaves the owner in full control", () => {
    for (const id of ["Switch", "Submissive", "Slave", "Public slut", "Complete slave"] as const) {
        authority.setSetting("authority.edit.self", true);
        start(id);
        ownerCan(true, id);
        assert.equal(authority.OwnerLeftOut, false, id);
    }
});

test("Public slut with an eternal collar: everything as always, and Dominant changes nothing about it", () => {
    start("Public slut");
    eternal.Data.collar = { owner: OWNER, ownerName: "Owner", since: 1, witness: null };
    eternal.holdRules();
    ownerCan(true);
    assert.equal(command(STRANGER, "setActive", TALK, true).ok, true);
    assert.equal(strict.resetStatus().kind, "blocked");
    assert.equal(use("Dominant"), false);
    // However it came to be: whoever wears it belongs to them
    core.setSetting("setup", "Dominant");
    authority.Data.ownerControl = null;
    ownerCan(true);
    inner().onControlBack(person(OWNER), OWNER);
    ownerCan(true, "the collar keeps it");
    assert.ok(answered().at(-1)!.includes("eternal collar"));
});

test("the player gives control, and only the owner gives it back", () => {
    start("Dominant");
    authority.giveControl();
    ownerCan(true);
    assert.equal(answered().length, 1);
    authority.giveControl();
    assert.equal(answered().length, 1, "told once");
    // No way around it: another setup and back, and nobody else
    assert.equal(use("Switch"), true);
    assert.equal(use("Dominant"), true);
    ownerCan(true, "there and back");
    for (const member of [ME, STRANGER, CO_OWNER]) {
        inner().onControlBack(person(member), member);
    }
    ownerCan(true, "nobody else");
    command(OWNER, "setOwnerLock", TALK, true);
    inner().onOnlyMe(person(OWNER), OWNER, true);
    strict.Data.strict = { since: 1, by: OWNER, name: "Owner", permanent: false };
    inner().onControlBack(person(OWNER), OWNER);
    ownerCan(false, "given back");
    assert.deepEqual([authority.OwnerOnly, rules.OwnerLocks, strict.State, core.isHeld()], [false, [], null, false]);
    assert.equal(strict.resetStatus().kind, "free");
});

test("an owner who had control keeps it when the player becomes Dominant", () => {
    start("Switch");
    assert.equal(use("Dominant"), true);
    ownerCan(true);
    assert.equal(authority.Data.ownerControl, OWNER);
    // With another owner that is over
    player().Ownership = { MemberNumber: 55, Name: "New", Stage: 0 };
    assert.equal(authority.isOwner(55), false);
    assert.equal(authority.OwnerLeftOut, true);
});

test("an owner who releases a Dominant in the game takes their rules along", () => {
    start("Switch");
    use("Dominant");
    ownerCan(true);
    command(OWNER, "setActive", TALK, true);
    rules.setRuleActive(SUMMON, true);
    // Only a hiccup of the connection
    const { Ownership } = player();
    player().Ownership = null;
    authority.tick();
    authority.tick();
    player().Ownership = Ownership;
    authority.tick();
    assert.equal(rules.ruleInEffect(TALK), true);
    ownerCan(true, "still theirs");
    player().Ownership = null;
    [1, 2, 3].forEach(() => { authority.tick(); });
    assert.equal(rules.Preset, "Dominant");
    assert.deepEqual([rules.ruleInEffect(TALK), rules.ruleInEffect(SUMMON)], [false, true], "their own rule stays");
    // The same owner again is a new start, and asked about like any other
    let asked = 0;
    authority.askAboutOwner = () => { asked++; return Promise.resolve(false); };
    player().Ownership = Ownership;
    authority.tick();
    assert.equal(asked, 1);
    ownerCan(false);
});

test("somebody Dominant can put anything on themselves, and nobody else can", async () => {
    start("Dominant");
    assert.equal(rules.canEdit(), true);
    rules.setRuleActive(TALK, true);
    assert.equal(rules.ruleInEffect(TALK), true);
    assert.equal(rules.applyRulePreset({ id: "doll" }, { member: ME, name: "Me" }), 0);
    assert.equal(rules.ActivePreset?.id, "doll");
    for (const member of [STRANGER, CO_OWNER, OWNER]) {
        assert.equal(command(member, "setActive", SUMMON, true).ok, false, String(member));
        assert.equal(command(member, "applyPreset", "", null).ok, false, String(member));
    }
    assert.equal(rules.applyRulePreset(null), 0);
    assert.equal(rules.ruleInEffect(TALK), true);
    rules.setRuleActive(TALK, false);
    // Strict mode is theirs to choose as well, and it holds
    assert.equal(strict.startRefusal(), null);
    strict.startMyself();
    assert.equal(rules.canEdit(), false);
    assert.equal(use("Switch"), false);
});

test("whoever a Dominant allows by hand gets in: by role, for one rule, or with their keys", async () => {
    const roles = modules.roles as Roles;
    start("Dominant");
    roles.Data.owners = [CO_OWNER];
    assert.equal(command(CO_OWNER, "setActive", TALK, true).ok, false, "a role alone is nothing");
    authority.setSetting("rules.edit.role", "Co-Owner");
    assert.equal(command(CO_OWNER, "setActive", TALK, true).ok, true);
    assert.equal(rules.ruleInEffect(TALK), true);
    assert.equal(command(STRANGER, "setActive", TALK, false).ok, false);
    // And they can get there: a permission is worth nothing without a look inside
    assert.deepEqual([CO_OWNER, STRANGER].map((member) => authority.hasPermission(member, "gui.view")), [true, false]);
    assert.equal(authority.hasPermission(CO_OWNER, "log.view"), false, "only that");

    start("Dominant");
    assert.equal(rules.ruleInEffect(TALK), false, "the setup closes everything again");
    roles.Data.customRoles = { custom1: { id: "custom1", name: "R", members: [STRANGER], grants: [`rules.edit:${SUMMON}`] } };
    assert.equal(command(STRANGER, "setActive", TALK, true).ok, false);
    assert.equal(command(STRANGER, "setActive", SUMMON, true).ok, true);
    start("Dominant");
    assert.equal(rules.ruleInEffect(SUMMON), true, "they are still allowed that one");
    roles.Data.customRoles = {};

    // Keys: only offered, never asked for
    authority.setSetting("gui.view.role", "Public");
    const asked = answering(true);
    await (authority as unknown as { onKeysAsk(s: Character, n: number): Promise<void> }).onKeysAsk(person(STRANGER), STRANGER);
    assert.deepEqual([asked.length, authority.KeyHolder], [0, null]);
    assert.ok(JSON.stringify(sent).includes("decide themselves who gets their keys"));
    assert.equal(authority.giveKeys(OWNER, "Owner"), false, "the owner gets control instead");
    assert.equal(authority.giveKeys(STRANGER, "S"), true);
    assert.equal(command(STRANGER, "setActive", TALK, true).ok, true);
    assert.equal(rules.ruleInEffect(TALK), true);
});

test("becoming Dominant switches off what others put on them, and nothing of their own", () => {
    player().Ownership = null;
    start("Switch");
    openToAll();
    rules.setRuleActive(TALK, true);
    rules.setRuleActive("speech.forbidShouting", true);
    assert.equal(command(STRANGER, "setActive", SUMMON, true).ok, true);
    core.setSetting("askPresets", false);
    assert.equal(command(STRANGER, "applyPreset", "", { id: "manners" }).ok, true);
    assert.notEqual(rules.ActivePreset, null);
    const mine = Object.keys(rules.ActivePreset!.rules).filter((id) => rules.peekRuleState(id).addedBy?.member === ME);
    assert.equal(use("Dominant"), true);
    assert.equal(rules.ActivePreset, null);
    assert.deepEqual(rules.Definitions.filter((d) => rules.peekRuleState(d.id).active).map((d) => d.id).sort(),
        [...new Set([TALK, "speech.forbidShouting", ...mine])].sort());
    // Gone is gone: the next setup does not bring it back
    use("Switch");
    assert.equal(rules.ruleInEffect(SUMMON), false);
});

test("rules from before 0.3.1 do not wake up in the Dominant setup, once and nowhere else", () => {
    for (const [setup, stays] of [["Dominant", false], ["Switch", true]] as const) {
        player().Ownership = null;
        start(setup);
        rules.applyRulePreset({ id: "doll" });
        rules.setRuleActive(TALK, true);
        delete rules.Data.ownInDominant;
        rules.Unload();
        rules.Load();
        assert.equal(rules.ruleInEffect(TALK), stays, setup);
        assert.equal(rules.ActivePreset?.id, stays ? "doll" : undefined, setup);
        rules.setRuleActive(TALK, true);
        rules.Unload();
        rules.Load();
        assert.equal(rules.ruleInEffect(TALK), true, `${setup}, the next time`);
        rules.applyRulePreset(null);
        rules.setRuleActive(TALK, false);
    }
});

test("somebody Dominant can play for rules, once their BCS knows how", () => {
    start("Dominant");
    const them = person(STRANGER);
    Object.assign(them, { IsPlayer: () => false });
    g.ChatRoomCharacter = [g.Player, them];
    const character = getChatroomCharacter(STRANGER)!;
    character.BCSData = { bets: { dominant: true } };
    (bets as unknown as { table: unknown }).table = null;
    Object.defineProperty(bets, "Other", { configurable: true, get: () => ({ member: STRANGER, name: "S" }) });
    const stake = (who: number) => bets.stakeRefusal({ kind: "rules", who });
    assert.equal(stake(ME), null);
    character.BCSVersion = "0.3.0";
    assert.match(stake(STRANGER)!, /once their BCS is updated to 0\.3\.1/);
    character.BCSVersion = "0.3.1";
    assert.equal(stake(STRANGER), null);
});

test("the owner cannot let go while a lost bet is open", () => {
    start("Switch");
    use("Dominant");
    bets.Data.debts = [{ id: "a", winner: STRANGER, winnerName: "S", text: "x", since: 1, until: null, items: [], rules: {} }];
    inner().onControlBack(person(OWNER), OWNER);
    assert.equal(authority.OwnerControls, true);
    assert.ok(answered().at(-1)!.includes("lost bet"));
    bets.Data.debts = [];
});

test("the owner can ask for control, and hears the answer", async () => {
    start("Dominant");
    const no = answering(false);
    await inner().onControlAsk(person(STRANGER), STRANGER);
    assert.equal(no.length, 0, "only the owner");
    await inner().onControlAsk(person(OWNER), OWNER);
    assert.match(no[0]!, /owns you in the game and asks for control.*without asking you.*Only they can give you the control back/s);
    ownerCan(false);
    assert.ok(answered().at(-1)!.includes("they said no"));
    core.Data.firstRun = false;
    (core as unknown as { saidNo: Map<number, number> }).saidNo.clear();
    const yes = answering(true);
    await inner().onControlAsk(person(OWNER), OWNER);
    ownerCan(true);
    await inner().onControlAsk(person(OWNER), OWNER);
    assert.equal(yes.length, 1, "they have it already");
});

test("a new owner is asked about once, and a no is a no", async () => {
    const asked: { text: string; withdrawn: AbortSignal; answer: (yes: boolean) => void }[] = [];
    authority.askAboutOwner = (text, withdrawn) => new Promise((resolve) => { asked.push({ text, withdrawn, answer: resolve }); });
    player().Ownership = null;
    start("Dominant");
    authority.tick();
    player().Ownership = { MemberNumber: OWNER, Name: "Owner", Stage: 0 };
    authority.tick();
    authority.tick();
    assert.equal(asked.length, 1);
    assert.match(asked[0]!.text, /Owner \(#1\) owns you in the game.*nobody controls your BCS.*give them control/s);
    ownerCan(false, "nothing before the answer");
    asked[0]!.answer(false);
    await settle();
    authority.tick();
    assert.equal(asked.length, 1);
    ownerCan(false);

    // The next owner is a new question, and it goes away with them
    player().Ownership = { MemberNumber: 55, Name: "New", Stage: 0 };
    authority.tick();
    assert.equal(asked.length, 2);
    player().Ownership = null;
    authority.tick();
    assert.equal(asked[1]!.withdrawn.aborted, true);
    asked[1]!.answer(true);
    await settle();
    player().Ownership = { MemberNumber: 55, Name: "New", Stage: 0 };
    assert.equal(authority.isOwner(55), false, "an answer that came too late");
    authority.tick();
    asked[2]!.answer(true);
    await settle();
    assert.equal(authority.isOwner(55), true);
});

test("whoever just chose Dominant with an owner is not asked right after", () => {
    let asked = 0;
    authority.askAboutOwner = () => { asked++; return Promise.resolve(false); };
    start("Dominant");
    authority.tick();
    assert.equal(asked, 0);
});

test("from before 0.2.0: an owner who put something on them stays in control, any other is asked about", async () => {
    let asked = 0;
    authority.askAboutOwner = () => { asked++; return Promise.resolve(false); };
    const old = (): void => {
        start("Dominant");
        delete authority.Data.ownerControl;
        delete authority.Data.ownerAsked;
    };
    old();
    command(OWNER, "setActive", TALK, true);
    authority.tick();
    assert.equal(asked, 0);
    ownerCan(true);

    old();
    rules.setRuleActive(TALK, false);
    rules.setRuleActive(TALK, true);
    authority.tick();
    await settle();
    assert.equal(asked, 1, "their own rule does not count");
    assert.equal(rules.ruleInEffect(TALK), true, "and stays");
    rules.setRuleActive(TALK, false);
    ownerCan(false);
});

test("the eternal collar and lost freedom give the owner control, everyone else notices nothing", () => {
    start("Dominant");
    (eternal as unknown as { putOn(wished: boolean, witness: string | null): void }).putOn(false, null);
    ownerCan(true);
    assert.equal(authority.Data.ownerControl, OWNER);
    eternal.Data.collar = null;
    start("Switch");
    const before = answered().length;
    authority.giveControl();
    assert.equal(authority.Data.ownerControl, null);
    assert.equal(answered().length, before);
});

test("starting over is not the quick way out of an owner's control", () => {
    start("Switch");
    assert.equal(strict.resetStatus().kind, "ask");
    player().Ownership = null;
    assert.equal(strict.resetStatus().kind, "free");
    player().Ownership = { MemberNumber: OWNER, Name: "Owner", Stage: 1 };
    start("Dominant");
    assert.equal(strict.resetStatus().kind, "free", "nobody controls them");
    core.Data.firstRun = true;
    assert.equal(strict.resetStatus().kind, "free", "nothing is set up yet");
});

test("Dominant is no way out while somebody has the keys", () => {
    player().Ownership = null;
    start("Switch");
    authority.giveKeys(STRANGER, "S");
    assert.match(core.setupRefusal("Dominant")!, /S has your keys/);
    assert.equal(core.setupRefusal("Submissive"), null);
    // Also not with an owner in control: they would stay, but so would whoever has the keys
    player().Ownership = { MemberNumber: OWNER, Name: "Owner", Stage: 1 };
    assert.match(core.setupRefusal("Dominant")!, /S has your keys/);
});

test("on the owner's side: what they see follows what the other one says", () => {
    const them = person(STRANGER);
    Object.assign(them, { Ownership: { MemberNumber: ME, Name: "Me", Stage: 1 }, IsPlayer: () => false });
    g.ChatRoomCharacter = [g.Player, them];
    const character = getChatroomCharacter(STRANGER)!;
    const said = (dominant: boolean, ownerControl: number | null): void => {
        character.BCSData = { bets: { dominant }, authority: { ownerControl, "rules.edit.role": "BC Owner", "gui.view.role": "BC Owner" } };
    };
    const seen = (): boolean[] => [authority.isOwnerOf(character), authority.leftOutBy(character), authority.gaveControl(character),
        authority.remoteHasPermission(character, "rules.edit"), authority.remoteHasPermission(character, "gui.view")];
    said(false, null);
    assert.deepEqual(seen(), [true, false, false, true, true], "any other setup");
    said(true, null);
    assert.deepEqual(seen(), [false, true, false, false, true], "Dominant");
    said(false, ME);
    assert.deepEqual(seen(), [true, false, true, true, true], "Dominant, and gave control");
    // Somebody they do not belong to, but whom they let change their rules
    (them as unknown as { Ownership: unknown }).Ownership = undefined;
    const looks = (role: string, only = false): boolean[] => {
        character.BCSData = { bets: { dominant: true }, authority: { "rules.edit.role": role, "gui.view.role": "BC Owner", ...(only ? { keys: { member: OWNER, name: "K", only: true } } : {}) } };
        return ["rules.edit", "gui.view"].map((id) => authority.remoteHasPermission(character, id));
    };
    assert.deepEqual(looks("BC Owner"), [false, false]);
    assert.deepEqual(looks("Public"), [true, true]);
    assert.deepEqual(looks("Public", true), [false, true], "they still may look while somebody else holds them");
});

test("the last page before a setup says who controls you", () => {
    const say = (id: SetupId, owner: Parameters<typeof describePlan>[2]): string => describePlan(setupById(id)!.plan, id === "Dominant", owner).join(" ");
    assert.match(say("Dominant", "none"), /Nobody can control you\. If someone collars you/);
    for (const owner of ["new", "left out"] as const) {
        assert.match(say("Dominant", owner), /not even your owner.*that others put on you go off. Your own stay/);
    }
    assert.match(say("Dominant", "in control"), /except your owner.*still apply to you/);
    assert.match(say("Switch", "left out"), /Your owner gets full control, and keeps it/);
    assert.doesNotMatch(say("Switch", "in control"), /gets full control/);
});

test("rules from others stay where they were while the owner has control of a Dominant", () => {
    openToAll();
    start("Switch");
    openToAll();
    assert.equal(command(STRANGER, "setActive", TALK, true).ok, true);
    use("Dominant");
    assert.equal(command(STRANGER, "setActive", TALK, false).ok, false, "the setup keeps everyone else out");
    assert.equal(rules.ruleInEffect(TALK), true);
});
