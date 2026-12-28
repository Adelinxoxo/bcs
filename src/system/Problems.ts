/**
 * What went wrong in BCS since it was started, for the report a player can copy.
 * It is kept in memory only and goes nowhere by itself.
 */
export interface Problem {
    /** The last time it happened */
    at: number;
    what: string;
    times: number;
}

const MAX_PROBLEMS = 8;
const MAX_LINES = 5;
const MAX_LENGTH = 600;
const problems: Problem[] = [];

/** The file a line of a stack trace points at, without where in it. */
function fileOf(line: string): string | null {
    return /(?:^|[(@\s])([^()\s@]+?)(?:\?[^()\s:]*)?:\d+:\d+\)?\s*$/.exec(line)?.[1] ?? null;
}

const firstFile = (stack: string | undefined): string | null =>
    (stack ?? "").split("\n").map(fileOf).find((file) => file !== null) ?? null;

/** Where BCS itself runs from: a bookmark, the userscript and FUSAM all load the same file. */
const OWN_FILE = firstFile(new Error("where am I").stack);

/** Whether it was thrown by BCS, and not by the game or another add-on that BCS was only called from. */
export function isOurs(error: unknown, own = OWN_FILE): boolean {
    return own !== null && error instanceof Error && firstFile(error.stack) === own;
}

function describe(value: unknown): string {
    if (value instanceof Error) {
        const lines = (value.stack ?? "").split("\n").map((line) => line.trim()).filter((line) => fileOf(line) !== null)
            // Only the name of the file: where it lies says nothing, and makes it hard to read
            .map((line) => line.replace(/[a-z-]+:\/\/[^\s()]*\/([^/\s()?]*)(?:\?[^\s():]*)?(?=:\d+:\d+)/g, "$1"));
        return [`${value.name}: ${value.message}`, ...lines.slice(0, MAX_LINES)].join("\n");
    }
    // Anything else could hold what somebody said or wears
    return typeof value === "string" ? value : "";
}

/** Remembers it. False when the same thing happened before: then it is only counted. */
export function noteProblem(...parts: unknown[]): boolean {
    const what = parts.map(describe).filter((part) => part !== "").join(" ").slice(0, MAX_LENGTH);
    const known = problems.find((problem) => problem.what === what);
    if (what === "") {
        return false;
    }
    if (known) {
        known.at = Date.now();
        known.times++;
        return false;
    }
    problems.push({ at: Date.now(), what, times: 1 });
    problems.splice(0, problems.length - MAX_PROBLEMS);
    return true;
}

export function knownProblems(): readonly Problem[] {
    return problems;
}

export function forgetProblems(): void {
    problems.length = 0;
}

type Next = (args: unknown[]) => unknown;

/**
 * Keeps a mistake of ours out of the game. What BCS hooks into is often what draws the club or takes
 * a message in, and that must not stop because one rule trips. What others throw goes on as always.
 */
export function guarded<T extends (args: never, next: never) => unknown>(name: string, hook: T, report: (...args: unknown[]) => void): T {
    return ((args: unknown[], next: Next) => {
        let reached = false, result: unknown, theirs: { error: unknown } | null = null;
        const onward: Next = (given) => {
            reached = true;
            theirs = null;
            try {
                return result = next(given);
            } catch (error) {
                theirs = { error };
                throw error;
            }
        };
        try {
            return (hook as unknown as (args: unknown[], next: Next) => unknown)(args, onward);
        } catch (error) {
            if ((theirs as { error: unknown } | null)?.error === error) {
                throw error;
            }
            report(`A hook on ${name} broke:`, error);
            return reached ? result : next(args);
        }
    }) as unknown as T;
}

/** Notices what nobody caught. Returns what stops it. */
export function watchForProblems(): () => void {
    const onError = (event: ErrorEvent): void => {
        if (isOurs(event.error)) {
            noteProblem(event.error);
        }
    };
    const onRejection = (event: PromiseRejectionEvent): void => {
        if (isOurs(event.reason)) {
            noteProblem(event.reason);
        }
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
        window.removeEventListener("error", onError);
        window.removeEventListener("unhandledrejection", onRejection);
    };
}
