import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import type { TestContext } from "node:test";
import { RULE_DEFINITIONS } from "@/rules/index";
import { RULE_PRESETS, isBehind, presetChanges } from "@/system/rules/RulePresets";
import { RemoteRuleAccess } from "@/system/rules/RuleAccess";
import type { BCSCharacter } from "@/utils/BCSCharacter";
import { ME, OWNER, STRANGER, authority, command, g, hookResult, openToAll, person, rules, runHook } from "./world";

// Who still gets through to somebody in a preset, and what nothing gets through any more.

const KEYS = 5, GIVER = 7;
type Handler = { Priority: number; Callback: (data: object, sender: object, text: string) => unknown };

let told: { Type?: string; Target?: number; MemberNumber?: number; Content?: string; Message?: string }[];
beforeEach(() => {
    told = [];
    g.ServerPlayerIsInChatRoom = () => true;
    g.ServerSend = (_event: string, data: object) => { told.push(data); };
    g.ChatRoomMessageInvolvesPlayer = (data: { Dictionary?: { TargetCharacter?: number }[] }) => data.Dictionary?.some((d) => d.TargetCharacter === ME) === true;
    g.ChatRoomMessageMentionsCharacter = (_c: unknown, text: string) => /\bSub\b/.test(text);
    g.ChatRoomMapViewHasSuperPowers = () => false;
    openToAll();
});
/** Whether something somebody sends gets as far as the player's chat. */
function arrives(Sender: number, Type: string, Content = "hello", Dictionary: object[] = []): boolean {
    const sender = { MemberNumber: Sender, IsPlayer: () => Sender === ME };
    return !(g.ChatRoomMessageHandlers as Handler[]).some((h) => h.Callback({ Sender, Type, Content, Dictionary }, sender, Content) === true);
}
const other = (member: number) => ({ ...person(member), IsPlayer: () => false });
const beepArrives = (MemberNumber: number, BeepType?: string): boolean => runHook("ServerAccountBeep", [{ MemberNumber, BeepType, Message: "hi" }]);
const mayWhisper = (Target: number): boolean => runHook("ServerSend", ["ChatRoomChat", { Type: "Whisper", Content: "hi", Target }]);
const giveKeys = (): void => { authority.Data.keys = { member: KEYS, name: "Kay", only: false }; };
const noOwner = (): void => { (g.Player as { Ownership: unknown }).Ownership = null; };
const inCharge = (id: string): number[] => rules.inCharge(id).map((p) => p.member);
const of = (id: string): Record<string, Record<string, unknown>> => RULE_PRESETS.find((p) => p.id === id)!.rules;

test("owner, key holder and whoever put the preset on get through, and only as long as the preset is on", () => {
    giveKeys();
    assert.equal(command(GIVER, "applyPreset", "", { id: "complete" }).ok, true);
    assert.deepEqual(inCharge("speech.receiveWhispers"), [OWNER, KEYS, GIVER]);
    for (const member of [OWNER, KEYS, GIVER]) {
        assert.equal(arrives(member, "Whisper"), true, `whisper from ${member}`);
        assert.equal(mayWhisper(member), true, `whisper to ${member}`);
        assert.equal(beepArrives(member), true, `beep from ${member}`);
        assert.equal(runHook("ChatRoomFocusCharacter", [other(member)]), true, `click on ${member}`);
    }
    assert.equal(arrives(STRANGER, "Whisper"), false);
    assert.equal(mayWhisper(STRANGER), false);
    assert.equal(beepArrives(STRANGER), false);
    assert.equal(runHook("ChatRoomFocusCharacter", [other(STRANGER)]), false);
    // Another preset from somebody else: the first one is out
    assert.equal(command(STRANGER, "applyPreset", "", { id: "doll" }).ok, true);
    assert.deepEqual(inCharge("speech.forbidWhisper"), [OWNER, KEYS, STRANGER]);
    assert.equal(command(OWNER, "applyPreset", "", null).ok, true);
    assert.deepEqual(inCharge("speech.forbidWhisper"), [OWNER, KEYS]);
});

test("a rule of one's own is not handed to whoever put a preset on that has nothing to do with it", () => {
    command(GIVER, "applyPreset", "", { id: "manners" });
    assert.deepEqual(inCharge("speech.forbidWhisper"), [OWNER]);
});

test("putting the changes back does not change whose they are, and nobody is their own keeper", () => {
    noOwner();
    command(GIVER, "applyPreset", "", { id: "doll" });
    command(STRANGER, "applyPreset", "", { id: "doll" });
    assert.deepEqual(inCharge("speech.forbidWhisper"), [GIVER]);
    rules.applyRulePreset(null);
    rules.applyRulePreset({ id: "doll" }, { member: ME, name: "Sub" });
    assert.deepEqual(inCharge("speech.forbidWhisper"), []);
});

test("with nobody in charge the player is not cut off from everyone", () => {
    noOwner();
    rules.applyRulePreset({ id: "unheard" }, { member: ME, name: "Sub" });
    assert.equal(arrives(STRANGER, "Whisper"), true);
    assert.equal(beepArrives(STRANGER), true);
    rules.setRuleSetting("speech.receiveWhispers", "allowedMembers", [KEYS]);
    assert.equal(arrives(STRANGER, "Whisper"), false);
    assert.equal(arrives(KEYS, "Whisper"), true);
});

test("who does not get through hears it once in a while, but never about an order for BCS, and never in Unheard", (t: TestContext) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
    const answers = (): number => told.filter((d) => /does not get this/.test(d.Content ?? d.Message ?? "")).length;
    command(OWNER, "applyPreset", "", { id: "complete" });
    arrives(STRANGER, "Whisper", "!bcs help");
    assert.equal(answers(), 0);
    arrives(STRANGER, "Whisper");
    arrives(STRANGER, "Whisper");
    assert.equal(answers(), 1);
    assert.equal(told.at(-1)!.Target, STRANGER);
    beepArrives(STRANGER);
    beepArrives(STRANGER);
    assert.equal(answers(), 2);
    assert.equal(told.at(-1)!.MemberNumber, STRANGER);
    t.mock.timers.tick(11 * 60_000);
    arrives(STRANGER, "Whisper");
    assert.equal(answers(), 3);
    command(OWNER, "applyPreset", "", { id: "unheard" });
    t.mock.timers.tick(11 * 60_000);
    assert.equal(arrives(STRANGER, "Whisper"), false);
    assert.equal(beepArrives(STRANGER), false);
    assert.equal(answers(), 3, "nobody notices");
    assert.equal(beepArrives(STRANGER, "Leash"), true, "a leash is no beep");
});

test("Unheard: nothing of the room gets in but what is done to the player", () => {
    command(OWNER, "applyPreset", "", { id: "unheard" });
    for (const type of ["Chat", "Emote", "Action", "Activity", "ServerMessage"]) {
        assert.equal(arrives(STRANGER, type), false, type);
    }
    assert.equal(arrives(STRANGER, "Chat", "(are you there, Sub?)"), false, "not in brackets either");
    assert.equal(arrives(OWNER, "Chat"), false, "whoever is in charge has to whisper");
    assert.equal(arrives(OWNER, "Whisper"), true);
    assert.equal(arrives(STRANGER, "Activity", "strokes", [{ TargetCharacter: ME }]), true);
    assert.equal(arrives(STRANGER, "Emote", "strokes Sub's hair"), true);
    assert.equal(arrives(ME, "Action"), true, "their own");
    assert.equal(hookResult("ChatRoomMapViewGetSightRange", [], 1), 0);
    command(OWNER, "applyPreset", "", null);
    assert.equal(arrives(STRANGER, "Chat"), true);
    assert.equal((g.ChatRoomMessageHandlers as unknown[]).length, 0, "nothing stays behind");
});

test("Complete Submission sees and hears the room, and can do nothing", () => {
    command(OWNER, "applyPreset", "", { id: "complete" });
    assert.equal(arrives(STRANGER, "Chat"), true);
    for (const id of ["sensory.sound", "sensory.sight", "sensory.cutOff"]) {
        assert.equal(rules.peekRuleState(id).active, false, id);
    }
    assert.equal(rules.peekRuleState("control.activities").settings.allowSelf, false);
});

test("a Doll can wiggle and make sounds into the gag, and everybody else can do as they like with it", () => {
    command(OWNER, "applyPreset", "", { id: "doll" });
    const all = ["Wiggle", "MoanGag", "MasturbateHand", "Nod"].map((Name) => ({ Activity: { Name } }));
    const names = (self: boolean): string[] => hookResult("ActivityAllowedForGroup", [{ IsPlayer: () => self }, "ItemArms"], all).map((a) => a.Activity.Name);
    assert.deepEqual(names(true), ["Wiggle", "MoanGag"]);
    assert.equal(names(false).length, 4);
    rules.setRuleSetting("control.activities", "ownBody", "Only a wiggle");
    assert.deepEqual(names(true), ["Wiggle"]);
    rules.setRuleSetting("control.activities", "ownBody", "Small sounds and movements");
    assert.deepEqual(names(true), ["Wiggle", "MoanGag", "Nod"]);
    rules.setRuleSetting("control.activities", "ownBody", "All of them");
    assert.equal(names(true).length, 4);
    assert.equal(of("doll")["settings.itemPermission"]!.value, "Everyone, except blacklist");
    for (const id of ["settings.bodyMod", "settings.cosplayChange", "other.summon", "protect.breakup", "social.friendListChanges", "rooms.adminPowers"]) {
        assert.ok(of("doll")[id], id);
    }
});

test("whoever became a Doll in 0.3.0 gets the sounds back, once", () => {
    const old = (): void => {
        rules.setRuleSetting("control.activities", "ownBody", "Only a wiggle");
        (rules as unknown as { soundsForDolls(): void }).soundsForDolls();
    };
    const body = (): unknown => rules.peekRuleState("control.activities").settings.ownBody;
    command(OWNER, "applyPreset", "", { id: "doll" });
    rules.Data.dollSounds = false;
    old();
    assert.equal(body(), of("doll")["control.activities"]!.ownBody);
    old();
    assert.equal(body(), "Only a wiggle", "chosen afterwards, it stays");
    command(OWNER, "applyPreset", "", null);
    rules.setRuleActive("control.activities", true);
    rules.Data.dollSounds = false;
    old();
    assert.equal(body(), "Only a wiggle", "without the Doll it was chosen");
});

test("an admin's powers are gone, but the game may still open the room again", () => {
    rules.setRuleActive("rooms.adminPowers", true);
    const admin = (Action: string): boolean => runHook("ServerSend", ["ChatRoomAdmin", { MemberNumber: STRANGER, Action }]);
    for (const action of ["Kick", "Ban", "Move", "Promote", "Whitelist", "Update"]) {
        assert.equal(admin(action), false, action);
    }
    let sent = false;
    runHook("ChatRoomRecreate", [], () => { sent = admin("Update"); });
    assert.equal(sent, true);
    assert.equal(admin("Update"), false, "and only then");
    assert.equal(runHook("ServerSend", ["ChatRoomLeave", ""]), true);
});

test("whoever is in charge is understood when they whisper, however deaf the player is", () => {
    command(OWNER, "applyPreset", "", { id: "unheard" });
    const deafDuring = (Sender: number, Type: string): number => {
        let deaf = -1;
        runHook("ChatRoomMessage", [{ Sender, Type, Content: "hi" }], () => { deaf = hookResult("Player.GetDeafLevel", [], 4); });
        return deaf;
    };
    assert.equal(deafDuring(OWNER, "Whisper"), 0);
    assert.ok(deafDuring(OWNER, "Chat") >= 4);
    assert.ok(deafDuring(STRANGER, "Whisper") >= 4);
});

test("whoever is in charge can be added as a friend, so that their beeps arrive, and not be shut out", () => {
    Object.assign(g.Player as object, { FriendList: [], BlackList: [], GhostList: [], WhiteList: [] });
    const player = g.Player as { FriendList: number[]; BlackList: number[]; GhostList: number[] };
    command(GIVER, "applyPreset", "", { id: "doll" });
    const change = (list: number[], adding: boolean, member: number): boolean => runHook("ChatRoomListUpdate", [list, adding, member]);
    assert.equal(change(player.FriendList, true, GIVER), true);
    assert.equal(change(player.FriendList, true, STRANGER), false);
    assert.equal(change(player.FriendList, false, GIVER), false, "nor lost again");
    assert.equal(change(player.BlackList, true, GIVER), false);
    assert.equal(change(player.GhostList, true, GIVER), false);
    assert.equal(change(player.BlackList, true, STRANGER), true);
});

test("Immersive: any blindfold and closed eyes take all of the sight, and one to see through none", () => {
    const player = g.Player as { Effect: string[]; GameplaySettings: { SensDepChatLog: string } };
    player.Effect = [];
    player.GameplaySettings = { SensDepChatLog: "SensDepExtreme" };
    let expression = "";
    g.InventoryGet = () => ({ Property: { Expression: expression } });
    command(OWNER, "applyPreset", "", { id: "immersive" });
    const blind = (level: number): number => hookResult("Player.GetBlindLevel", [], level);
    assert.equal(blind(0), 0);
    player.Effect = ["BlindLight"];
    assert.equal(blind(1), 3);
    assert.equal(blind(0), 0, "crafted thin");
    player.GameplaySettings.SensDepChatLog = "SensDepLight";
    assert.equal(blind(1), 2);
    player.GameplaySettings.SensDepChatLog = "SensDepExtreme";
    player.Effect = [];
    expression = "Closed";
    assert.equal(blind(0), 3);
    command(OWNER, "applyPreset", "", { id: "doll" });
    assert.equal(blind(2), 2, "a Doll with closed eyes could not open them again");
});

test("the game's own shortcuts are off and come back as they were", (t: TestContext) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    g.ServerAccountUpdate = { QueueData: () => {} };
    const player = g.Player as { RestrictionSettings: Record<string, boolean> };
    player.RestrictionSettings = { BypassStruggle: true, SlowImmunity: false, BypassNPCPunishments: false, NoSpeechGarble: true };
    rules.setRuleActive("settings.noBypass", true);
    t.mock.timers.tick(3000);
    assert.deepEqual(Object.values(player.RestrictionSettings), [false, false, false, false]);
    rules.setRuleActive("settings.noBypass", false);
    t.mock.timers.tick(3000);
    assert.deepEqual(player.RestrictionSettings, { BypassStruggle: true, SlowImmunity: false, BypassNPCPunishments: false, NoSpeechGarble: true });
});

test("the room hears about a changed item permission, and about it going back", (t: TestContext) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const sent: Record<string, unknown>[] = [];
    g.ServerAccountUpdate = { QueueData: (data: Record<string, unknown>) => { sent.push(data); } };
    const player = g.Player as { AllowedInteractions: number };
    player.AllowedInteractions = 3;
    rules.setRuleActive("settings.itemPermission", true);
    t.mock.timers.tick(3000);
    // The server passes it on to the others under the old name only
    assert.deepEqual([sent.at(-1)?.ItemPermission, sent.at(-1)?.AllowedInteractions], [0, 0]);
    rules.setRuleActive("settings.itemPermission", false);
    t.mock.timers.tick(3000);
    assert.deepEqual([sent.at(-1)?.ItemPermission, sent.at(-1)?.AllowedInteractions], [3, 3]);
});

test(".antiblind: not while the rule is on, and off if it was on already", (t: TestContext) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    // BCX: the command flips it, and while it is on nobody below is asked how blind the player is
    let antiblind = true;
    const input = { value: "half a sentence" };
    const real = g.document;
    g.document = { ...(real as object), getElementById: (id: string) => (id === "InputChat" ? input : null) };
    g.bcx = {};
    g.ChatRoomSendChat = () => runHook("ChatRoomSendChat", [], () => { if (input.value === ".antiblind") { antiblind = !antiblind; } });
    (g.Player as { GetBlindLevel: unknown }).GetBlindLevel = () => (antiblind ? 0 : hookResult("Player.GetBlindLevel", [], 3));
    t.after(() => { g.document = real; delete g.bcx; });
    rules.setRuleActive("sensory.antiblind", true);
    t.mock.timers.tick(3000);
    assert.equal(antiblind, false);
    assert.equal(input.value, "half a sentence", "what the player was writing stays");
    input.value = ".antiblind";
    (g.ChatRoomSendChat as () => void)();
    assert.equal(antiblind, false);
    assert.equal(input.value, "");
    rules.setRuleActive("sensory.antiblind", false);
    input.value = ".antiblind";
    (g.ChatRoomSendChat as () => void)();
    assert.equal(antiblind, true);
});

test("somebody who was in Complete Submission before the update keeps what they had until it is put on again", () => {
    command(GIVER, "applyPreset", "", { id: "complete" });
    // As 0.2.2 left it: blind and deaf by rule, and none of the new rules
    for (const id of ["sensory.sound", "sensory.sight"]) {
        rules.setRuleActive(id, true);
    }
    const added = ["speech.receiveWhispers", "social.receiveBeeps", "rooms.adminPowers", "sensory.antiblind"];
    added.forEach((id) => rules.setRuleActive(id, false));
    delete rules.Data.presetBy;
    rules.Load();
    assert.equal(rules.PresetIsOld, true);
    assert.equal(rules.peekRuleState("sensory.sight").active, true);
    added.forEach((id) => assert.equal(rules.peekRuleState(id).active, false, id));
    assert.deepEqual(inCharge("speech.forbidWhisper"), [OWNER, GIVER], "the rules remember who it was");
    command(OWNER, "applyPreset", "", { id: "complete" });
    assert.equal(rules.PresetIsOld, false);
    assert.equal(rules.peekRuleState("sensory.sight").active, false, "Complete Submission sees again");
    assert.deepEqual(presetChanges(RULE_PRESETS.find((p) => p.id === "complete")!, (id) => rules.peekRuleState(id)), []);

    for (const id of ["sensory.sound", "sensory.sight"]) {
        rules.setRuleActive(id, true);
    }
    delete rules.Data.presetBy;
    command(OWNER, "applyPreset", "", null);
    assert.equal(rules.peekRuleState("sensory.sight").active, false, "and nobody stays blind when an old one ends");
});

test("every rule that spares whoever is in charge says so", () => {
    for (const id of ["speech.forbidWhisper", "speech.receiveWhispers", "social.forbidBeeps", "social.forbidBeepMessages", "social.receiveBeeps",
        "control.touchOthers", "control.profiles", "control.leash", "other.summon"]) {
        assert.ok(RULE_DEFINITIONS.find((d) => d.id === id)?.inCharge, id);
    }
});

test("the same shows in the window of whoever looks at them", () => {
    const on = Object.fromEntries(Object.keys(of("doll")).map((id) => [id, { active: true, enforce: true, settings: {} }]));
    const look = (version: string, data: object): RemoteRuleAccess => new RemoteRuleAccess(rules, authority, {
        MemberNumber: 50, BCSVersion: version, Character: { Ownership: { MemberNumber: ME, Name: "Sub" } },
        BCSData: { authority: { keys: { member: KEYS, name: "Kay" } }, rules: { rules: on, preset: { id: "doll" }, ...data } },
    } as unknown as BCSCharacter);
    const now = look("0.3.0", { presetBy: { member: GIVER, name: "Gia" } });
    assert.deepEqual(now.inCharge("speech.forbidWhisper").map((p) => [p.member, p.as]), [[ME, "owner"], [KEYS, "keys"], [GIVER, "preset"]]);
    assert.deepEqual(now.inCharge("control.leash").map((p) => p.member), [ME, KEYS], "no rule of the Doll");
    assert.equal(now.presetIsOld(), false);
    assert.equal(look("0.3.0", {}).presetIsOld(), true);
    assert.equal(look("0.2.2", {}).presetIsOld(), false, "their BCS does not have the new version yet");
    assert.equal(look("0.2.2", {}).oldPresets(), "0.2.2");
    assert.deepEqual(look("0.2.2", {}).inCharge("speech.forbidWhisper"), [], "and it spares nobody but the owner");
    assert.equal(now.oldPresets(), null);
    assert.deepEqual([...["doll", "manners"].map((id) => isBehind(RULE_PRESETS.find((p) => p.id === id)!, "0.2.2")), isBehind(now.preset(), "0.3.0")], [true, false, false]);
});
