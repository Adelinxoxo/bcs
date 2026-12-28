import type { RuleContext, RuleDefinition } from "@/system/rules/RuleTypes";
import { membersValue } from "@/system/gui/Settings";
import { sendAsRule } from "@/rules/speechUtils";

/**
 * What still reaches the player. All of it is stopped where the game shows things: what add-ons
 * say to each other, orders by whisper and a leash that is pulled get through as before.
 */

/** Before the game writes it into its chat log, plays a sound or shows it. */
const BEFORE_SHOWN = 99;
const ANSWER_AGAIN = 10 * 60_000;

function hideMessages(ctx: RuleContext, description: string, hide: (data: ServerChatRoomMessage, text: string) => boolean): void {
    const handler: ChatRoomMessageHandler = {
        Description: `BCS: ${description}`,
        Priority: BEFORE_SHOWN,
        Callback: (data, sender, text) => !sender.IsPlayer() && ctx.isEnforced() && hide(data, text),
    };
    ChatRoomRegisterMessageHandler(handler);
    ctx.cleanup(() => {
        const at = ChatRoomMessageHandlers.indexOf(handler);
        if (at >= 0) {
            ChatRoomMessageHandlers.splice(at, 1);
        }
    });
}

/** Who still gets through, or null as long as that would be nobody at all. */
function allowed(ctx: RuleContext): Set<number> | null {
    const people = new Set([...ctx.inCharge(), ...membersValue(ctx.setting("allowedMembers"))]);
    return people.size > 0 ? people : null;
}

/** Tells everybody no more than once in a while that they are not heard. Two people with this rule would answer each other for ever. */
function answerer(ctx: RuleContext, send: (member: number, text: string) => void): (member: number, what: string) => void {
    const answered = new Map<number, number>();
    return (member, what) => {
        const last = answered.get(member);
        if (ctx.setting<boolean>("answer") !== true || (last !== undefined && Date.now() - last < ANSWER_AGAIN)) {
            return;
        }
        answered.set(member, Date.now());
        sendAsRule(() => send(member, `(BCS: ${Player.Nickname || Player.Name} does not get this ${what}. A rule decides who can reach them.)`));
    };
}

export const RestrictWhispersReceived: RuleDefinition = {
    id: "speech.receiveWhispers",
    unbreakable: true,
    name: "Restrict receiving whispers",
    description: "Whispers only reach the player when they come from whoever is in charge of them, or from the people "
        + "picked below. As long as that would be nobody, the rule does nothing.",
    category: "Speech",
    bcxEquivalent: "speech_restrict_whisper_receive",
    inCharge: "Their whispers always arrive",
    settings: [{
        type: "members",
        name: "allowedMembers",
        label: "Members who may whisper to them as well:",
        default: [],
    }, {
        type: "checkbox",
        name: "answer",
        label: "Tell everyone else that their whisper did not arrive",
        default: true,
    }],
    load(ctx) {
        const answer = answerer(ctx, (Target, Content) => ServerSend("ChatRoomChat", { Content, Type: "Whisper", Target }));
        hideMessages(ctx, "whispers from people who may not reach the player", (data, text) => {
            if (data.Type !== "Whisper" || allowed(ctx)?.has(data.Sender!) !== false) {
                return false;
            }
            // An order for some add-on, not for the player
            if (!text.startsWith("!")) {
                answer(data.Sender!, "whisper");
            }
            return true;
        });
    },
};

export const RestrictBeepsReceived: RuleDefinition = {
    id: "social.receiveBeeps",
    unbreakable: true,
    name: "Restrict receiving beeps",
    description: "Beeps only reach the player when they come from whoever is in charge of them, or from the people "
        + "picked below. Being leashed or summoned still works. As long as that would be nobody, the rule does nothing.",
    category: "Social",
    bcxEquivalent: "speech_restrict_beep_receive",
    inCharge: "Their beeps always arrive",
    settings: [{
        type: "members",
        name: "allowedMembers",
        label: "Members who may beep them as well:",
        default: [],
    }, {
        type: "checkbox",
        name: "answer",
        label: "Tell everyone else that their beep did not arrive",
        default: true,
    }],
    load(ctx) {
        const answer = answerer(ctx, (MemberNumber, Message) => ServerSend("AccountBeep", { MemberNumber, BeepType: "", Message }));
        // After everything that reads beeps, right before the game shows them
        ctx.hook("ServerAccountBeep", -10, (args, next) => {
            const data = args[0] as Partial<ServerAccountBeepResponse> | undefined;
            if (!data || data.BeepType || typeof data.MemberNumber !== "number" || !ctx.isEnforced()
                || allowed(ctx)?.has(data.MemberNumber) !== false) {
                return next(args);
            }
            answer(data.MemberNumber, "beep");
        });
    },
};

export const CutOff: RuleDefinition = {
    id: "sensory.cutOff",
    unbreakable: true,
    name: "Cut off from the room",
    description: "Nothing that goes on around the player reaches them: no talk, not even in (brackets), nothing others do "
        + "with each other, and no word of who comes and goes. On maps they only know the spot they are on. What is done "
        + "to them they still feel, and whispers have their own rule.",
    category: "Sensory",
    load(ctx) {
        hideMessages(ctx, "what goes on around the player", (data, text) => {
            switch (data.Type) {
                case "Chat":
                    return true;
                case "Emote":
                case "Action":
                case "Activity":
                case "ServerMessage":
                    return !ChatRoomMessageInvolvesPlayer(data) && !ChatRoomMessageMentionsCharacter(Player, text);
                default:
                    return false;
            }
        });
        ctx.hook("ChatRoomMapViewGetSightRange", 5, (args, next) => {
            const range = next(args);
            return ctx.isEnforced() && !ChatRoomMapViewHasSuperPowers() ? 0 : range;
        });
    },
};

/** BCX's cheat to see everything despite a blindfold. Without BCX there is nothing to forbid. */
export const ForbidAntiblind: RuleDefinition = {
    id: "sensory.antiblind",
    name: "Forbid the antiblind command",
    description: "The player cannot use BCX's command .antiblind, which lets them see everything although they are blind. "
        + "If it is on already, it goes off.",
    category: "Sensory",
    bcxEquivalent: "block_antiblind",
    load(ctx) {
        let switching = false;
        ctx.hook("ChatRoomSendChat", 11, (args, next) => {
            const input = document.getElementById("InputChat") as HTMLTextAreaElement | null;
            if (switching || !input || !/^\s*\.\s*antiblind\b/i.test(input.value) || !ctx.inEffect()) {
                return next(args);
            }
            if (ctx.isEnforced()) {
                input.value = "";
                ctx.triggerAttempt();
                ctx.notify("A rule forbids you from using .antiblind.");
                return;
            }
            ctx.trigger();
            return next(args);
        });

        // While it is on, BCX answers at 9 and nobody below it is asked any more
        let asked = false;
        ctx.hook("Player.GetBlindLevel", 8, (args, next) => {
            asked = true;
            return next(args);
        });
        const isOn = (): boolean => {
            asked = false;
            Player.GetBlindLevel();
            return !asked;
        };
        const flip = (input: HTMLTextAreaElement): void => {
            const typed = input.value;
            switching = true;
            try {
                input.value = ".antiblind";
                ChatRoomSendChat();
            } finally {
                switching = false;
                input.value = typed;
            }
        };
        let gaveUp = false;
        ctx.interval(() => {
            const input = document.getElementById("InputChat") as HTMLTextAreaElement | null;
            if (gaveUp || !input || !window.bcx || !ServerPlayerIsInChatRoom() || !ctx.isEnforced() || !isOn()) {
                return;
            }
            flip(input);
            if (isOn()) {
                // It was something else, so back to how it was
                flip(input);
                gaveUp = true;
            }
        }, 2500);
    },
};
