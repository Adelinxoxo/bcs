import type { RuleDefinition } from "@/system/rules/RuleTypes";

/** Rules that do nothing until something is filled in, and what that is. */
const NEEDS: Record<string, { settings: string[]; text: string }> = {
    "speech.forbiddenWords": { settings: ["words"], text: "Fill in at least one word." },
    "speech.mandatoryWords": { settings: ["words"], text: "Fill in at least one word." },
    "speech.restrainedSpeech": { settings: ["phrases"], text: "Fill in at least one sentence." },
    "speech.wordReplace": { settings: ["replacements"], text: "Fill in at least one word and what it becomes." },
    "rooms.entry": { settings: ["allowedRooms"], text: "Fill in at least one room." },
    "other.listenToMyVoice": { settings: ["sentences"], text: "Fill in at least one sentence." },
    "sensory.hearingWhitelist": { settings: ["members", "inCharge"], text: "Pick at least one person." },
    "sensory.seeingWhitelist": { settings: ["members"], text: "Pick at least one person." },
    "body.forbiddenPoses": { settings: ["poses"], text: "Fill in at least one pose." },
    "body.forcedPosition": { settings: ["fullPose", "armsPose", "legsPose"], text: "Pick at least one pose." },
    "control.commands": { settings: ["commands", "blockAll"], text: "Fill in at least one command, or block them all." },
};

const blank = (value: unknown): boolean => value === undefined || value === null || value === false || value === "Any"
    || (typeof value === "string" && value.trim() === "") || (Array.isArray(value) && value.length === 0);

/** What still has to be filled in before the rule does anything, or null. */
export function unfinished(definition: RuleDefinition | undefined, settings: Record<string, unknown> | undefined): string | null {
    const needs = definition && NEEDS[definition.id];
    if (!needs) {
        return null;
    }
    const value = (name: string): unknown => settings?.[name] ?? (definition.settings?.find((s) => s.name === name) as { default?: unknown } | undefined)?.default;
    return needs.settings.every((name) => blank(value(name))) ? needs.text : null;
}
