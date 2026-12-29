import { takesNothing } from "@/system/setup/Setups";
import { Ref, inject, onMounted, onUnmounted, ref } from "vue";
import { BCS_KEY } from "@/ui/nav";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import type { BCSCharacter } from "@/utils/BCSCharacter";
import type { BCS } from "@/index";
import type Rules from "@/modules/Rules";

/**
 * A coarse reactive clock for armed-confirm buttons and countdowns -
 * templates comparing against a plain Date.now() never re-render, so an
 * expired "Confirm ..." button kept its label and silently re-armed
 * instead of executing.
 */
export function useNow(intervalMs = 1000): Ref<number> {
    const now = ref(Date.now());
    let timer: ReturnType<typeof setInterval> | null = null;
    onMounted(() => {
        timer = setInterval(() => {
            now.value = Date.now();
        }, intervalMs);
    });
    onUnmounted(() => {
        if (timer !== null) {
            clearInterval(timer);
        }
    });
    return now;
}

/** The BCS wrapper for a remote member, or null for the own view. */
export function bcsCharacter(member: number | undefined): BCSCharacter | null {
    return member === undefined ? null : getChatroomCharacter(member);
}

/**
 * Bridges BCS's non-reactive module data into Vue: returns a version counter
 * that bumps on every save sync and remote character sync, plus a `touch` to
 * bump after local mutations. Read `version.value` inside a computed and it
 * re-evaluates whenever the underlying data may have changed.
 */
/** Whether somebody has the Dominant setup, and no owner in control. No `member` is the player. */
export function isDominant(core: BCS, member?: number): boolean {
    return member === undefined ? core.ModuleManager.getModule<Rules>("rules")?.Preset === "Dominant"
        : bcsCharacter(member)?.BCSData?.["bets"]?.["dominant"] === true;
}

/** Whether nothing at all can be on somebody, because their BCS is too old for their Dominant setup. */
export function isClosed(member?: number): boolean {
    const character = bcsCharacter(member);
    return character !== null && takesNothing(character);
}

export function useBcsVersion(): { version: ReturnType<typeof ref<number>>; touch: () => void; core: BCS } {
    const core = inject(BCS_KEY)!;
    const version = ref(0);
    const touch = (): void => {
        version.value = (version.value ?? 0) + 1;
    };
    const unsubscribers: (() => void)[] = [];
    onMounted(() => {
        unsubscribers.push(core.Events.on("saveSynced", touch));
        unsubscribers.push(core.Events.on("characterSyncReceived", () => touch()));
        // Remote views re-resolve their target when the room roster changes
        unsubscribers.push(core.Events.on("roomMembersChanged", () => touch()));
        // Remote request-response flows (log/stats/relationships fetches)
        unsubscribers.push(core.Events.on("logReceived", () => touch()));
        unsubscribers.push(core.Events.on("statsReceived", () => touch()));
        unsubscribers.push(core.Events.on("relationshipsReceived", () => touch()));
        unsubscribers.push(core.Events.on("reportsChanged", touch));
    });
    onUnmounted(() => {
        for (const unsubscribe of unsubscribers.splice(0)) {
            unsubscribe();
        }
    });
    return { version, touch, core };
}

/** Someone else's log and the like are not sent by themselves: asks when a page opens, and now and then while it stays open. */
export function useFresh(ask: (() => void) | null): void {
    if (ask === null) {
        return;
    }
    let timer: ReturnType<typeof setInterval>;
    onMounted(() => {
        ask();
        timer = setInterval(() => {
            if (!document.hidden) {
                ask();
            }
        }, 30_000);
    });
    onUnmounted(() => clearInterval(timer));
}
