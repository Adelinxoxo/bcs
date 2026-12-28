import type { RuleDefinition, RuleStateData } from "@/system/rules/RuleTypes";
import { UNHEARD } from "@/system/rules/RuleTypes";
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

/** What restraints do to the senses, at full strength and with no setting to soften it. */
const SENSES: PresetRules = {
    "settings.sensdep": { value: "Heavy" },
    "settings.hideNonAdjacent": { value: "Hidden while blind" },
    "settings.blindRoomGarbling": { value: "Garbled while blind" },
    "settings.tintEffects": { value: "Tints allowed" },
    "settings.blurEffects": { value: "Blur allowed" },
    "settings.upsideDownView": { value: "View flips" },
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
};

const DOLL: PresetRules = {
    ...HELPLESS,
    // Silent: the only sounds left are activities on themselves
    "speech.forbidTalking": {},
    "speech.forbidOOC": {},
    "speech.forbidEmotes": {},
    "speech.forbidWhisper": { allowLover: false },
    "social.forbidBeeps": {},
    "social.forbidBeepMessages": { allowPlainBeeps: false },
    "control.commands": { blockAll: true },
    // Wiggle, whimper, moan - on themselves and nothing else
    "control.activities": { allowSelf: true },
    "control.touchOthers": {},
    "control.profiles": {},
    // Stays exactly as it was put down
    "body.forbidPoses": {},
    "body.frozenFace": {},
    "control.emoticon": {},
    "control.profile": {},
    "control.nickname": {},
    // Whoever could reach them before still can
    "settings.itemPermission": { value: "Keep as it is" },
    "control.roomButtons": {},
    "control.mapMovement": {},
    "chat.forbidLeaving": {},
    "rooms.create": {},
    "rooms.adminUI": {},
    "settings.roomRejoin": { value: "Returns to the room" },
    "settings.leashedRoomChange": { value: "Dragging allowed" },
    "settings.safeword": { value: "Safeword disabled" },
    ...EDGED,
};

const RELATIONS: PresetRules = {
    "protect.ownerChanges": {},
    "protect.newLovers": {},
    "protect.newSubs": {},
    "protect.blacklist": {},
    "protect.whitelist": {},
};

/** What a pet can say. Repeats and long ones count too: "Woof woof", "Meooow". */
const PET_SOUNDS = ["Woof", "Arf", "Bark", "Ruff", "Yip", "Awoo", "Grr", "Whine", "Whimper", "Meow", "Mew", "Mrow", "Nya", "Purr", "Hiss",
    "Oink", "Moo", "Neigh", "Baa", "Squeak", "Chirp"];

/** Paws: nothing that takes fingers, on themselves or on others. */
const PET: PresetRules = {
    ...HELPLESS,
    "speech.restrainedSpeech": { phrases: PET_SOUNDS },
    "body.forcedPosition": { fullPose: "All fours" },
    "items.tyingOthers": { onlyDominants: false },
    "items.freeingOthers": { allowEasy: false },
    "items.wardrobeOthers": {},
    "locks.remotesOthers": {},
    "locks.keysOthers": {},
    "locks.pickOthers": {},
    "locks.lockOthers": {},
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

const COMPLETE: PresetRules = {
    ...DOLL,
    ...RELATIONS,
    "control.activities": { allowSelf: false },
    "other.summon": {},
    "sensory.sound": { strength: "Heavy" },
    "sensory.sight": { strength: "Heavy" },
    ...SENSES,
    // With "Heavy" the blind still notice who comes and goes: everyone keeps their place and the icons above their head
    "settings.sensdep": { value: "Total" },
    "social.friendListChanges": { blockAdding: true, blockRemoving: true },
    "protect.breakup": {},
    "protect.disowning": {},
    "protect.hardcore": {},
};

/** From the mildest to the harshest. */
export const RULE_PRESETS: readonly RulePreset[] = [
    {
        id: "immersive",
        name: "Immersive",
        tagline: "Restraints are real",
        description: "Play as normal, but restraints are real. No OOC while gagged, no wardrobe while restrained (a "
            + "collar alone is fine), heavy sensory deprivation, no maid to the rescue, and nothing falls off in a relog.",
        rules: {
            "speech.gaggedOOC": {},
            "items.wardrobeRestrained": {},
            ...SENSES,
            "settings.relogKeepsRestraints": { value: "Restraints kept" },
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
            + "Cannot use items, keys or remotes on anyone, or change any clothes. Emotes, activities and OOC in "
            + "(brackets) still work, and they come when summoned.",
        rules: PET,
    },
    {
        id: "doll",
        name: "Doll",
        tagline: "Silent and still",
        description: "A toy that was put down. No talking, no OOC, no emotes, whispers or beeps, no touching anyone, "
            + "and pose and face stay as they are. All that is left are activities on their own body: a wiggle, a "
            + "whimper, a moan. Kept on the edge. Turns the game's safeword off.",
        rules: DOLL,
    },
    {
        id: "complete",
        name: "Complete Submission",
        tagline: "Silent, blind and helpless",
        description: "No mercy. Silent, deaf, blind and helpless, with every relationship sealed. They can't speak, move, "
            + "touch anyone, play with themselves or leave. Only their owner can still be reached. Turns the game's safeword off.",
        rules: COMPLETE,
    },
    {
        id: "unheard",
        name: "Unheard",
        tagline: "And nobody notices",
        description: "Complete Submission, and nobody notices. Every attempt to talk, emote, use OOC or struggle stays "
            + "between them and the rules, so no one comes to help. Only cheating, like resetting BCS, is told to the room. "
            + "Turns the game's safeword off.",
        rules: { ...COMPLETE, [UNHEARD]: {} },
    },
];

export const OWN_PRESET = "own";
export const MAX_OWN_PRESETS = 20;
const MAX_NAME = 40;
const MAX_RULES = 150;

const ruleCount = (rules: PresetRules): string => {
    const count = Object.keys(rules).length;
    return `${count} rule${count === 1 ? "" : "s"}`;
};

export function cleanPresetName(raw: unknown): string {
    // eslint-disable-next-line no-control-regex
    const name = typeof raw === "string" ? raw.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, MAX_NAME) : "";
    return name || "My preset";
}

const sameRules = (a: PresetRules, b: PresetRules): boolean => Object.keys(a).length === Object.keys(b).length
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
        : { id: OWN_PRESET, name: cleanPresetName(data.name), tagline: ruleCount(rules), description: "", rules };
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
    return { id: OWN_PRESET, name: cleanPresetName(name), tagline: ruleCount(rules), description: "", rules };
}
