import { RuleDefinition } from "@/system/rules/RuleTypes";
import { sayAsRule } from "@/rules/speechUtils";

/** Automatically says the configured farewell when leaving a room. */
export const FarewellOnLeave: RuleDefinition = {
    id: "social.farewell",
    name: "Farewell on leave",
    description: "When the player leaves a room, they say this first, by themselves.",
    category: "Social",
    bcxEquivalent: "farewell_on_slow_leave",
    settings: [{
        type: "text",
        name: "farewell",
        label: "Farewell:",
        default: "Goodbye everyone!",
        maxChars: 200,
    }],
    load(ctx) {
        ctx.hook("ChatRoomAttemptLeave", 4, (args, next) => {
            const farewell = ctx.setting<string>("farewell").trim();
            if (ctx.isEnforced() && farewell.length > 0 && ServerPlayerIsInChatRoom()) {
                sayAsRule(farewell);
            }
            return next(args);
        });
    },
};
