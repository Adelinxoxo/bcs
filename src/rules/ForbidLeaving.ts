import { RuleDefinition } from "@/system/rules/RuleTypes";
import { blockRoomButton } from "@/rules/roomButtons";

/** Prevents the player from leaving the current chat room. */
export const ForbidLeaving: RuleDefinition = {
    id: "chat.forbidLeaving",
    name: "Forbid leaving the room",
    description: "The player cannot leave the room by themselves. Being led away on a leash, being kicked, "
        + "the game's safeword and a lost connection still get them out.",
    category: "Other",
    bcxEquivalent: "block_leaving_room",
    announceAttempt: "{Name} tried to leave the room, which a rule forbids.",
    announceViolation: "{Name} left despite a rule forbidding it.",
    load(ctx) {
        const stopped = (): void => {
            ctx.triggerAttempt();
            ctx.notify("A rule forbids you from leaving the room.");
        };
        blockRoomButton(ctx, "Exit", "Forbid leaving the room", () => true, stopped);
        ctx.hook("ChatRoomAttemptLeave", 5, (args, next) => {
            if (ctx.isEnforced()) {
                stopped();
                return;
            }
            ctx.trigger();
            return next(args);
        });
        // BC's official may-the-player-leave gate: disables the exit button,
        // interrupts slow-leaving and stops mod-added leave commands. Forced
        // moves (leash, kick, cell, safeword release) never consult it, so
        // they keep working - do NOT hook ChatRoomLeave itself for that reason
        ctx.hook("ChatRoomCanLeave", 6, (args, next) => {
            if (ctx.isEnforced()) {
                return false;
            }
            return next(args);
        });
    },
};
