export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** "7 days", "24 hours", "5 minutes": rounded up, so it never promises too little. */
export function duration(ms: number): string {
    const [size, unit] = ms > DAY ? [DAY, "day"] : ms > HOUR ? [HOUR, "hour"] : [MINUTE, "minute"];
    const count = Math.max(1, Math.ceil(ms / (size as number)));
    return `${count} ${unit as string}${count === 1 ? "" : "s"}`;
}

/** The same day, `years` later. */
function yearsLater(since: number, years: number): number {
    const date = new Date(since);
    return date.setFullYear(date.getFullYear() + years);
}

/** How many times the day came around again. */
export function fullYears(since: number, now: number): number {
    const years = new Date(now).getFullYear() - new Date(since).getFullYear();
    return Math.max(0, yearsLater(since, years) > now ? years - 1 : years);
}

/** How long something has lasted: "5 minutes", "3 hours", "12 days", "1 year and 40 days". Only what is complete counts. */
export function lasted(since: number, now: number): string {
    const count = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? "" : "s"}`;
    const ms = Math.max(0, now - since);
    if (ms < HOUR) {
        return count(Math.max(1, Math.floor(ms / MINUTE)), "minute");
    }
    if (ms < DAY) {
        return count(Math.floor(ms / HOUR), "hour");
    }
    const years = fullYears(since, now);
    const days = Math.floor((now - yearsLater(since, years)) / DAY);
    return years < 1 ? count(days, "day") : count(years, "year") + (days > 0 ? ` and ${count(days, "day")}` : "");
}
