/**
 * BCS mini modals: DOM-based (not canvas), so they work anywhere - including
 * during login/storage init before any BCS screen exists - and on top of any
 * game screen. Promise-based replacements for alert/confirm/prompt.
 * Calls are queued; only one modal shows at a time.
 */

interface ModalOptions {
    text: string;
    /** Button labels; the first is the affirmative (Enter), the last cancels (Escape) */
    buttons: string[];
    input?: { value?: string; maxLength?: number };
    /**
     * The question comes from someone else and pops up out of nowhere: it
     * must not take the focus (an Enter meant for the chat would answer it),
     * and without an answer it counts as the last button after this long.
     */
    unansweredAfter?: number;
    /** Takes the question back; it then counts as the last button */
    withdrawn?: AbortSignal;
    /** For what cannot be undone: red, with the word "Warning" on top, and Enter does not confirm it */
    danger?: boolean;
    /** Has to be typed into the input before the affirmative button works */
    word?: string;
}

interface ModalResult {
    button: string;
    value: string;
}

let queue: Promise<unknown> = Promise.resolve();
let openModals = 0;

/** Whether a BCS DOM dialog is on screen (its own Esc/Enter handling wins then). */
export function modalOpen(): boolean {
    return openModals > 0;
}

function buildModal(options: ModalOptions, resolve: (result: ModalResult) => void): void {
    const cancel = options.buttons[options.buttons.length - 1]!;
    if (options.withdrawn?.aborted) {
        resolve({ button: cancel, value: "" });
        return;
    }
    const overlay = document.createElement("div");
    overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.55);"
        + "z-index:100000;display:flex;align-items:center;justify-content:center;";

    const card = document.createElement("div");
    // Focusable so the modal actually holds keyboard focus - the key
    // handler below only acts while it does
    card.tabIndex = -1;
    const edge = options.danger ? "#e05252" : "#a34df0";
    card.style.cssText = `outline:none;background:#150c1d;color:#f0e8f8;border:1px solid ${edge};border-left:5px solid ${edge};`
        + "border-radius:8px;max-width:min(520px,calc(100vw - 24px));min-width:min(340px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow-y:auto;box-sizing:border-box;"
        + "padding:20px 24px;font-family:system-ui,sans-serif;font-size:17px;line-height:1.5;"
        + "box-shadow:0 8px 40px rgba(0,0,0,0.6);";

    const title = document.createElement("div");
    title.textContent = options.danger ? "BCS - Warning" : "BCS";
    title.style.cssText = `color:${options.danger ? "#e05252" : "#c42aa6"};font-weight:600;margin-bottom:8px;`;
    card.appendChild(title);

    const text = document.createElement("div");
    text.textContent = options.text;
    text.style.cssText = "white-space:pre-wrap;margin-bottom:16px;";
    card.appendChild(text);

    let input: HTMLInputElement | null = null;
    if (options.input) {
        input = document.createElement("input");
        input.type = "text";
        input.value = options.input.value ?? "";
        input.maxLength = options.input.maxLength ?? 300;
        input.style.cssText = "width:100%;box-sizing:border-box;background:#1a1520;color:#f0e8f8;"
            + "border:1px solid #a34df0;border-radius:4px;padding:8px 10px;font-size:16px;"
            + "margin-bottom:16px;outline:none;";
        card.appendChild(input);
    }

    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:10px;justify-content:flex-end;";

    let unanswered: ReturnType<typeof setTimeout> | undefined;
    const finish = (button: string): void => {
        clearTimeout(unanswered);
        options.withdrawn?.removeEventListener("abort", takeBack);
        openModals--;
        document.removeEventListener("keydown", onKey, true);
        overlay.remove();
        resolve({ button, value: input?.value ?? "" });
    };

    const takeBack = (): void => finish(cancel);
    options.withdrawn?.addEventListener("abort", takeBack);

    const typed = (): boolean => options.word === undefined || input?.value.trim().toUpperCase() === options.word;
    options.buttons.forEach((label, i) => {
        const btn = document.createElement("button");
        btn.textContent = label;
        const affirmative = i === 0;
        const background = affirmative ? (options.danger ? "#c94f4f" : "#a34df0") : "#44295a";
        btn.style.cssText = `background:${background};color:#fff;border:none;border-radius:4px;`
            + "padding:8px 18px;font-size:16px;cursor:pointer;font-family:inherit;";
        btn.addEventListener("click", () => {
            if (!affirmative || typed()) {
                finish(label);
            }
        });
        row.appendChild(btn);
        if (affirmative && options.word !== undefined) {
            const follow = (): void => {
                btn.disabled = !typed();
                btn.style.opacity = btn.disabled ? "0.4" : "1";
            };
            input?.addEventListener("input", follow);
            follow();
        }
    });
    card.appendChild(row);

    const onKey = (event: KeyboardEvent): void => {
        // Only steal keys while focus is actually inside the modal - a stray
        // Enter meant for BC's chat must not confirm a dialog (a destructive
        // one especially: those take no Enter at all), nor a stray Escape
        // silently dismiss one
        if (!overlay.contains(document.activeElement)) {
            return;
        }
        if (event.key === "Enter" && options.danger !== true && options.unansweredAfter === undefined && options.word === undefined) {
            event.stopPropagation();
            finish(options.buttons[0]!);
        } else if (event.key === "Escape") {
            event.stopPropagation();
            finish(cancel);
        }
    };
    document.addEventListener("keydown", onKey, true);

    overlay.appendChild(card);
    document.body.appendChild(overlay);
    openModals++;
    if (options.unansweredAfter !== undefined) {
        unanswered = setTimeout(() => finish(cancel), options.unansweredAfter);
        // Something to type only comes right after a yes to the question before it
        if (options.word === undefined) {
            return;
        }
    }
    (input ?? card).focus();
    input?.select();
}

function showModal(options: ModalOptions): Promise<ModalResult> {
    const result = queue.then(() => new Promise<ModalResult>((resolve) => buildModal(options, resolve)));
    queue = result.catch(() => undefined);
    return result;
}

/** alert() replacement. */
export function modalInfo(text: string): Promise<void> {
    return showModal({ text, buttons: ["OK"] }).then(() => undefined);
}

/** confirm() replacement; true when confirmed. */
export function modalConfirm(text: string, danger = false): Promise<boolean> {
    return showModal({ text, buttons: ["Yes", "Cancel"], danger }).then((r) => r.button === "Yes");
}

/** A yes/no question on behalf of someone else; no answer within the time means no. */
export function modalAsk(text: string, unansweredAfter: number, withdrawn?: AbortSignal, danger = false, buttons: [yes: string, no: string] = ["Yes", "No"]): Promise<boolean> {
    return showModal({ text, buttons, unansweredAfter, withdrawn, danger }).then((r) => r.button === buttons[0]);
}

/** For what cannot be undone: `yes` works only once the word is typed. No answer within the time means no. */
export function modalTyped(text: string, word: string, yes: string, unansweredAfter: number): Promise<boolean> {
    return showModal({ text, buttons: [yes, "Cancel"], danger: true, input: { maxLength: 40 }, word, unansweredAfter })
        .then((r) => r.button === yes);
}

/** prompt() replacement; null when cancelled. */
export function modalPrompt(text: string, value = "", maxLength = 300): Promise<string | null> {
    return showModal({ text, buttons: ["OK", "Cancel"], input: { value, maxLength } })
        .then((r) => (r.button === "OK" ? r.value : null));
}

/** Multi-button choice; resolves to the clicked label (Escape picks the last). */
export function modalChoice(text: string, buttons: string[]): Promise<string> {
    return showModal({ text, buttons }).then((r) => r.button);
}

export interface ListEditorOptions {
    title: string;
    entries: string[];
    /** Noun for one entry, used on the add button ("word", "sentence", ...) */
    entryLabel?: string;
    maxChars?: number;
    maxEntries?: number;
    canEdit: boolean;
}

/**
 * Row editor for string-list settings: one input per entry with a remove
 * button, plus an add row. Resolves with the new entries on Save, or null
 * when cancelled (or when the viewer cannot edit).
 */
export function modalListEditor(options: ListEditorOptions): Promise<string[] | null> {
    const run = (): Promise<string[] | null> => new Promise((resolve) => {
        const maxEntries = options.maxEntries ?? 50;
        const overlay = document.createElement("div");
        overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.55);"
            + "z-index:100000;display:flex;align-items:center;justify-content:center;";

        const card = document.createElement("div");
        card.style.cssText = "background:#150c1d;color:#f0e8f8;border:1px solid #a34df0;"
            + "border-left:5px solid #a34df0;border-radius:8px;width:min(560px,calc(100vw - 24px));box-sizing:border-box;max-height:80vh;"
            + "display:flex;flex-direction:column;"
            + "padding:20px 24px;font-family:system-ui,sans-serif;font-size:17px;line-height:1.5;"
            + "box-shadow:0 8px 40px rgba(0,0,0,0.6);";

        const title = document.createElement("div");
        title.textContent = `BCS - ${options.title}`;
        title.style.cssText = "color:#c42aa6;font-weight:600;margin-bottom:12px;";
        card.appendChild(title);

        const rows = document.createElement("div");
        rows.style.cssText = "overflow-y:auto;display:flex;flex-direction:column;gap:8px;margin-bottom:12px;";
        card.appendChild(rows);

        const rowInputs = new Set<HTMLInputElement>();
        const addRow = (value: string): void => {
            if (rowInputs.size >= maxEntries) {
                return;
            }
            const row = document.createElement("div");
            row.style.cssText = "display:flex;gap:8px;align-items:center;";
            const input = document.createElement("input");
            input.type = "text";
            input.value = value;
            input.maxLength = options.maxChars ?? 200;
            input.disabled = !options.canEdit;
            input.style.cssText = "flex:1;box-sizing:border-box;background:#1a1520;color:#f0e8f8;"
                + "border:1px solid #a34df0;border-radius:4px;padding:6px 10px;font-size:16px;outline:none;";
            row.appendChild(input);
            rowInputs.add(input);
            if (options.canEdit) {
                const remove = document.createElement("button");
                remove.textContent = "✕";
                remove.title = "Remove";
                remove.style.cssText = "background:#44295a;color:#fff;border:none;border-radius:4px;"
                    + "padding:6px 12px;font-size:16px;cursor:pointer;font-family:inherit;";
                remove.addEventListener("click", () => {
                    rowInputs.delete(input);
                    row.remove();
                });
                row.appendChild(remove);
            }
            rows.appendChild(row);
            return;
        };
        options.entries.forEach(addRow);

        if (options.canEdit) {
            const add = document.createElement("button");
            add.textContent = `+ Add ${options.entryLabel ?? "entry"}`;
            add.style.cssText = "background:#44295a;color:#fff;border:1px dashed #a34df0;border-radius:4px;"
                + "padding:6px 12px;font-size:16px;cursor:pointer;font-family:inherit;margin-bottom:16px;align-self:flex-start;";
            add.addEventListener("click", () => {
                addRow("");
                const inputs = [...rowInputs];
                inputs[inputs.length - 1]?.focus();
            });
            card.appendChild(add);
        }

        const buttonRow = document.createElement("div");
        buttonRow.style.cssText = "display:flex;gap:10px;justify-content:flex-end;";
        const finish = (save: boolean): void => {
            document.removeEventListener("keydown", onKey, true);
            const values = save
                ? [...rowInputs].map((input) => input.value.trim()).filter((v) => v.length > 0)
                : null;
            overlay.remove();
            resolve(values);
        };
        const onKey = (event: KeyboardEvent): void => {
            if (event.key === "Escape") {
                event.stopPropagation();
                finish(false);
            }
        };
        document.addEventListener("keydown", onKey, true);

        const labels: [string, boolean][] = options.canEdit ? [["Save", true], ["Cancel", false]] : [["Close", false]];
        for (const [label, save] of labels) {
            const btn = document.createElement("button");
            btn.textContent = label;
            btn.style.cssText = `background:${save ? "#a34df0" : "#44295a"};color:#fff;border:none;border-radius:4px;`
                + "padding:8px 18px;font-size:16px;cursor:pointer;font-family:inherit;";
            btn.addEventListener("click", () => finish(save));
            buttonRow.appendChild(btn);
        }
        card.appendChild(buttonRow);

        overlay.appendChild(card);
        document.body.appendChild(overlay);
    });
    const result = queue.then(run);
    queue = result.catch(() => undefined);
    return result;
}
