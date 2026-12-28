import assert from "node:assert/strict";
import { test } from "node:test";
import { scanBCXMigration, applyMigration } from "@/system/migration/BCXMigration";
import { rules } from "./world";

/** What BCX holds for each rule, and what has to come out in BCS. */
const CASES: [string, Record<string, unknown>, string, Record<string, unknown>][] = [
    ["alt_restrict_hearing", { deafeningStrength: "heavy" }, "sensory.sound", { strength: "Heavy" }],
    ["alt_restrict_sight", { blindnessStrength: "medium" }, "sensory.sight", { strength: "Medium" }],
    ["alt_control_orgasms", { orgasmHandling: "ruined" }, "body.controlOrgasms", { mode: "Ruined" }],
    ["alt_restrict_leashability", { minimumRole: 3 }, "control.leash", { minimumRole: "Lover" }],
    ["alt_set_nickname", { nickname: "Pet", restore: true }, "control.nickname", { nickname: "Pet" }],
    ["block_restrict_allowed_poses", { poseButtons: ["Kneel"] }, "body.forbiddenPoses", { poses: ["Kneel"] }],
    ["block_entering_rooms", { roomList: ["Home"] }, "rooms.entry", { allowedRooms: ["Home"] }],
    ["block_freeing_self", { allowEasyItemsToggle: true, blockSwappingToggle: false }, "items.freeingSelf", { allowEasy: true }],
    ["block_tying_others", { onlyMoreDominantsToggle: false }, "items.tyingOthers", { onlyDominants: false }],
    ["speech_restrict_beep_receive", { whitelistedMemberNumbers: [7], autoreplyText: "", onlyWhenBound: false }, "social.receiveBeeps", { allowedMembers: [7], answer: false }],
    ["farewell_on_slow_leave", { greetingSentence: "Bye" }, "social.farewell", { farewell: "Bye" }],
    ["speech_mandatory_words", { mandatoryWords: ["miss"], affectWhispers: true }, "speech.mandatoryWords", { words: ["miss"], includeWhispers: true }],
    ["setting_item_permission", { value: "whitelist", restore: true }, "settings.itemPermission", { value: "Owner, Lovers and whitelist only", restore: true }],
];

const api = (held: Record<string, unknown>): BCX_ModAPI =>
    ({ getRuleState: (id: string) => (held[id] ? { condition: held[id] } : null), getCurseInfo: () => null }) as unknown as BCX_ModAPI;

test("settings of BCX rules come along", () => {
    const held = Object.fromEntries(CASES.map(([id, customData]) => [id, { active: true, data: { customData } }]));
    const plan = scanBCXMigration(rules, undefined, api(held));
    assert.equal(plan.rules.length, CASES.length);
    applyMigration(rules, undefined, plan.rules, []);
    for (const [bcxId, , id, wanted] of CASES) {
        assert.equal(plan.rules.find((r) => r.bcxId === bcxId)?.review, false, bcxId);
        for (const [name, value] of Object.entries(wanted)) {
            assert.deepEqual(rules.peekRuleState(id).settings[name], value, `${id} ${name}`);
        }
    }
});

test("what ours cannot do is pointed out", () => {
    const plan = scanBCXMigration(rules, undefined, api({
        block_freeing_self: { active: true, data: { customData: { allowEasyItemsToggle: false, blockSwappingToggle: true } } },
        speech_restrict_whisper_receive: { active: true, data: { customData: { minimumPermittedRole: 5, autoreplyText: "No." } } },
        speech_ban_words: { active: true, requirements: { orLogic: true, room: { type: "public" } }, data: { customData: { bannedWords: ["no"] } } },
    }));
    assert.deepEqual(plan.rules.map((r) => r.review), [true, true, true]);
});
