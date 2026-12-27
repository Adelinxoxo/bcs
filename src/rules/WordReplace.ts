import { RuleDefinition } from "@/system/rules/RuleTypes";
import { stringListValue } from "@/system/gui/Settings";
import { escapeRegExp, spokenPayload, transformSpoken } from "@/rules/speechUtils";

function parseReplacements(entries: string[]): [string, string][] {
    return entries
        .map((pair) => pair.split(":").map((s) => s.trim()))
        .filter((parts): parts is [string, string] => parts.length === 2 && parts[0]!.length > 0)
        // $ is special in String.replace replacement patterns ($&, $1, $$) -
        // escape it so "price:$100" replaces literally instead of corrupting
        .map((parts) => [parts[0].toLocaleLowerCase(), parts[1].replace(/\$/g, "$$$$")] as [string, string]);
}

/** Replaces configured words in spoken text (e.g. "i:this doll"). OOC text is exempt. */
export const WordReplace: RuleDefinition = {
    id: "speech.wordReplace",
    unbreakable: true,
    name: "Replace spoken words",
    description: "Words are swapped in everything the player says. Write word:replacement, like i:this doll. "
        + "What they write in (brackets) is not touched.",
    category: "Speech",
    bcxEquivalent: "speech_replace_spoken_words",
    settings: [{
        type: "stringList",
        name: "replacements",
        label: "Replacements:",
        default: [],
        entryLabel: "word:replacement",
        maxChars: 120,
    }],
    load(ctx) {
        ctx.hook("ServerSend", 4, (args, next) => {
            const data = spokenPayload(args as unknown[]);
            if (!data || !ctx.isEnforced()) {
                return next(args);
            }
            const replacements = parseReplacements(stringListValue(ctx.setting<unknown>("replacements")));
            if (replacements.length === 0) {
                return next(args);
            }
            const before = data.Content;
            data.Content = transformSpoken(data.Content, (text) => {
                let result = text;
                for (const [word, replacement] of replacements) {
                    // Trailing boundary as a lookahead: consuming it would
                    // skip every other occurrence in runs like "i i i"
                    result = result.replace(new RegExp(`(^|\\W)${escapeRegExp(word)}(?=$|\\W)`, "gi"), `$1${replacement}`);
                }
                return result;
            });
            if (data.Content !== before) {
                ctx.explainOnce("A rule swaps some of the words you say.");
            }
            return next(args);
        });
    },
};
