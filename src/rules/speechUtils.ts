/** Splits a message into in-character and OOC (parenthesized) segments. */
export function splitSpeech(content: string): { text: string; ooc: boolean }[] {
    const ranges = [...SpeechGetOOCRanges(content)].sort((a, b) => a.start - b.start);
    const parts: { text: string; ooc: boolean }[] = [];
    let pos = 0;
    for (const range of ranges) {
        if (range.start > pos) {
            parts.push({ text: content.slice(pos, range.start), ooc: false });
        }
        parts.push({ text: content.slice(range.start, range.start + range.length), ooc: true });
        pos = range.start + range.length;
    }
    if (pos < content.length) {
        parts.push({ text: content.slice(pos), ooc: false });
    }
    return parts;
}

/** The in-character portion of a message. */
export function spokenText(content: string): string {
    return splitSpeech(content).filter((p) => !p.ooc).map((p) => p.text).join(" ").trim();
}

/** Applies a transform to the in-character segments only. */
export function transformSpoken(content: string, transform: (text: string) => string): string {
    return splitSpeech(content).map((p) => (p.ooc ? p.text : transform(p.text))).join("");
}

/** Parses a comma-separated, case-insensitive word/phrase list. */
export function parseWordList(raw: string): string[] {
    return raw
        .split(",")
        .map((w) => w.trim().toLocaleLowerCase())
        .filter((w) => w.length > 0);
}

export function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Case-insensitive word-boundary match. */
export function containsWord(text: string, word: string): boolean {
    return new RegExp(`(^|\\W)${escapeRegExp(word)}($|\\W)`, "i").test(text);
}

/** Words of a text, letters only (punctuation stripped per word). */
export function lettersOfWords(text: string): string[] {
    return text
        .split(/\s+/)
        .map((w) => w.replace(/[^\p{L}'-]/gu, ""))
        .filter((w) => w.length > 0);
}

/** What was typed, by the message that goes out: the game garbles before it sends (gags, stutter). */
const typed = new WeakMap<object, string>();

export function rememberTyped(message: object, text: string): void {
    typed.set(message, text);
}

/** The words the player meant to say. Rules about words judge these: nobody can say "Miss" clearly through a gag. */
export function meantText(message: { Content?: string }): string {
    return typed.get(message) ?? message.Content ?? "";
}

let ruleSendDepth = 0;

/**
 * Runs a rule-originated ServerSend (greeting, farewell, AFK auto-reply)
 * with the speech-rule exemption: the ServerSend hooks below skip
 * enforcement for it, so a message a rule sends on the player's behalf is
 * never blocked, transformed, logged or punished by another rule.
 */
export function sendAsRule(send: () => void): void {
    ruleSendDepth++;
    try {
        send();
    } finally {
        ruleSendDepth--;
    }
}

/** Says something for a rule or an order: rules about speaking do not stop it, a gag still muffles it. */
export function sayAsRule(text: string): void {
    sendAsRule(() => ServerSend("ChatRoomChat", ChatRoomGenerateChatRoomChatMessage("Chat", text)));
}

/** Whether the ServerSend currently being hooked was sent by a rule. */
export function isRuleSend(): boolean {
    return ruleSendDepth > 0;
}

/** Extracts an outgoing ChatRoomChat payload when it is a spoken message. Rule-originated sends are exempt (never "spoken"). */
export function spokenPayload(args: unknown[], types: string[] = ["Chat", "Whisper"]): { Type: string; Content: string } | null {
    if (ruleSendDepth > 0) {
        return null;
    }
    const [event, data] = args as [string, { Type?: string; Content?: string }];
    if (event !== "ChatRoomChat" || typeof data?.Content !== "string" || !types.includes(data.Type ?? "")) {
        return null;
    }
    return data as { Type: string; Content: string };
}
