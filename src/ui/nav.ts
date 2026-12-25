import { markRaw, reactive } from "vue";
import type { Component, InjectionKey } from "vue";
import type { BCS } from "@/index";
import type { UIWindow } from "@/ui/Shell";

/** One entry on the window's navigation stack. */
export interface NavEntry {
    component: Component;
    title: string;
    props?: Record<string, unknown>;
}

/** Minimal navigation stack for the BCS window (no router needed). */
export class Navigator {

    readonly stack: NavEntry[] = reactive([]);

    push(entry: NavEntry): void {
        // markRaw: component definitions must not be made reactive
        this.stack.push({ ...entry, component: markRaw(entry.component) });
    }

    pop(): void {
        if (this.stack.length > 1) {
            this.stack.pop();
        }
    }

    /** Replaces the whole stack with one root entry (e.g. welcome -> menu). */
    reset(entry: NavEntry): void {
        this.stack.splice(0);
        this.push(entry);
    }

    /** Set by the window frame: shows the first page again. */
    onHome: (() => void) | null = null;

    home(): void {
        this.onHome?.();
    }

    get depth(): number {
        return this.stack.length;
    }
}

export const BCS_KEY: InjectionKey<BCS> = Symbol("bcs");
export const NAV_KEY: InjectionKey<Navigator> = Symbol("bcs-nav");
export const WINDOW_KEY: InjectionKey<UIWindow> = Symbol("bcs-window");
