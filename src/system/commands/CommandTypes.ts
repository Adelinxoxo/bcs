import { GetLineTask, SetLineTask } from "@/system/commands/LineTask";
import { MovePlayerToRoom } from "@/utils/BCUtils";
import { BCSNotifyPlayer } from "@/utils/Messaging";
import { sayAsRule } from "@/rules/speechUtils";

/** A one-shot order that executes on the target's own client. */
export interface CommandDefinition {
    /** Unique id, e.g. "kneel" */
    id: string;
    name: string;
    description: string;
    /** When set, the command takes a free-text argument (validated by execute) */
    argument?: { label: string; maxChars: number; options?: readonly string[] };
    /**
     * Executes the command on THIS client (the target).
     * @returns true on success, or an error message
     */
    execute(argument: string, senderName: string): true | string;
}

const EMOTICONS = [
    "Afk", "Whisper", "Sleep", "Hearts", "Tear", "Hearing", "Confusion", "Exclamation",
    "Annoyed", "Read", "RaisedHand", "Spectator", "ThumbsDown", "ThumbsUp",
    "LoveRope", "LoveGag", "LoveLock", "Wardrobe", "Gaming", "Coffee", "Fork", "Music",
] as const;

function sanitizeSpeech(text: string): string {
    // No command/emote/OOC injection through forced speech
    return text.trim().replace(/^[/*(.]+/, "").slice(0, 200);
}

function arousalMeterCheck(): true | string {
    const active = Player.ArousalSettings?.Active;
    return active === "Manual" || active === "Hybrid" || active === "Automatic"
        ? true
        : "The player's arousal meter is disabled";
}

export const COMMAND_DEFINITIONS: readonly CommandDefinition[] = [
    {
        id: "kneel",
        name: "Kneel",
        description: "Down on their knees.",
        execute() {
            PoseSetActive(Player, "Kneel");
            if (ServerPlayerIsInChatRoom()) {
                ChatRoomCharacterUpdate(Player);
            }
            return true;
        },
    },
    {
        id: "stand",
        name: "Stand up",
        description: "Back on their feet.",
        execute() {
            PoseSetActive(Player, null, true);
            if (ServerPlayerIsInChatRoom()) {
                ChatRoomCharacterUpdate(Player);
            }
            return true;
        },
    },
    {
        id: "closeEyes",
        name: "Close eyes",
        description: "Their eyes close.",
        execute() {
            CharacterSetFacialExpression(Player, "Eyes", "Closed");
            return true;
        },
    },
    {
        id: "openEyes",
        name: "Open eyes",
        description: "Their eyes open again.",
        execute() {
            CharacterSetFacialExpression(Player, "Eyes", undefined);
            return true;
        },
    },
    {
        id: "emoticon",
        name: "Set emoticon",
        description: "Shows over their head, like Sleep, Hearts, Confusion or Coffee.",
        argument: { label: "Pick one", maxChars: 20, options: EMOTICONS },
        execute(argument) {
            const match = EMOTICONS.find((e) => e.toLocaleLowerCase() === argument.trim().toLocaleLowerCase());
            if (!match) {
                return `there is no emoticon "${argument}"`;
            }
            CharacterSetFacialExpression(Player, "Emoticon", match);
            return true;
        },
    },
    {
        id: "say",
        name: "Forced say",
        description: "They say it out loud.",
        argument: { label: "What they say", maxChars: 200 },
        execute(argument) {
            const text = sanitizeSpeech(argument);
            if (text.length === 0) {
                return "there is nothing to say";
            }
            if (!ServerPlayerIsInChatRoom()) {
                return "they are not in a room";
            }
            sayAsRule(text);
            return true;
        },
    },
    {
        id: "gotoRoom",
        name: "Go to room",
        description: "They leave for that room. If it is full or gone, they end up in the room search.",
        argument: { label: "Name of the room", maxChars: 30 },
        execute(argument, senderName) {
            const roomName = argument.trim();
            if (roomName.length === 0) {
                return "there is no room name";
            }
            if (ServerPlayerIsInChatRoom() && ChatRoomData?.Name?.toLocaleLowerCase() === roomName.toLocaleLowerCase()) {
                return "they are in that room already";
            }
            BCSNotifyPlayer(`${senderName} sends you to the room "${roomName}".`);
            void MovePlayerToRoom(roomName);
            return true;
        },
    },
    {
        id: "lines",
        name: "Write lines",
        description: "\"10 I will behave\" makes them type that ten times in chat (50 at most). The room hears when they are done. \"stop\" ends it.",
        argument: { label: "10 I will behave", maxChars: 160 },
        execute(argument, senderName) {
            const trimmed = argument.trim();
            if (/^(stop|clear|cancel)$/i.test(trimmed)) {
                if (GetLineTask() === null) {
                    return "they have no lines to write";
                }
                SetLineTask(null);
                BCSNotifyPlayer(`${senderName} cancelled your lines.`);
                return true;
            }
            const match = /^(\d+)\s+(\S[\s\S]*)$/.exec(trimmed);
            const count = match ? Number.parseInt(match[1]!, 10) : NaN;
            if (!match || !Number.isInteger(count) || count < 1 || count > 50) {
                return "write how often (1 to 50) and then the sentence, like \"10 I will behave\". \"stop\" ends the lines.";
            }
            const sentence = sanitizeSpeech(match[2]!).slice(0, 120);
            if (sentence.length === 0) {
                return "the sentence is missing";
            }
            SetLineTask({ sentence, remaining: count, total: count, assigner: senderName });
            BCSNotifyPlayer(`${senderName} assigned you lines: write "${sentence}" in chat ${count} time${count === 1 ? "" : "s"}.`);
            return true;
        },
    },
    {
        id: "edge",
        name: "Edge",
        description: "Right to the edge, at once.",
        execute() {
            const check = arousalMeterCheck();
            if (check !== true) {
                return check;
            }
            ActivitySetArousal(Player, 95);
            return true;
        },
    },
    {
        id: "orgasm",
        name: "Force orgasm",
        description: "They come, unless they manage to resist.",
        execute() {
            const check = arousalMeterCheck();
            if (check !== true) {
                return check;
            }
            ActivitySetArousal(Player, 99);
            ActivityOrgasmPrepare(Player);
            return true;
        },
    },
    {
        id: "calm",
        name: "Calm down",
        description: "Back to no arousal at all.",
        execute() {
            const check = arousalMeterCheck();
            if (check !== true) {
                return check;
            }
            ActivitySetArousal(Player, 0);
            return true;
        },
    },
];
