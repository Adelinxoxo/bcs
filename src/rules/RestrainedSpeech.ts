import { RuleDefinition } from "@/system/rules/RuleTypes";
import { stringListValue } from "@/system/gui/Settings";
import { meantText, spokenPayload, spokenText } from "@/rules/speechUtils";

/** Words only, and "Meeeow" is still a meow. */
function wordsOf(text: string): string[] {
    return text.toLocaleLowerCase().replace(/[^\p{L}\p{N}'\s]+/gu, " ").replace(/(.)\1+/gu, "$1").split(/\s+/).filter((word) => word !== "");
}

const plain = (text: string): string => text.toLocaleLowerCase().replace(/\s+/g, " ").trim();

/** Whether a message is one of the sentences, or several of them one after the other. */
export function onlyAllowed(spoken: string, phrases: readonly string[]): boolean {
    if (phrases.some((phrase) => plain(phrase) === plain(spoken))) {
        return true;
    }
    const words = wordsOf(spoken);
    const parts = phrases.map(wordsOf).filter((part) => part.length > 0);
    // fits[i]: the first i words are made of allowed sentences
    const fits = [true];
    for (let i = 1; i <= words.length; i++) {
        fits[i] = parts.some((part) => part.length <= i && fits[i - part.length] === true
            && part.every((word, at) => word === words[i - part.length + at]));
    }
    return words.length > 0 && fits[words.length] === true;
}

/** The player may only say phrases from a configured list. */
export const RestrainedSpeech: RuleDefinition = {
    id: "speech.restrainedSpeech",
    name: "Restrained speech",
    description: "The player can only say these sentences, once or several in a row, and nothing else. Messages "
        + "in (brackets) are still possible.",
    category: "Speech",
    bcxEquivalent: "speech_restrained_speech",
    announceAttempt: "{Name} tried to say something they are not allowed to.",
    settings: [{
        type: "stringList",
        name: "phrases",
        label: "Allowed sentences",
        default: ["Yes Miss", "No Miss", "Thank you Miss", "Please Miss"],
        entryLabel: "sentence",
        maxChars: 120,
    }],
    load(ctx) {
        ctx.hook("ServerSend", 5, (args, next) => {
            const data = spokenPayload(args as unknown[]);
            if (!data) {
                return next(args);
            }
            const phrases = stringListValue(ctx.setting<unknown>("phrases"));
            const spoken = spokenText(meantText(data)).trim();
            if (phrases.length === 0 || spoken.length === 0 || onlyAllowed(spoken, phrases)) {
                return next(args);
            }
            if (ctx.isEnforced()) {
                ctx.triggerAttempt();
                ctx.notify(`A rule only lets you say certain sentences, like "${phrases.slice(0, 3).join("\", \"")}".`);
                return;
            }
            ctx.trigger();
            return next(args);
        });
    },
};
