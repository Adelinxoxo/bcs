import { debug, err } from "@/system/Console";
import { InfoBeep } from "@/utils/BCUtils";
import { knownMember } from "@/utils/MemberCache";

export interface BCSMessageContent {
    message: string;
    [key: string]: unknown;
}

/**
 * BCS payloads ride in `Dictionary` as a plain OBJECT, not an array.
 * The BC server validates array dictionary entries against its known
 * schemas and strips custom ones, but passes object dictionaries through
 * untouched on Hidden messages (the same mechanism BCX uses).
 */
export function ContentIsBCSMessage(content: ServerChatRoomMessage): boolean {
    const dictionary = content.Dictionary as unknown;
    return content.Type === "Hidden"
        && content.Content === "BCS"
        && typeof dictionary === "object"
        && dictionary !== null
        && !Array.isArray(dictionary)
        && typeof (dictionary as BCSMessageContent).message === "string";
}

export function GetBCSMessageFromChat(message: ServerChatRoomMessage): BCSMessageContent | null {
    return ContentIsBCSMessage(message)
        ? message.Dictionary as unknown as BCSMessageContent
        : null;
}

/** Sends a hidden BCS message to the room, or to a single member when `target` is set. */
export function SendBCSMessage(message: BCSMessageContent, target?: number): void {
    // ChatRoomData is set before the screen switch finishes during an async
    // room join - accept either signal so announcements are not dropped.
    if (!ServerIsConnected || (!ServerPlayerIsInChatRoom() && ChatRoomData == null)) {
        debug(`Dropped BCS message "${message.message}" - not connected/in a chat room`);
        return;
    }
    debug(`Sending BCS "${message.message}"${target === undefined ? " to room" : ` to #${target}`}`);
    ServerSend("ChatRoomChat", {
        Type: "Hidden",
        Content: "BCS",
        Dictionary: message,
        Target: target,
    } as unknown as ServerChatRoomMessage);
}

/**
 * The same through the game's beeps, which reach other rooms too. The game
 * shows nothing for a type it does not know, so nobody sees these, with or
 * without BCS. The server passes a beep on only to friends and to one's own
 * submissives; `anyway` uses the type it passes on to everyone.
 */
export function SendBCSBeep(message: BCSMessageContent, target: number, anyway = false): void {
    if (ServerIsConnected) {
        ServerSend("AccountBeep", {
            MemberNumber: target,
            BeepType: anyway ? "Leash" : "BCS",
            // Leaves out the room
            IsSecret: true,
            Message: { BCS: message },
        } as unknown as ServerAccountBeepRequest);
    }
}

export function GetBCSMessageFromBeep(beep: unknown): BCSMessageContent | null {
    const content = (beep as { Message?: { BCS?: Partial<BCSMessageContent> } } | null | undefined)?.Message?.BCS;
    return typeof content?.message === "string" ? content as BCSMessageContent : null;
}

/** Sends an action-style message visible in chat, to the room or one character. */
export function SendAction(content: string, target?: Character, dictionary: ChatMessageDictionary = []): void {
    // The activity lookup for "BCSAction" intentionally misses; the dictionary
    // entry's Tag matches BC's missing-text fallback exactly, so our Text is
    // substituted in as the whole rendered message.
    ServerSend("ChatRoomChat", {
        Content: "BCSAction",
        Type: "Activity",
        Dictionary: [{
            Tag: `MISSING TEXT IN "ActivityDictionary.csv": BCSAction`,
            Text: content,
        }, ...dictionary],
        Target: target?.MemberNumber,
    } as unknown as ServerChatRoomMessage);
}

/** Sends an emote to the room or one character. */
export function SendEmote(content: string, target?: Character): void {
    ServerSend("ChatRoomChat", {
        Content: content,
        Type: "Emote",
        Target: target?.MemberNumber,
    });
}

/** HTML-escapes a string so it renders as plain text in the notify sinks below. */
export function EscapeHtml(text: string): string {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Formats a remote rejection reason for a notify message: ": <reason>" or a
 * bare ".". The reason is attacker-controlled, so it is length-capped here
 * and escaped by the BCSNotifyPlayer sink - use that sink (or EscapeHtml)
 * rather than interpolating `content.reason` into raw HTML.
 */
export function SafeReasonSuffix(reason: unknown): string {
    return typeof reason === "string" ? `: ${reason.slice(0, 200)}` : ".";
}

/** What people in the club call this character. */
export function nameOf(C: Character): string {
    return C.Nickname || C.Name;
}

/** Someone's BCS did not take a change. That is about permissions: the person themselves said nothing. */
export function NotifyRefused(from: Character, what: string, reason: unknown): void {
    BCSNotifyPlayer(`${nameOf(from)}'s BCS did not accept your ${what}${SafeReasonSuffix(typeof reason === "string" && reason.startsWith("no permission")
        ? "you are not allowed to do that there. They decide who may, under Permissions in their BCS." : reason)}`);
}

/** Displays text to the local player only, in BCS's muted purple style. */
export function NotifyPlayer(content: string, timeout?: number): void {
    const darkTheme = Player.ChatSettings?.ColorTheme === "Dark" || Player.ChatSettings?.ColorTheme === "Dark2";
    const background = darkTheme ? "#44295a" : "#f0e8f8";
    const color = darkTheme ? "#f0e8f8" : "#2a1537";
    ChatRoomSendLocal(
        `<p style='background-color:${background};color:${color};border-left:3px solid #a34df0;`
        + `padding:2px 6px;margin-bottom:0.25em;margin-top:0'>${content}</p>`,
        timeout,
    );
}

/**
 * Displays plain text to the local player, marked as coming from BCS.
 * The content is HTML-escaped here: NotifyPlayer renders innerHTML and most
 * callers interpolate attacker-controlled strings (names, titles, reasons).
 * Use NotifyPlayer or BCSNotifyLines directly for intentional markup.
 */
export function BCSNotifyPlayer(content: string, timeout?: number): void {
    NotifyPlayer(`BCS: ${EscapeHtml(content)}`, timeout);
}

export function chatInSight(): boolean {
    return ServerPlayerIsInChatRoom() && CurrentScreen === "ChatRoom" && CurrentCharacter === null;
}

/**
 * Something the player has to see right now, like what just stopped them. The
 * chat is not in sight outside a room or behind an open menu, so there it also
 * comes as a pop-up.
 */
export function TellPlayer(content: string): void {
    BCSNotifyPlayer(content);
    if (!chatInSight()) {
        InfoBeep(`BCS: ${content}`, Math.min(15_000, 4000 + content.length * 50));
    }
}

/**
 * Multi-line local notice in the boxed style update messages use: every line
 * is its own chat row with a bold [BCS] prefix and italic text, in BCS's
 * purple scheme. Lines may contain HTML (links). Room-only - ChatRoomSendLocal
 * no-ops elsewhere, so callers must handle the out-of-room case themselves.
 */
export function BCSNotifyLines(lines: string[], timeout?: number): void {
    const darkTheme = Player.ChatSettings?.ColorTheme === "Dark" || Player.ChatSettings?.ColorTheme === "Dark2";
    const background = darkTheme ? "#150c1d" : "#f0e8f8";
    const color = darkTheme ? "#f0e8f8" : "#2a1537";
    for (const line of lines) {
        ChatRoomSendLocal(
            `<p style='background-color:${background};color:${color};`
            + "border:1px solid #a34df0;border-left:4px solid #a34df0;"
            + "padding:3px 8px;margin-top:0.15em;margin-bottom:0.15em;font-style:italic'>"
            + `<span style='color:${darkTheme ? "#f07ad6" : "#a81c8c"};font-weight:bold;font-style:normal'>[BCS]</span> ${line}</p>`,
            timeout,
        );
    }
}

/**
 * Finds a character in the chat room by member number, name, or nickname
 * (case-insensitive; member number wins on ambiguity).
 */
export function FindCharacterInRoom(search: string | number, {
    MemberNumber = true,
    Nickname = true,
    Name = true,
} = {}): Character | null {
    const query = search.toString().toLocaleLowerCase();
    for (const character of ChatRoomCharacter) {
        if (
            (MemberNumber && character.MemberNumber === Number(query))
            || (Nickname && character.Nickname?.toLocaleLowerCase() === query)
            || (Name && character.Name.toLocaleLowerCase() === query)
        ) {
            return character;
        }
    }
    return null;
}

export function MemberNumberToName(member: number, notFound: string = "Unknown"): string {
    if (member === Player.MemberNumber) {
        return nameOf(Player);
    }
    const inRoom = FindCharacterInRoom(member, { MemberNumber: true, Nickname: false, Name: false });
    // Offline and not a friend: fall back to the persistent member cache
    return (inRoom && nameOf(inRoom)) ?? Player.FriendNames?.get(member) ?? knownMember(member)?.name ?? notFound;
}

export function ArrayToReadableString(arr: string[]): string {
    if (arr.length <= 1) {
        return arr[0] ?? "";
    }
    if (arr.length === 2) {
        return `${arr[0]} and ${arr[1]}`;
    }
    return `${arr.slice(0, -1).join(", ")}, and ${arr[arr.length - 1]}`;
}

type MessageAction = (sender: Character, content: BCSMessageContent) => void;

interface SyncListener {
    /** Slug of the owning module (listeners are removed when it unloads) */
    owner: string;
    message: string;
    action: MessageAction;
}

const syncListeners: SyncListener[] = [];

/** Registers a handler for an incoming BCS message type. */
export function AddSyncListener(owner: string, message: string, action: MessageAction): void {
    syncListeners.push({ owner, message, action });
}

/** Removes every listener owned by the given module slug. */
export function RemoveSyncListeners(owner: string): void {
    for (let i = syncListeners.length - 1; i >= 0; i--) {
        if (syncListeners[i]!.owner === owner) {
            syncListeners.splice(i, 1);
        }
    }
}

/** Registered listener descriptions, for diagnostics (/bcs debug). */
export function ListSyncListeners(): string[] {
    return syncListeners.map((l) => `${l.owner}: ${l.message}`);
}

/** @internal Dispatches an incoming BCS message to all matching listeners. */
export function DispatchBCSMessage(sender: Character, content: BCSMessageContent): void {
    for (const listener of [...syncListeners]) {
        if (listener.message === content.message) {
            try {
                listener.action(sender, content);
            } catch (e) {
                err(`Sync listener for "${content.message}" (${listener.owner}) failed:`, e);
            }
        }
    }
}
