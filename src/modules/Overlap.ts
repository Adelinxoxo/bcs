import { ModuleInstance } from "@/system/module/ModuleInstance";
import { ModuleConfig } from "@/system/module/ModuleTypes";
import { BCS_AUTHOR, BCS_VERSION } from "@/system/Constants";
import { debug } from "@/system/Console";
import { BCSNotifyPlayer } from "@/utils/Messaging";
import type Core from "@/modules/Core";
import type Curses from "@/modules/Curses";
import type Rules from "@/modules/Rules";

const TICK_MS = 5000;
/** BCX said no: its own permissions decide, so do not keep asking. */
const ASK_AGAIN_MS = 5 * 60_000;

type Kind = "rules" | "curses";
const KINDS: readonly Kind[] = ["rules", "curses"];

/**
 * When BCS leads, or the player is held to something: a rule or curse that is on
 * in BCS is switched off in BCX for as long, so nothing happens twice. This goes through BCX's
 * own interface, as the player, so BCX still refuses what its permissions
 * forbid. What was switched off is saved, to switch exactly that back on.
 */
export default class Overlap extends ModuleInstance {

    protected readonly SystemConfig: ModuleConfig = {
        Name: "Overlap",
        Version: BCS_VERSION,
        Author: BCS_AUTHOR,
        Description: "Keeps BCS and BCX from doing the same thing twice",
        Active: true,
        HoverText: "",
        PublicData: false,
        Reference: "overlap",
    };

    override get Defaults(): Record<string, unknown> {
        return { rules: [], curses: [] };
    }

    private busy = false;
    private ended = false;
    private readonly refused = new Map<string, number>();

    private paused(kind: Kind): string[] {
        const raw = this.Data[kind];
        return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : [];
    }

    /** What BCS has on right now, by the name BCX gives it. */
    private wanted(kind: Kind): string[] {
        if (this.ended) {
            return [];
        }
        if (kind === "rules") {
            return this.ModuleManager.getModule<Rules>("rules")?.bcxTwins() ?? [];
        }
        const core = this.ModuleManager.getModule<Core>("core");
        return core?.bcsLeads() === true || core?.isHeld() === true
            ? this.ModuleManager.getModule<Curses>("curses")?.activeGroups() ?? [] : [];
    }

    /** Whether BCX may still let go of this curse: BCS wants it, and BCX has not said no. */
    mayTakeCurse(group: string): boolean {
        return this.wanted("curses").includes(group) && Date.now() >= (this.refused.get(`curses.${group}`) ?? 0);
    }

    private isOnInBCX(api: BCX_ModAPI, kind: Kind, id: string): boolean {
        try {
            return kind === "rules"
                ? (api.getRuleState(id)?.condition as { active?: boolean } | null | undefined)?.active === true
                : api.getCurseInfo(id as AssetGroupName)?.active === true;
        } catch {
            return false;
        }
    }

    private nameOf(kind: Kind, id: string): string {
        return (kind === "rules"
            ? this.ModuleManager.getModule<Rules>("rules")?.nameOfBCXTwin(id)
            : AssetGroup.find((group) => group.Name === id)?.Description) ?? id;
    }

    private async switchInBCX(api: BCX_ModAPI, kind: Kind, ids: string[], active: boolean): Promise<void> {
        await api.sendQuery("conditionUpdateMultiple", { category: kind, conditions: ids, data: { active } }, "Player");
    }

    /** Brings BCX in line with what BCS has on. */
    async sync(now = Date.now()): Promise<void> {
        if (this.busy || !this.SDK.bcxInstalled()) {
            return;
        }
        this.busy = true;
        try {
            const api = this.SDK.bcxAPI();
            if (api) {
                for (const kind of KINDS) {
                    await this.pause(api, kind, now);
                    await this.resume(api, kind);
                }
            }
        } catch (e) {
            // BCX did not answer: what is saved stays, and the next look tries again
            debug("BCX could not be brought in line:", e);
        } finally {
            this.busy = false;
        }
    }

    private async pause(api: BCX_ModAPI, kind: Kind, now: number): Promise<void> {
        const ids = this.wanted(kind).filter((id) =>
            this.isOnInBCX(api, kind, id) && now >= (this.refused.get(`${kind}.${id}`) ?? 0));
        if (ids.length === 0) {
            return;
        }
        // Saved first: a crash in between must not leave them off for good
        const before = this.paused(kind);
        this.Data[kind] = [...new Set([...before, ...ids])];
        await this.switchInBCX(api, kind, ids, false);
        const kept = ids.filter((id) => this.isOnInBCX(api, kind, id));
        kept.forEach((id) => this.refused.set(`${kind}.${id}`, now + ASK_AGAIN_MS));
        this.Data[kind] = this.paused(kind).filter((id) => !kept.includes(id));
        const off = ids.filter((id) => !kept.includes(id));
        if (off.length > 0) {
            BCSNotifyPlayer(`BCS takes care of this now, so it is off in BCX: ${this.list(kind, off)}.`);
        }
    }

    private async resume(api: BCX_ModAPI, kind: Kind): Promise<void> {
        const wanted = this.wanted(kind);
        const ids = this.paused(kind).filter((id) => !wanted.includes(id));
        if (ids.length === 0) {
            return;
        }
        await this.switchInBCX(api, kind, ids, true);
        this.Data[kind] = this.paused(kind).filter((id) => !ids.includes(id));
        BCSNotifyPlayer(`Back to how it was in BCX: ${this.list(kind, ids)}.`);
    }

    private list(kind: Kind, ids: string[]): string {
        const names = ids.slice(0, 5).map((id) => this.nameOf(kind, id)).join(", ");
        return ids.length > 5 ? `${names} and ${ids.length - 5} more` : names;
    }

    /** Before BCS forgets everything: BCX gets back what was switched off. */
    async giveBack(): Promise<void> {
        this.ended = true;
        for (let i = 0; i < 20 && this.busy; i++) {
            await new Promise((done) => setTimeout(done, 100));
        }
        await this.sync();
    }

    private timer: ReturnType<typeof setInterval> | null = null;

    override Load(): void {
        this.timer = setInterval(() => void this.sync(), TICK_MS);
    }

    override Unload(): void {
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
        super.Unload();
    }
}
