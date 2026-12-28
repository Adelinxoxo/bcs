import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import type { TestContext } from "node:test";
import { OWNER, command, g, rules, runHook } from "./world";
import type { RuleStateData } from "@/system/rules/RuleTypes";

// Who is completely blind must not be able to tell who is in the room.

const SENS = "settings.sensdep";
type Senses = { GameplaySettings: { SensDepChatLog: string }; ImmersionSettings: { BlindAdjacent: boolean }; GetBlindLevel(): number; GetDeafLevel(): number };
let me: Senses;
let looked: number;

beforeEach(() => {
    looked = 0;
    me = g.Player as Senses;
    Object.assign(me, { GameplaySettings: { SensDepChatLog: "Normal" }, ImmersionSettings: { BlindAdjacent: false }, GetBlindLevel: () => 3, GetDeafLevel: () => 4 });
    g.ServerPlayerIsInChatRoom = () => true;
    g.ServerAccountUpdate = { QueueData: () => {} };
    g.ChatRoomRefreshChatSettings = () => { looked++; };
});
/** What the game goes by while it works out whom to show. */
function adjacent(): boolean {
    let during = false;
    runHook("ChatRoomUpdateDisplay", [], () => { during = me.ImmersionSettings.BlindAdjacent; });
    return during;
}
const value = (id: string): unknown => rules.peekRuleState(id).settings.value;

test("the harshest presets blind completely, the milder ones as before", () => {
    for (const [id, wanted] of [["complete", "Total"], ["unheard", "Total"], ["immersive", "Heavy"]] as const) {
        command(OWNER, "applyPreset", "", { id });
        assert.equal(value(SENS), wanted, id);
    }
});

test("\"Hide non-adjacent players\" never shows the neighbours to somebody who sees nothing", () => {
    command(OWNER, "setActive", "settings.hideNonAdjacent", true);
    me.ImmersionSettings.BlindAdjacent = true;
    assert.equal(adjacent(), false);
    assert.equal(me.ImmersionSettings.BlindAdjacent, true, "the setting itself stays");
    me.GetBlindLevel = () => 2;
    assert.equal(adjacent(), true, "for the partly blind it does its work");
    assert.throws(() => { me.GetBlindLevel = () => 3; runHook("ChatRoomUpdateDisplay", [], () => { throw new Error("the game fails"); }); });
    assert.equal(me.ImmersionSettings.BlindAdjacent, true);
});

test("the chat looks again who may be seen coming and going when the senses change", (t: TestContext) => {
    t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
    command(OWNER, "setActive", "sensory.sight", true);
    t.mock.timers.tick(1000);
    assert.equal(looked, 1);
    t.mock.timers.tick(5000);
    assert.equal(looked, 1, "only when something changed");
    me.GetBlindLevel = () => 0;
    t.mock.timers.tick(1000);
    assert.equal(looked, 2);
    me.GetBlindLevel = () => 3;
    command(OWNER, "setActive", "sensory.sight", false);
    assert.equal(looked, 3, "also when the rule ends");
});

test("whoever is in Unheard already gets the new blindness once, and later changes are left alone", () => {
    const old = (id: string): void => {
        command(OWNER, "applyPreset", "", { id });
        command(OWNER, "setSetting", SENS, "Heavy", "value");
        rules.Data.totalBlind = false;
        rules.Load();
    };
    old("unheard");
    assert.equal(value(SENS), "Total");
    command(OWNER, "setSetting", SENS, "Heavy", "value");
    rules.Load();
    assert.equal(value(SENS), "Heavy", "the owner's own choice");
    old("immersive");
    assert.equal(value(SENS), "Heavy");
    assert.equal((rules.peekRuleState(SENS) as RuleStateData).active, true);
});
