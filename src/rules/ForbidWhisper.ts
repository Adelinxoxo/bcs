import { RuleDefinition } from "@/system/rules/RuleTypes";
import { isRuleSend } from "@/rules/speechUtils";
import { Role } from "@/system/Roles";

/**
 * Blocks outgoing whispers at the ServerSend level, which also catches
 * whispers sent via the /w chat command.
 */
export const ForbidWhisper: RuleDefinition = {
    id: "speech.forbidWhisper",
    name: "Forbid whispering",
    description: "The player cannot whisper to anyone in the room, except to whoever is in charge of them.",
    category: "Speech",
    bcxEquivalent: "speech_restrict_whisper_send",
    inCharge: "Can always be whispered to",
    announceAttempt: "{Name} tried to whisper, which a rule forbids.",
    announceViolation: "{Name} whispered, which a rule forbids.",
    settings: [{
        type: "checkbox",
        name: "allowLover",
        label: "Still allow whispering to Lover-ranked roles and above",
        default: true,
    }],
    load(ctx) {
        ctx.hook("ServerSend", 5, (args, next) => {
            if (isRuleSend()) {
                return next(args);
            }
            const [event, data] = args as unknown as [string, { Type?: string; Target?: number }];
            if (event !== "ChatRoomChat" || data?.Type !== "Whisper") {
                return next(args);
            }
            const target = typeof data.Target === "number" ? data.Target : null;
            if (target !== null && (ctx.isInCharge(target)
                || (ctx.setting<boolean>("allowLover") && ctx.highestRoleOf(target) <= Role.Lover))) {
                return next(args);
            }
            if (ctx.isEnforced()) {
                ctx.triggerAttempt(target);
                ctx.notify("A rule forbids you from whispering.");
                return;
            }
            ctx.trigger(target);
            return next(args);
        });
    },
};
