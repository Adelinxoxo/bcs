import { RuleDefinition } from "@/system/rules/RuleTypes";
import { membersValue } from "@/system/gui/Settings";
import { followSenses } from "@/rules/senses";

/**
 * Sensory rules impact hearing/sight the same way BC's own items do, by
 * adjusting the game's deaf/blind levels - BC then applies its native
 * garbling and view effects. The whitelists carve out exceptions for
 * specific people via scoped bypass flags.
 */

export const SensoryDepSound: RuleDefinition = {
    id: "sensory.sound",
    unbreakable: true,
    name: "Sensory deprivation: Sound",
    description: "The player hears badly, as if they wore earplugs. Earplugs on top make it worse.",
    category: "Sensory",
    bcxEquivalent: "alt_restrict_hearing",
    settings: [{
        type: "option",
        name: "strength",
        label: "Hearing impairment",
        options: ["Light", "Medium", "Heavy"],
        default: "Light",
    }],
    load(ctx) {
        const strengthMap: Record<string, number> = { Light: 1, Medium: 2, Heavy: 4 };
        followSenses(ctx);
        ctx.hook("Player.GetDeafLevel", 1, (args, next) => {
            let level = next(args);
            if (ctx.isEnforced()) {
                level += strengthMap[ctx.setting<string>("strength")] ?? 0;
            }
            return level;
        });
    },
};

export const HearingWhitelist: RuleDefinition = {
    id: "sensory.hearingWhitelist",
    unbreakable: true,
    name: "Hearing whitelist",
    description: "The player always understands these people, however deaf they are. If you like, also whoever is in "
        + "charge of the player, and also people who are gagged.",
    category: "Sensory",
    bcxEquivalent: "alt_hearing_whitelist",
    settings: [
        {
            type: "members",
            name: "members",
            label: "Members always heard:",
            default: [],
        },
        {
            type: "checkbox",
            name: "inCharge",
            label: "Also whoever is in charge of them",
            default: false,
        },
        {
            type: "checkbox",
            name: "whispersOnly",
            label: "Only when they whisper",
            default: false,
        },
        {
            type: "checkbox",
            name: "includeGagged",
            label: "Understand them even while they are gagged",
            hoverText: "Only works when their game sends what they meant along with it.",
            default: false,
        },
    ],
    load(ctx) {
        let bypassDeaf = false;
        const whitelisted = (member: number | null | undefined): boolean =>
            typeof member === "number"
            && member !== Player.MemberNumber
            && (membersValue(ctx.setting<unknown>("members")).includes(member)
                || (ctx.setting<boolean>("inCharge") === true && ctx.isInCharge(member)));

        ctx.hook("ChatRoomMessage", 9, (args, next) => {
            const data = args[0] as ServerChatRoomMessage | undefined;
            if (ctx.isEnforced() && data && whitelisted(data.Sender)
                && (data.Type === "Whisper" || ctx.setting<boolean>("whispersOnly") !== true)) {
                bypassDeaf = true;
                // A gag garbles on the side of whoever speaks. What they meant is only
                // known when their game sends it along
                const original = data.Dictionary?.find((entry): entry is MessageEffectEntry => "Effects" in entry)?.Original;
                if (ctx.setting<boolean>("includeGagged")
                    && (data.Type === "Chat" || data.Type === "Whisper") && original) {
                    data.Content = original;
                }
            }
            try {
                return next(args);
            } finally {
                bypassDeaf = false;
            }
        });
        ctx.hook("Player.GetDeafLevel", 9, (args, next) => (bypassDeaf ? 0 : next(args)));
    },
};

/** The game's "light sensory deprivation" setting never lets it get completely dark. */
const blindest = (): number => (Player.GameplaySettings?.SensDepChatLog === "SensDepLight" ? 2 : 3);

export const SensoryDepSight: RuleDefinition = {
    id: "sensory.sight",
    unbreakable: true,
    name: "Sensory deprivation: Sight",
    description: "The player sees badly, as if they wore a blindfold. A blindfold on top makes it worse.",
    category: "Sensory",
    bcxEquivalent: "alt_restrict_sight",
    settings: [{
        type: "option",
        name: "strength",
        label: "Eyesight impairment",
        options: ["Light", "Medium", "Heavy"],
        default: "Light",
    }],
    load(ctx) {
        const strengthMap: Record<string, number> = { Light: 1, Medium: 2, Heavy: 3 };
        followSenses(ctx);
        ctx.hook("Player.GetBlindLevel", 1, (args, next) => {
            let level = next(args);
            if (ctx.isEnforced()) {
                level += strengthMap[ctx.setting<string>("strength")] ?? 0;
            }
            return Math.min(level, blindest());
        });
    },
};

export const FullyBlindfolded: RuleDefinition = {
    id: "sensory.fullBlindfold",
    unbreakable: true,
    name: "Fully blind when blindfolded",
    description: "Any blindfold, hood or mask that takes some of the sight takes all of it. One that is crafted so thin that "
        + "the player sees through it stays that way.",
    category: "Sensory",
    bcxEquivalent: "alt_blindfolds_fullblind",
    load(ctx) {
        followSenses(ctx);
        ctx.hook("Player.GetBlindLevel", 3, (args, next) => {
            const level = next(args);
            return level > 0 && args[0] !== true && Player.Effect.some((effect) => effect.startsWith("Blind")) && ctx.isEnforced()
                ? blindest() : level;
        });
    },
};

export const FullyClosedEyes: RuleDefinition = {
    id: "sensory.fullClosedEyes",
    unbreakable: true,
    name: "Fully blind when eyes are closed",
    description: "With both eyes closed the player sees nothing at all.",
    category: "Sensory",
    bcxEquivalent: "alt_eyes_fullblind",
    load(ctx) {
        const closed = (eye: "Eyes" | "Eyes2"): boolean => InventoryGet(Player, eye)?.Property?.Expression === "Closed";
        followSenses(ctx);
        ctx.hook("Player.GetBlindLevel", 3, (args, next) => {
            const level = next(args);
            return closed("Eyes") && closed("Eyes2") && ctx.isEnforced() ? blindest() : level;
        });
    },
};

export const SeeingWhitelist: RuleDefinition = {
    id: "sensory.seeingWhitelist",
    unbreakable: true,
    name: "Seeing whitelist",
    description: "The player always sees these people, however blind they are.",
    category: "Sensory",
    bcxEquivalent: "alt_seeing_whitelist",
    settings: [{
        type: "members",
        name: "members",
        label: "Members always seen:",
        default: [],
    }],
    load(ctx) {
        let bypassBlind = false;
        const whitelisted = (member: number | null | undefined): boolean =>
            typeof member === "number" && membersValue(ctx.setting<unknown>("members")).includes(member);

        const bypassFor = (member: number | null | undefined, args: unknown[], next: (a: never) => unknown): unknown => {
            if (ctx.isEnforced() && whitelisted(member)) {
                bypassBlind = true;
            }
            // finally: a throw below must not leave the bypass latched on
            try {
                return next(args as never);
            } finally {
                bypassBlind = false;
            }
        };

        ctx.hook("DrawCharacter", 0, (args, next) => bypassFor(args[0]?.MemberNumber, args, next) as void);
        ctx.hook("DialogMenuButtonBuild", 0, (args, next) => bypassFor(args[0]?.MemberNumber, args, next) as void);
        ctx.hook("ChatRoomCharacterViewClickCharacter", 0, (args, next) => bypassFor(args[0]?.MemberNumber, args, next) as void);
        ctx.hook("ChatRoomMessage", 0, (args, next) => bypassFor(args[0]?.Sender, args, next) as void);
        ctx.hook("Player.GetBlindLevel", 6, (args, next) => (bypassBlind ? 0 : next(args)));

        // While blinded, BC collapses the room view to just the player -
        // re-add whitelisted characters to the draw list
        let bypassForced = false;
        ctx.hook("ChatRoomUpdateDisplay", 0, (args, next) => {
            const result = next(args);
            let added = false;
            if (ctx.isEnforced()) {
                const members = membersValue(ctx.setting<unknown>("members"));
                if (members.length > 0 && ChatRoomCharacterViewCharacterCount === 1) {
                    ChatRoomCharacterDrawlist = [Player];
                }
                for (const character of ChatRoomCharacter) {
                    if (typeof character.MemberNumber === "number"
                        && !ChatRoomCharacterDrawlist.includes(character)
                        && members.includes(character.MemberNumber)) {
                        ChatRoomCharacterDrawlist.push(character);
                        added = true;
                    }
                }
                if (added) {
                    ChatRoomSenseDepBypass = true;
                    bypassForced = true;
                    ChatRoomCharacterDrawlist.sort((a, b) => ChatRoomCharacter.indexOf(a) - ChatRoomCharacter.indexOf(b));
                    ChatRoomCharacterViewCharacterCount = ChatRoomCharacterDrawlist.length;
                }
            }
            // BC rebuilds the draw list each pass; a bypass WE forced must
            // not outlive the pass that needed it (it weakens item-based
            // sensory deprivation for everything else)
            if (!added && bypassForced) {
                ChatRoomSenseDepBypass = false;
                bypassForced = false;
            }
            return result;
        });
        ctx.cleanup(() => {
            if (bypassForced) {
                ChatRoomSenseDepBypass = false;
                bypassForced = false;
            }
        });
    },
};
