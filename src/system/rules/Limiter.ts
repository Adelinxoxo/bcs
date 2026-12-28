/** Keeps repeated messages to a bearable amount: each one rarely, and all of them together not too often. */
export class Limiter {

    private readonly last = new Map<string, number>();
    private recent: number[] = [];

    /**
     * @param again - how long the same message stays away, in ms
     * @param most - how many different ones may come `within` this time
     */
    constructor(private readonly again: number, private readonly most: number, private readonly within: number) {}

    /** Whether this may be said now. If so it counts as said. */
    allows(message: string): boolean {
        const now = Date.now();
        const last = this.last.get(message);
        this.recent = this.recent.filter((time) => now - time < this.within);
        if ((last !== undefined && now - last < this.again) || this.recent.length >= this.most) {
            return false;
        }
        this.last.set(message, now);
        this.recent.push(now);
        return true;
    }
}
