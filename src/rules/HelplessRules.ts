import { RuleContext, RuleDefinition, UNHEARD } from "@/system/rules/RuleTypes";
import { blockWardrobeButton } from "@/rules/BondageRules";
import { isRuleSend, spokenText } from "@/rules/speechUtils";

/**
 * The rules a real doll and an immersive scene need on top of BC+'s set.
 * Where BCX has the same rule, name and behavior follow BCX.
 */

/** Blocks when enforced, records when not. Quiet about repeats: some of these fire on every click or key press. */
function blocker(ctx: RuleContext, message: string): (target?: number) => boolean {
    let last = 0;
    return (target) => {
        if (!ctx.inEffect()) {
            return false;
        }
        const enforced = ctx.isEnforced();
        if (Date.now() - last > 5000) {
            last = Date.now();
            if (enforced) {
                ctx.triggerAttempt(target);
                ctx.notify(message);
            } else {
                ctx.trigger(target);
            }
        }
        return enforced;
    };
}

export const ForbidTalking: RuleDefinition = {
    id: "speech.forbidTalking",
    name: "Forbid talking openly",
    description: "The player cannot say anything to the room. OOC, emotes and whispers have their own rules.",
    category: "Speech",
    bcxEquivalent: "speech_forbid_open_talking",
    announceAttempt: "{Name} tried to talk, which a rule forbids.",
    announceViolation: "{Name} talked, which a rule forbids.",
    load(ctx) {
        ctx.hook("ServerSend", 5, (args, next) => {
            const [event, data] = args as unknown as [string, { Type?: string; Content?: string }];
            if (isRuleSend() || event !== "ChatRoomChat" || data?.Type !== "Chat" || typeof data.Content !== "string"
                || spokenText(data.Content) === "") {
                return next(args);
            }
            if (ctx.isEnforced()) {
                ctx.triggerAttempt();
                ctx.notify("A rule forbids you from talking.");
                return;
            }
            ctx.trigger();
            return next(args);
        });
    },
};

export const ForbidTouchingOthers: RuleDefinition = {
    id: "control.touchOthers",
    name: "Forbid touching others",
    description: "Clicking another person does nothing: no items, no activities, no menu. Whoever is in charge of the "
        + "player can still be clicked.",
    category: "Other",
    inCharge: "Can still be clicked",
    load(ctx) {
        const blocked = blocker(ctx, "A rule forbids you from touching others.");
        // The menu of a right click gets to these without opening the person
        for (const fn of [
            "ChatRoomHoldLeash", "ChatRoomKneelStandAssist", "ChatRoomStruggleAssist", "ChatRoomOnlineStruggleInterrupt", "ChatRoomStopLeave",
            "ChatRoomAppearanceLoadCharacter",
        ] as const) {
            ctx.hook(fn, 10, (args, next) => {
                const C = args[0] ?? CurrentCharacter;
                return C && !C.IsPlayer() && !ctx.isInCharge(C.MemberNumber) && blocked(C.MemberNumber) ? undefined : next(args);
            });
        }
        ctx.hook("ChatRoomFocusCharacter", 10, (args, next) => {
            const C = args[0] as Character | null;
            if (C && !C.IsPlayer() && !ctx.isInCharge(C.MemberNumber) && blocked(C.MemberNumber)) {
                return;
            }
            return next(args);
        });
    },
};

export const ForbidViewingProfiles: RuleDefinition = {
    id: "control.profiles",
    name: "Forbid viewing other profiles",
    description: "The player cannot open anyone's profile except their own and that of whoever is in charge of them.",
    category: "Social",
    inCharge: "Their profile can still be opened",
    load(ctx) {
        const blocked = blocker(ctx, "A rule forbids you from looking at other profiles.");
        ctx.hook("InformationSheetLoadCharacter", 10, (args, next) => {
            const C = args[0] as Character | null;
            if (C && !C.IsPlayer() && !ctx.isInCharge(C.MemberNumber) && blocked(C.MemberNumber)) {
                return;
            }
            return next(args);
        });
    },
};

export const FrozenFace: RuleDefinition = {
    id: "body.frozenFace",
    name: "Forbid changing facial expression",
    description: "The player's face stays as it is. The emoticon has its own rule.",
    category: "Body",
    load(ctx) {
        const blocked = blocker(ctx, "A rule forbids you from changing your expression.");
        ctx.hook("DialogSelfMenuMapping.Expression._ClickButton", 5, (args, next) => {
            const C = args[1] as Character;
            const pair = args[2] as { Group?: string } | undefined;
            if (C.IsPlayer() && pair?.Group !== undefined && pair.Group !== "Emoticon" && blocked()) {
                return `Blocked by BCS rule: "${FrozenFace.name}"`;
            }
            return next(args);
        });
    },
};

/** Their own profile stays: it is also where BCS itself opens. */
const KEPT_BUTTONS: ReadonlySet<string> = new Set(["Profile"]);

export const ForbidRoomButtons: RuleDefinition = {
    id: "control.roomButtons",
    unbreakable: true,
    name: "Forbid using room buttons",
    description: "The buttons above the chat room disappear (leave, kneel, wardrobe, room settings and so on). "
        + "Only the player's own profile stays.",
    category: "Other",
    load(ctx) {
        ctx.hook("ChatRoomMenuBuild", 5, (args, next) => {
            const result = next(args);
            if (ctx.isEnforced()) {
                for (let i = ChatRoomMenuButtons.length - 1; i >= 0; i--) {
                    if (!KEPT_BUTTONS.has(ChatRoomMenuButtons[i]!)) {
                        ChatRoomMenuButtons.splice(i, 1);
                        ctx.hides();
                    }
                }
            }
            return result;
        });
        // Shortcuts and other add-ons reach the buttons without the bar
        ctx.hook("ChatRoomMenuPerformAction", 5, (args, next) =>
            (ctx.isEnforced() && !KEPT_BUTTONS.has(args[0] as string) ? undefined : next(args)));
    },
};

export const ForbidMapMovement: RuleDefinition = {
    id: "control.mapMovement",
    name: "Forbid walking on the map",
    description: "In map rooms the player cannot walk. Being leashed or moved by others still works.",
    category: "Rooms",
    load(ctx) {
        const blocked = blocker(ctx, "A rule forbids you from walking around.");
        ctx.hook("ChatRoomMapViewMove", 5, (args, next) => {
            // Forced moves (a leash) pass true here
            if (args[1] !== true && blocked()) {
                return;
            }
            return next(args);
        });
    },
};

/** Collar and tag, piercings and things in the hand do not make someone restrained. */
const NOT_RESTRAINTS = new Set([
    "ItemNeck", "ItemNeckAccessories", "ItemNipplesPiercings", "ItemVulvaPiercings", "ItemHandheld", "ItemMisc", "ItemScript",
]);

export function wearsRestraints(C: Character): boolean {
    return (C.Appearance ?? []).some((item) => {
        const group = item.Asset?.Group;
        return group?.Category === "Item" && !NOT_RESTRAINTS.has(group.Name);
    });
}

export const ForbidWardrobeRestrained: RuleDefinition = {
    id: "items.wardrobeRestrained",
    name: "Forbid wardrobe use while restrained",
    description: "While wearing restraints, gags, blindfolds or toys the player cannot change their clothes. "
        + "A collar, piercings and things in their hands do not count.",
    category: "Items",
    load(ctx) {
        ctx.hook("Player.CanChangeClothesOn", 2, (args, next) => {
            const C = args[0] as Character;
            return C?.IsPlayer?.() && ctx.isEnforced() && wearsRestraints(Player) ? false : next(args);
        });
        blockWardrobeButton(ctx, "Forbid wardrobe use while restrained", () => wearsRestraints(Player));
    },
};

/** The game's own messages about someone trying, and failing, to get out. */
const STRUGGLE_ATTEMPTS = /^(ChatRoomStruggle(Start|GiveUp|Interrupt)|ActionInterrupted\w+|LockPickBreak)$/;

export const Unheard: RuleDefinition = {
    id: UNHEARD,
    unbreakable: true,
    name: "Nobody notices their attempts",
    description: "Trying to talk, emote, use OOC, struggle or anything else a rule stops tells the room nothing. "
        + "Resetting BCS is still told, and so is everything that succeeds.",
    category: "Speech",
    load(ctx) {
        ctx.hook("ServerSend", 5, (args, next) => {
            const [event, data] = args as unknown as [string, { Type?: string; Content?: string }];
            if (event === "ChatRoomChat" && data?.Type === "Action" && typeof data.Content === "string"
                && STRUGGLE_ATTEMPTS.test(data.Content) && ctx.isEnforced()) {
                return;
            }
            return next(args);
        });
    },
};

export const ForbidMaidRescue: RuleDefinition = {
    id: "rooms.maidRescue",
    name: "Forbid mainhall maid services",
    description: "The maids in the main hall will not free the player.",
    category: "Rooms",
    bcxEquivalent: "block_mainhall_maidrescue",
    load(ctx) {
        ctx.hook("LogValue", 5, (args, next) =>
            (args[0] === "MaidsDisabled" && args[1] === "Maid" && ctx.isEnforced()
                // The game's own "the maids are disabled for days"
                ? CurrentTime + 500_000_000
                : next(args)));
        ctx.hook("MainHallMaidsDisabledBegForMore", 5, (args, next) => (ctx.isEnforced() ? false : next(args)));
        const blocked = blocker(ctx, "A rule forbids the maids from freeing you.");
        ctx.hook("MainHallMaidReleasePlayer", 5, (args, next) => (blocked() ? undefined : next(args)));
    },
};

export const ForbidClubSlaveWork: RuleDefinition = {
    id: "rooms.clubSlave",
    name: "Prevent working as club slave",
    description: "The player cannot take the club slave job, which would take their restraints off.",
    category: "Rooms",
    bcxEquivalent: "block_club_slave_work",
    load(ctx) {
        ctx.hook("ManagementCanBeClubSlave", 5, (args, next) => {
            const possible = next(args);
            if (possible && ctx.isEnforced()) {
                ctx.hides();
                return false;
            }
            return possible;
        });
    },
};
