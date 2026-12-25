export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** "7 days", "24 hours", "5 minutes": rounded up, so it never promises too little. */
export function duration(ms: number): string {
    const [size, unit] = ms > DAY ? [DAY, "day"] : ms > HOUR ? [HOUR, "hour"] : [MINUTE, "minute"];
    const count = Math.max(1, Math.ceil(ms / (size as number)));
    return `${count} ${unit as string}${count === 1 ? "" : "s"}`;
}
