import { BCSNotifyPlayer } from "@/utils/Messaging";
import { modalPrompt } from "@/gui/Modal";

const CODE_PREFIX = "BCS1";
const MAX_CODE_LENGTH = 30_000;
/**
 * Cap on the DECOMPRESSED payload: LZ codes expand super-linearly, so a
 * 30KB code crafted as a decompression bomb could otherwise freeze the tab
 * inside JSON.parse. Far above any legitimate export.
 */
const MAX_DECOMPRESSED_LENGTH = 2_000_000;

/** Encodes a payload as a shareable `BCS1:<type>:<data>` code. */
export function encodeExport(type: string, payload: unknown): string {
    return `${CODE_PREFIX}:${type}:${LZString.compressToBase64(JSON.stringify(payload))}`;
}

/** Decodes a `BCS1:` code; null when malformed or not of the expected type. */
export function decodeExport(code: string, expectedType: string): unknown | null {
    // Chat programs break long lines, and codes get pasted with what was around them
    const trimmed = code.replace(/[\s`]+/g, "");
    if (trimmed.length > MAX_CODE_LENGTH) {
        return null;
    }
    const match = new RegExp(`^${CODE_PREFIX}:([a-z]+):([A-Za-z0-9+/=]+)$`).exec(trimmed);
    if (!match || match[1] !== expectedType) {
        return null;
    }
    try {
        const json = LZString.decompressFromBase64(match[2]!);
        if (!json || json.length > MAX_DECOMPRESSED_LENGTH) {
            return null;
        }
        return JSON.parse(json) as unknown;
    } catch {
        return null;
    }
}

const KINDS: Record<string, string> = { rules: "rules", curses: "curses", relationships: "names", presets: "presets", all: "everything" };

/** What a code holds that was pasted in the wrong place, in the player's words; null when it is no code of ours. */
export function codeKind(code: string): string | null {
    return KINDS[/^\s*`*BCS1:([a-z]+):/.exec(code)?.[1] ?? ""] ?? null;
}

/** Puts text on the clipboard; false when the browser does not let us. */
export async function copyText(text: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        return false;
    }
}

/** Gives the player a file to keep; false when the browser does not let us. */
export function saveAsFile(name: string, text: string): boolean {
    try {
        const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = name;
        link.click();
        // The browser needs it until the file is written
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        return true;
    } catch {
        return false;
    }
}

/** Copies a code to the clipboard, falling back to a copyable modal. */
export function copyExportCode(code: string): void {
    // decodeExport rejects oversized codes - handing out one nobody can
    // import would be a silent trap
    if (code.length > MAX_CODE_LENGTH) {
        BCSNotifyPlayer("This export is too large to be imported - trim some data (e.g. export categories separately) and try again.");
        return;
    }
    void copyText(code).then((copied) => (copied
        ? BCSNotifyPlayer("Export code copied to clipboard.")
        : void modalPrompt("Copy the export code:", code, 40_000)));
}
