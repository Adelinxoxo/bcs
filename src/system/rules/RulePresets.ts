import type { RuleDefinition, RuleStateData } from "@/system/rules/RuleTypes";
import { UNHEARD } from "@/system/rules/RuleTypes";
import { settingFits } from "@/system/gui/Settings";
import { BCSVersionCompare, parseBCSVersion } from "@/utils/Version";

/**
 * Rule presets: one click switches a ready-made set of rules on. Rules that
 * are not in the preset are left alone, except those a previous preset
 * brought along. Afterwards every rule can still be changed on its own; the
 * window shows how many differ, and one click puts them back.
 */

/** Rule id -> the settings the preset cares about (others stay as they are). */
export type PresetRules = Record<string, Record<string, unknown>>;

export interface RulePreset {
    /** Built-in id, or "own" for one somebody saved */
    id: string;
    name: string;
    /** The preset in a few words, for its button */
    tagline: string;
    /** The version of BCS that brought it; none for those that were always there */
    since?: string;
    description: string;
    rules: PresetRules;
}

/** What is stored on the wearer: a saved preset travels whole, a built-in one by id. */
export interface ActivePreset {
    id: string;
    name?: string;
    rules?: PresetRules;
}

/**
 * What is on the body counts in full, with no setting and no cheat to soften it. "Total", because with
 * "Heavy" the blind still notice who is there: everyone keeps their place and the icons above their head.
 */
const REAL: PresetRules = {
    "settings.sensdep": { value: "Total" },
    "sensory.fullBlindfold": {},
    "settings.hideMessages": { value: "Hidden while deaf and blind" },
    "settings.ungarbled": { value: "Hidden" },
    "settings.blindExamine": { value: "Not while blind" },
    "settings.hideNonAdjacent": { value: "Hidden while blind" },
    "settings.blindRoomGarbling": { value: "Garbled while blind" },
    "settings.tintEffects": { value: "Tints allowed" },
    "settings.blurEffects": { value: "Blur allowed" },
    "settings.upsideDownView": { value: "View flips" },
    "settings.arousalStutter": { value: "Aroused & vibrated" },
    "settings.plugVibeEvents": { value: "Events enabled" },
    "settings.noBypass": { value: "Nothing is skipped" },
    "sensory.antiblind": {},
};

/** Edged, and no switching the meter off to get around it. Whoever plays without a meter keeps it that way. */
const EDGED: PresetRules = {
    "body.controlOrgasms": { mode: "Edged" },
    "settings.arousalMeter": { value: "Keep as it is" },
};

/** Restraints stay on: no way out by hand, key, lockpick, maid or relog. */
const HELPLESS: PresetRules = {
    "items.tyingSelf": {},
    "items.freeingSelf": { allowEasy: false },
    "items.wardrobeSelf": {},
    "locks.remotesSelf": {},
    "locks.keysSelf": {},
    "locks.pickSelf": {},
    "locks.lockSelf": {},
    "settings.lockpickingSelf": { value: "Locks cannot be picked" },
    "settings.relogKeepsRestraints": { value: "Restraints kept" },
    "settings.spRooms": { value: "Blocked while restrained" },
    "rooms.maidRescue": {},
    "rooms.clubSlave": {},
    "control.difficulty": {},
    "settings.noBypass": { value: "Nothing is skipped" },
};

/** Hands off others: no items, no keys, no remotes, no clothes. */
const HANDS_OFF: PresetRules = {
    "items.tyingOthers": { onlyDominants: false },
    "items.freeingOthers": { allowEasy: false },
    "items.wardrobeOthers": {},
    "locks.remotesOthers": {},
    "locks.keysOthers": {},
    "locks.pickOthers": {},
    "locks.lockOthers": {},
};

const RELATIONS: PresetRules = {
    "protect.ownerChanges": {},
    "protect.newLovers": {},
    "protect.newSubs": {},
    "protect.blacklist": {},
    "protect.whitelist": {},
};

/** What a Doll can still do. In 0.3.0 it could only wiggle. */
export const DOLL_BODY = "A wiggle and sounds into the gag";

const DOLL: PresetRules = {
    ...HELPLESS,
    ...HANDS_OFF,
    ...REAL,
    // Silent, except towards whoever is in charge of them: the rules leave that open by themselves
    "speech.forbidTalking": {},
    "speech.forbidOOC": {},
    "speech.forbidEmotes": {},
    "speech.forbidWhisper": { allowLover: false },
    "social.forbidBeeps": {},
    "social.forbidBeepMessages": { allowPlainBeeps: false },
    "control.commands": { blockAll: true },
    "sensory.hearingWhitelist": { inCharge: true, whispersOnly: true },
    "control.activities": { allowSelf: true, ownBody: DOLL_BODY },
    "control.touchOthers": {},
    "control.profiles": {},
    // Stays exactly as it was put down
    "body.forbidPoses": {},
    "body.frozenFace": {},
    "control.emoticon": {},
    "control.profile": {},
    "control.nickname": {},
    // At the mercy of the room: anyone may use items on them and dress them up, ears and tail included
    "settings.itemPermission": { value: "Everyone, except blacklist" },
    "settings.bodyMod": { value: "Full appearance access" },
    "settings.cosplayChange": { value: "Cosplay items changeable" },
    "settings.vibeModes": { value: "Advanced modes allowed" },
    "other.summon": {},
    "control.roomButtons": {},
    "control.mapMovement": {},
    "chat.forbidLeaving": {},
    "rooms.create": {},
    "rooms.adminUI": {},
    "rooms.adminPowers": {},
    "settings.roomRejoin": { value: "Returns to the room" },
    "settings.leashedRoomChange": { value: "Dragging allowed" },
    "settings.safeword": { value: "Safeword disabled" },
    ...EDGED,
    // Nobody is won, lost or shut out
    ...RELATIONS,
    "social.friendListChanges": { blockAdding: true, blockRemoving: true },
    "protect.breakup": {},
    "protect.disowning": {},
};

/** What a pet can say. Repeats and long ones count too: "Woof woof", "Meooow". */
const PET_SOUNDS = ["Woof", "Arf", "Bark", "Ruff", "Yip", "Awoo", "Grr", "Whine", "Whimper", "Meow", "Mew", "Mrow", "Nya", "Purr", "Hiss",
    "Oink", "Moo", "Neigh", "Baa", "Squeak", "Chirp"];

/** Paws: nothing that takes fingers, on themselves or on others. */
const PET: PresetRules = {
    ...HELPLESS,
    ...HANDS_OFF,
    "speech.restrainedSpeech": { phrases: PET_SOUNDS },
    // No words in a beep either, but one without any still calls for attention
    "social.forbidBeepMessages": { allowPlainBeeps: true },
    "body.forcedPosition": { fullPose: "All fours" },
    // Whoever has them can give them other ears or another tail
    "settings.cosplayChange": { value: "Cosplay items changeable" },
    "other.summon": {},
    "settings.leashedRoomChange": { value: "Dragging allowed" },
};

const MANNERS: PresetRules = {
    "speech.mandatoryWords": {
        words: ["Miss", "Mistress", "Ma'am", "Lady", "Goddess", "Sir", "Master", "Lord", "Owner", "please", "thank you", "sorry"],
        includeWhispers: false,
    },
    "speech.forbidShouting": {},
    "social.greetRoom": {},
    "social.farewell": {},
    "items.tyingOthers": { onlyDominants: true },
    "items.freeingSelf": { allowEasy: true },
    "locks.keysSelf": {},
    "locks.pickSelf": {},
    "rooms.maidRescue": {},
    "rooms.clubSlave": {},
    "settings.relogKeepsRestraints": { value: "Restraints kept" },
    "settings.leashedRoomChange": { value: "Dragging allowed" },
};

/** Nothing left to do. They see and hear it all, unless somebody blindfolds them. */
const COMPLETE: PresetRules = {
    ...DOLL,
    "control.activities": { allowSelf: false },
    // Theirs to be used by, not everyone's
    "settings.itemPermission": { value: "Keep as it is" },
    "speech.receiveWhispers": { answer: true },
    "social.receiveBeeps": { answer: true },
    "protect.hardcore": {},
};

/** Only there. Nothing gets in, except from whoever is in charge of them, and nobody hears about it. */
const NOTHING: PresetRules = {
    ...COMPLETE,
    "sensory.sound": { strength: "Heavy" },
    "sensory.sight": { strength: "Heavy" },
    "sensory.cutOff": {},
    "speech.receiveWhispers": { answer: false },
    "social.receiveBeeps": { answer: false },
    [UNHEARD]: {},
};

/**
 * Rules a preset had until 0.2.2 and not any more. Whoever was put in it back then still has them on:
 * they go when that preset ends or is put on again.
 */
export const ONCE_PART: Record<string, readonly string[] | undefined> = {
    complete: ["sensory.sound", "sensory.sight"],
};

/** From the mildest to the harshest. */
export const RULE_PRESETS: readonly RulePreset[] = [
    {
        id: "immersive",
        name: "Immersive",
        tagline: "Restraints are real",
        description: "Play as normal, but everything you wear is real. With a blindfold on or your eyes closed you see nothing "
            + "at all, not even who is there, and no setting or cheat gets around it. No OOC while gagged, no wardrobe while restrained (a collar "
            + "alone is fine), no maid to the rescue. You can be led away on a leash, and nothing falls off in a relog.",
        rules: {
            "speech.gaggedOOC": {},
            "items.wardrobeRestrained": {},
            ...REAL,
            // Not in the others: their face is frozen, so they could never open them again
            "sensory.fullClosedEyes": {},
            "settings.relogKeepsRestraints": { value: "Restraints kept" },
            "settings.leashedRoomChange": { value: "Dragging allowed" },
            "settings.roomRejoin": { value: "Returns to the room" },
            "settings.spRooms": { value: "Blocked while restrained" },
            "rooms.adminUI": {},
            "rooms.maidRescue": {},
            "rooms.clubSlave": {},
        },
    },
    {
        id: "manners",
        name: "Good manners",
        tagline: "Polite and well-behaved",
        since: "0.2.0",
        description: "Free to talk, but properly. Every sentence needs a word like Miss, Sir, please or thank you, and there is "
            + "no shouting. Says hello and goodbye, never ties up anyone more dominant, and stays in the restraints "
            + "they are put in.",
        rules: MANNERS,
    },
    {
        id: "owned",
        name: "Owner's property",
        tagline: "Free to play, but owned",
        description: "Free to talk and play, but clearly someone's. Comes when summoned, can be leashed along, keeps "
            + "their hands off their own restraints, clothes, name, profile and relationships, and only gets to the edge.",
        rules: {
            ...HELPLESS,
            ...RELATIONS,
            "other.summon": {},
            "control.leash": { minimumRole: "Co-Owner" },
            "control.profile": {},
            "control.nickname": {},
            "settings.leashedRoomChange": { value: "Dragging allowed" },
            ...EDGED,
        },
    },
    {
        id: "pet",
        name: "Pet",
        tagline: "On all fours, no words",
        since: "0.2.0",
        description: "Paws instead of hands. Stays on all fours and can only make animal sounds, like woof, meow or purr. "
            + "Cannot use items, keys or remotes on anyone, or change any clothes, but others can swap their ears and tail. "
            + "Emotes, activities and OOC in (brackets) still work, and they come when summoned.",
        rules: PET,
    },
    {
        id: "doll",
        name: "Doll",
        tagline: "A toy for the whole room",
        description: "A toy that was put down, at the mercy of the whole room. Everyone who is not on their blacklist can use "
            + "items on them and dress them up, down to body, ears and tail. They stay the way they were put: no talking, no "
            + "OOC, no emotes, no touching anyone, pose and face frozen. All they can do is wiggle, and moan or whimper into a gag. They come when summoned, "
            + "are kept on the edge, and can't change their friends or lovers. Whispers and beeps only go to whoever is in "
            + "charge of them. Turns the game's safeword off.",
        rules: DOLL,
    },
    {
        id: "complete",
        name: "Complete Submission",
        tagline: "Helpless, but wide awake",
        description: "They can't do anything at all, not even wiggle, but they see and hear everything that happens to them, "
            + "unless somebody blindfolds them. Who may use items on them stays as it is. Only whoever is in charge of them "
            + "can whisper or beep to them and get an answer. Every relationship is sealed. Turns the game's safeword off.",
        rules: COMPLETE,
    },
    {
        id: "unheard",
        name: "Unheard",
        tagline: "Nothing left but existing",
        description: "They only exist. Everything from Complete Submission, and on top of it they are blind and deaf to the room: "
            + "they don't know who is there or what is said, and only feel what is done to them. The one thing that gets "
            + "through is a whisper or a beep from whoever is in charge of them. Nobody notices when they try to talk or "
            + "struggle, only cheating, like resetting BCS, is told to the room. Turns the game's safeword off.",
        rules: NOTHING,
    },
];

/** Presets that got more rules in 0.3.0. Nobody who is in one of them gets those without a new yes. */
const GREW = ["immersive", "owned", "pet", "doll", "complete", "unheard"];
const GREW_IN = parseBCSVersion("0.3.0")!;

/** Whether somebody's BCS still has the old presets (`version` is theirs). */
export function hasOldPresets(version: string | null | undefined): boolean {
    const theirs = parseBCSVersion(version ?? "");
    return theirs !== null && BCSVersionCompare(theirs, GREW_IN) < 0;
}

/** Whether that BCS puts on an older version of this preset than the one here. */
export function isBehind(preset: RulePreset | null, version: string | null | undefined): boolean {
    return preset !== null && GREW.includes(preset.id) && hasOldPresets(version);
}

/** Whether a preset was put on before it got its new rules. Who put it on is written down since then. */
export function presetIsOld(preset: RulePreset | null, presetBy: unknown): boolean {
    return preset !== null && presetBy === undefined && GREW.includes(preset.id);
}

export const OWN_PRESET = "own";
export const MAX_OWN_PRESETS = 20;
const MAX_NAME = 40;
const MAX_RULES = 150;

const SAFEWORD = "settings.safeword";
export const SAFEWORD_OFF = "It turns the game's safeword off.";
/** The one thing somebody has to know about a preset nobody described. */
const warning = (rules: PresetRules): string => (rules[SAFEWORD] && rules[SAFEWORD].value !== "Safeword allowed" ? SAFEWORD_OFF : "");

const ruleCount = (rules: PresetRules): string => {
    const count = Object.keys(rules).length;
    return `${count} rule${count === 1 ? "" : "s"}`;
};

export function cleanPresetName(raw: unknown): string {
    // eslint-disable-next-line no-control-regex
    const name = typeof raw === "string" ? raw.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, MAX_NAME) : "";
    return name || "My preset";
}

/** How a name counts when somebody whispers it. */
export const plainName = (text: string): string => text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export const sameRules = (a: PresetRules, b: PresetRules): boolean => Object.keys(a).length === Object.keys(b).length
    && Object.entries(a).every(([id, settings]) => JSON.stringify(settings) === JSON.stringify(b[id]));

/** Turns stored or received preset data into a usable preset; null when there is none or it is broken. */
export function resolvePreset(raw: unknown, knows: (ruleId: string) => boolean): RulePreset | null {
    if (typeof raw !== "object" || raw === null) {
        return null;
    }
    const data = raw as Partial<ActivePreset>;
    if (data.id !== OWN_PRESET) {
        return RULE_PRESETS.find((preset) => preset.id === data.id) ?? null;
    }
    if (typeof data.rules !== "object" || data.rules === null) {
        return null;
    }
    // One of ours that came with all its rules, because BCS was too old for it back then
    const ours = RULE_PRESETS.find((preset) => preset.since !== undefined && preset.name === data.name && sameRules(preset.rules, data.rules!));
    if (ours) {
        return ours;
    }
    const rules: PresetRules = {};
    for (const [id, settings] of Object.entries(data.rules).slice(0, MAX_RULES)) {
        if (knows(id) && typeof settings === "object" && settings !== null && !Array.isArray(settings)) {
            rules[id] = settings;
        }
    }
    return Object.keys(rules).length === 0
        ? null
        : { id: OWN_PRESET, name: cleanPresetName(data.name), tagline: ruleCount(rules), description: warning(rules), rules };
}

/**
 * The form a preset is stored and sent in. For somebody whose BCS is too old to know it (`version` is theirs),
 * its rules go along, like those of a preset the player made themselves.
 */
export function presetPayload(preset: RulePreset, version?: string | null): ActivePreset {
    const theirs = parseBCSVersion(version ?? ""), since = parseBCSVersion(preset.since ?? "");
    return preset.id === OWN_PRESET || (theirs !== null && since !== null && BCSVersionCompare(theirs, since) < 0)
        ? { id: OWN_PRESET, name: preset.name, rules: preset.rules } : { id: preset.id };
}

/** Ids of the preset's rules that are not (or no longer) the way the preset sets them. */
export function presetChanges(preset: RulePreset, state: (ruleId: string) => RuleStateData): string[] {
    return Object.entries(preset.rules).filter(([id, settings]) => {
        const current = state(id);
        return !current.active || !current.enforce
            || Object.entries(settings).some(([name, value]) => JSON.stringify(current.settings[name]) !== JSON.stringify(value));
    }).map(([id]) => id);
}

/** Saves the rules that are on right now as a preset. Lists of people stay out: they belong to this wearer. */
export function snapshotPreset(
    name: string,
    definitions: readonly RuleDefinition[],
    state: (ruleId: string) => RuleStateData,
): RulePreset {
    const rules: PresetRules = {};
    for (const definition of definitions) {
        const current = state(definition.id);
        if (current.active) {
            rules[definition.id] = JSON.parse(JSON.stringify(Object.fromEntries((definition.settings ?? [])
                .filter((setting) => setting.type !== "members" && current.settings[setting.name] !== undefined)
                .map((setting) => [setting.name, current.settings[setting.name]])))) as Record<string, unknown>;
        }
    }
    return { id: OWN_PRESET, name: cleanPresetName(name), tagline: ruleCount(rules), description: warning(rules), rules };
}

/** A preset the way it is given to somebody else. */
export interface SharedPreset {
    name: string;
    rules: PresetRules;
}

/** What is set as it always is stays out: that keeps the code short enough for one chat message. */
export function sharePreset(preset: RulePreset, definitions: readonly RuleDefinition[]): SharedPreset {
    const rules: PresetRules = {};
    for (const [id, settings] of Object.entries(preset.rules)) {
        const own = definitions.find((d) => d.id === id)?.settings ?? [];
        rules[id] = Object.fromEntries(Object.entries(settings).filter(([name, value]) => {
            const setting = own.find((s) => s.name === name);
            return setting !== undefined && setting.type !== "members" && JSON.stringify(value) !== JSON.stringify(setting.default);
        }));
    }
    return { name: preset.name, rules };
}

/**
 * Reads a preset somebody else shared, or null when it is none. Only what a preset may hold comes along:
 * a list of people in it would let strangers past the rules of whoever wears it.
 * `leftOut` counts the rules this BCS does not have, because the other one is newer.
 */
export function receivePreset(raw: unknown, definitions: readonly RuleDefinition[]): { preset: RulePreset; leftOut: number } | null {
    const { name, rules: given } = (typeof raw === "object" && raw !== null ? raw : {}) as Partial<SharedPreset>;
    if (typeof given !== "object" || given === null || Array.isArray(given)) {
        return null;
    }
    const rules: PresetRules = {};
    const ids = Object.keys(given).slice(0, MAX_RULES);
    for (const id of ids) {
        const definition = definitions.find((d) => d.id === id);
        const settings: unknown = given[id];
        if (definition && typeof settings === "object" && settings !== null) {
            rules[id] = JSON.parse(JSON.stringify(Object.fromEntries((definition.settings ?? [])
                .filter((setting) => setting.type !== "members")
                .map((setting) => {
                    const value = (settings as Record<string, unknown>)[setting.name];
                    return [setting.name, Object.hasOwn(settings, setting.name) && settingFits(setting, value) ? value : setting.default];
                })))) as Record<string, unknown>;
        }
    }
    const count = Object.keys(rules).length;
    return count === 0 ? null : {
        preset: { id: OWN_PRESET, name: cleanPresetName(name), tagline: ruleCount(rules), description: warning(rules), rules },
        leftOut: ids.length - count,
    };
}

/** The same name, or the next free one like "Bunny (2)": nothing the player has is replaced, or looks like one of ours. */
export function freePresetName(name: string, taken: readonly string[]): string {
    const used = new Set([...RULE_PRESETS.flatMap((p) => [p.id, p.name]), ...taken].map(plainName));
    let free = name;
    for (let n = 2; used.has(plainName(free)); n++) {
        free = `${name.slice(0, MAX_NAME - 5)} (${n})`;
    }
    return free;
}
