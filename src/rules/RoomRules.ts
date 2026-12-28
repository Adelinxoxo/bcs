import { RuleDefinition, RuleContext } from "@/system/rules/RuleTypes";
import { blockRoomButton } from "@/rules/roomButtons";
import { stringListValue } from "@/system/gui/Settings";

/**
 * Room control rules: creating rooms, entering rooms, and the room admin UI.
 * Enforcement happens at BC's screen/join entry points; moves initiated by
 * BCS itself (summon, the go-to-room command) are deliberately not restricted
 * - those are already permission-gated on the operator.
 */

export const ForbidCreatingRooms: RuleDefinition = {
    id: "rooms.create",
    name: "Forbid creating new rooms",
    description: "The player cannot open new rooms. They can still change a room where they are an admin.",
    category: "Rooms",
    bcxEquivalent: "block_creating_rooms",
    load(ctx) {
        ctx.hook("CommonSetScreen", 5, (args, next) => {
            if (args[0] === "Online" && args[1] === "ChatAdmin" && ChatAdminMode === "create") {
                if (ctx.isEnforced()) {
                    ctx.triggerAttempt();
                    ctx.notify("A rule forbids you from creating chat rooms.");
                    return Promise.resolve();
                }
                ctx.trigger();
            }
            return next(args);
        });
    },
};

function allowedRooms(ctx: RuleContext): string[] {
    return stringListValue(ctx.setting<unknown>("allowedRooms"));
}

export const RestrictRoomEntry: RuleDefinition = {
    id: "rooms.entry",
    name: "Restrict entering rooms",
    description: "The player can only go into the rooms in this list. While the list is empty, the rule does "
        + "nothing. Being summoned or sent somewhere still works. Goes well with \"Forbid creating new "
        + "rooms\".",
    category: "Rooms",
    bcxEquivalent: "block_entering_rooms",
    announceViolation: "{Name} entered a room a rule does not allow.",
    settings: [{
        type: "stringList",
        name: "allowedRooms",
        label: "Allowed room names:",
        default: [],
        entryLabel: "room name",
        maxChars: 60,
    }],
    load(ctx) {
        ctx.hook("ChatSearchJoin", 5, (args, next) => {
            const rooms = allowedRooms(ctx);
            const roomName = args[0];
            if (rooms.length > 0 && ctx.inEffect() && typeof roomName === "string"
                && !rooms.some((name) => name.toLocaleLowerCase() === roomName.toLocaleLowerCase())) {
                if (ctx.isEnforced()) {
                    ctx.triggerAttempt();
                    ctx.notify("A rule does not allow you to enter this room.");
                    return;
                }
                ctx.trigger();
            }
            return next(args);
        });
    },
};

export const ForbidAdminPowers: RuleDefinition = {
    id: "rooms.adminPowers",
    name: "Forbid using admin powers",
    description: "Also as an admin of the room, the player cannot kick, ban, move or promote anyone, or change the room.",
    category: "Rooms",
    load(ctx) {
        // The game changes the room by itself too: a room that is opened again after a crash, and GGTS
        let byItself = false;
        for (const fn of ["ChatRoomRecreate", "AsylumGGTSAutomaticTask"] as const) {
            ctx.hook(fn, 0, (args, next) => {
                byItself = true;
                try {
                    return next(args);
                } finally {
                    byItself = false;
                }
            });
        }
        ctx.hook("ServerSend", 5, (args, next) => {
            const [event, data] = args as unknown as [string, { MemberNumber?: number; Action?: string }];
            if (event !== "ChatRoomAdmin" || byItself || !ctx.inEffect()) {
                return next(args);
            }
            const target = data.Action === "Update" ? null : data.MemberNumber ?? null;
            if (ctx.isEnforced()) {
                ctx.triggerAttempt(target);
                ctx.notify("A rule forbids you from using your powers as an admin.");
                return;
            }
            ctx.trigger(target);
            return next(args);
        });
    },
};

export const ForbidRoomAdminUI: RuleDefinition = {
    id: "rooms.adminUI",
    name: "Forbid room admin UI while blind",
    description: "While the player cannot see, they cannot open the room settings, because those would show "
        + "them the room. Chat commands for admins still work.",
    category: "Rooms",
    bcxEquivalent: "block_room_admin_UI",
    load(ctx) {
        blockRoomButton(ctx, "RoomAdmin", "Forbid room admin UI while blind", () => Player.IsBlind(), () => {
            ctx.triggerAttempt();
            ctx.notify("A rule keeps the room settings closed while you cannot see.");
        });
    },
};
