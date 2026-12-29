import { placeName } from "@/utils/Places";
import { listed } from "@/system/bets/Cover";
import { ModuleInstance } from "@/system/module/ModuleInstance";
import { ModuleConfig, PermissionDefinition } from "@/system/module/ModuleTypes";
import { BCS_AUTHOR, BCS_VERSION } from "@/system/Constants";
import { Role } from "@/system/Roles";
import {
    isOwnCurse, CURSE_LOCKS, CurseItemSpec, CurseSlotData, adoptRestoredState, captureItemSpec, itemMatchesSpec,
    lockApplicableFor, cursedProperty, wearSpec,
} from "@/system/curses/CurseTypes";
import {
    BCSMessageContent, BCSNotifyPlayer, MemberNumberToName, nameOf, NotifyRefused, SendAction, SendBCSMessage, TellPlayer,
} from "@/utils/Messaging";
import { decodeExport, encodeExport } from "@/utils/ExportImport";
import { CHANGED_BY_OTHERS, jsonClone } from "@/utils/BCUtils";
import { conditionsExpired, conditionsMet, sanitizeConditions } from "@/system/conditions/Conditions";
import type Rules from "@/modules/Rules";
import type Roles from "@/modules/Roles";
import { debug, err } from "@/system/Console";
import type { Originator } from "@/system/module/ModuleTypes";
import type Authority from "@/modules/Authority";
import type Logging from "@/modules/Logging";
import type Core from "@/modules/Core";
import type Overlap from "@/modules/Overlap";

const TICK_MS = 1500;
/** Minimum time between restorations of the same slot, to avoid fighting loops. */
const RESTORE_COOLDOWN_MS = 1200;
/** Minimum time between "reasserted" notifications per slot - restores may repeat, chat spam must not. */
const NOTIFY_COOLDOWN_MS = 10_000;
/** How long somebody else is not told the same thing again. */
const EXPLAIN_AGAIN_MS = 10 * 60_000;
/** Consecutive non-converging restores before a slot's enforcement pauses. */
const MAX_CONSECUTIVE_RESTORES = 4;
/** How long a non-converging slot's enforcement stays paused. */
const SUSPEND_MS = 60_000;

/**
 * Body groups BC lets players customize (skin, hair, eyes, genitals...) -
 * curseable like clothing since 0.14.0, keeping the body identical across
 * outfits. Same gate BCX uses; non-customizable appearance groups stay out.
 */
export function isBodyGroup(group: AssetGroup): boolean {
    return group.Category === "Appearance" && !group.Clothing && group.AllowCustomize;
}

export default class Curses extends ModuleInstance {

    private tickTimer: ReturnType<typeof setInterval> | null = null;
    private readonly lastRestore = new Map<string, number>();
    private readonly lastNotify = new Map<string, number>();
    private lastAnnounce = 0;
    /** Item restorations collected during the current enforcement tick. */
    private tickRestores: { group: string; itemName: string }[] = [];
    /** Items removed by cursed-empty slots during the current enforcement tick. */
    private tickRemovals: { group: string; itemName: string }[] = [];
    /** Locks snapped back shut during the current enforcement tick. */
    private tickRelocks: { group: string; itemName: string }[] = [];
    /** What the player is told about it, all at once: a new outfit can break many curses. */
    private tickNotes: { slot: CurseSlotData; text: string }[] = [];
    /** Whether this tick changed the appearance - flushed as one update at tick end. */
    private tickDirty = false;
    /** Restores since the slot last checked compliant; guards against fight loops. */
    private readonly consecutiveRestores = new Map<string, number>();
    private readonly suspendedUntil = new Map<string, number>();
    /** Slots where a BCX curse overruled ours. */
    private readonly bcxHolds = new Set<string>();
    /** The BCX API survives module toggling; subscribe to it only once. */
    private bcxSubscribed = false;
    /** Groups already notified about yielding to BCX (once per session). */
    private readonly bcxYieldNotified = new Set<string>();

    protected readonly SystemConfig: ModuleConfig = {
        Name: "Curses",
        Version: BCS_VERSION,
        Author: BCS_AUTHOR,
        Description: "Curse item slots so only permitted items can be worn",
        Active: true,
        HoverText: "A cursed slot only accepts its allowed items. Each allowed item has its own "
            + "rules: strict items restore their exact captured state (color, type, crafting), "
            + "loose items just have to be the same item. A slot cursed while empty stays empty. "
            + "A slot can also demand a padlock: if the worn item is unlocked or carries a "
            + "different lock, the required lock snaps shut again.",
        PublicData: true,
        Reference: "curses",
        MenuString: "Curses",
    };

    override get Permissions(): PermissionDefinition[] {
        return [{
            id: "curses.edit",
            label: "Change my curses",
            defaultRole: Role.Mistress,
            defaultSelf: true,
        }];
    }

    override get Defaults(): Record<string, unknown> {
        return { slots: {}, announce: true, ownInDominant: false };
    }

    override get HasGUI(): boolean {
        return true;
    }

    override get SupportsRemote(): boolean {
        return true;
    }

    get Slots(): Record<string, CurseSlotData> {
        return this.Data.slots as Record<string, CurseSlotData>;
    }

    getSlot(group: string): CurseSlotData | undefined {
        return this.Slots[group];
    }

    private get self(): Originator {
        return { member: Player.MemberNumber ?? -1, name: Player.Nickname || Player.Name };
    }

    canEdit(): boolean {
        const authority = this.ModuleManager.getModule<Authority>("authority");
        return authority?.hasPermission(Player.MemberNumber ?? -1, "curses.edit") ?? false;
    }

    /** Shareable code containing the full curse loadout. */
    exportCode(): string {
        return encodeExport("curses", jsonClone(this.Data.slots));
    }

    /** Applies a curses code (merging by slot); returns how many slots were imported. */
    importCode(code: string): number {
        const payload = decodeExport(code, "curses");
        if (typeof payload !== "object" || payload === null) {
            return 0;
        }
        const validGroups = new Set(this.curseableGroups().map((g) => g.Name as string));
        let applied = 0;
        for (const [group, raw] of Object.entries(payload as Record<string, unknown>)) {
            const slot = this.sanitizeSlot(group, raw, validGroups);
            if (slot) {
                // Imports are attributed to the importer, never the code's author
                slot.addedBy = this.self;
                this.Slots[group] = slot;
                applied++;
            }
        }
        if (applied > 0) {
            this.Events.emit("curseChanged", { group: "*", active: true });
        }
        return applied;
    }

    /**
     * Whether a group may be bare. Mandatory body groups (torso, genitals...)
     * can never be empty - "cursed empty", allowEmpty and item removal are
     * all meaningless there and must stay off every path.
     */
    private groupAllowsNone(groupName: string): boolean {
        const group = AssetGroup.find((g) => g.Name === groupName);
        return group?.AllowNone !== false;
    }

    private isBodyGroupName(groupName: string): boolean {
        const group = AssetGroup.find((g) => g.Name === groupName);
        return group !== undefined && isBodyGroup(group);
    }

    private sanitizeSlot(group: string, raw: unknown, validGroups: Set<string>): CurseSlotData | null {
        if (!validGroups.has(group) || typeof raw !== "object" || raw === null) {
            return null;
        }
        const candidate = raw as Partial<CurseSlotData>;
        const items: CurseItemSpec[] = [];
        for (const item of Array.isArray(candidate.items) ? candidate.items.slice(0, 12) : []) {
            if (typeof item !== "object" || item === null) {
                continue;
            }
            const spec = item as Partial<CurseItemSpec>;
            if (typeof spec.asset !== "string" || spec.asset.length > 64 || JSON.stringify(item).length > 10_000) {
                continue;
            }
            items.push({
                asset: spec.asset,
                name: typeof spec.name === "string" ? spec.name.slice(0, 128) : spec.asset,
                strict: spec.strict === true,
                color: spec.color,
                difficulty: typeof spec.difficulty === "number" ? spec.difficulty : undefined,
                property: spec.property,
                craft: spec.craft,
            });
        }
        const lock = typeof candidate.lock === "string"
            && CURSE_LOCKS.some((l) => l.asset !== "" && l.asset === candidate.lock)
            && !this.isBodyGroupName(group)
            ? candidate.lock : undefined;
        return {
            group: group as AssetGroupName,
            active: candidate.active === true,
            allowEmpty: candidate.allowEmpty === true && this.groupAllowsNone(group),
            ...(lock !== undefined ? { lock } : {}),
            items,
        };
    }

    /** Groups that can be cursed: items, clothing and customizable body parts of the player's asset family. */
    curseableGroups(): AssetGroup[] {
        return AssetGroup.filter((g) =>
            g.Family === Player.AssetFamily
            && (g.Category === "Item" || (g.Category === "Appearance" && (g.Clothing || isBodyGroup(g)))),
        );
    }

    /** Curses a slot, capturing its current state: worn item becomes the first allowed item, empty stays empty. */
    addCurse(group: AssetGroupName, by?: Originator): CurseSlotData {
        const existing = this.Slots[group];
        if (existing) {
            return existing;
        }
        const worn = InventoryGet(Player, group);
        const slot: CurseSlotData = {
            group,
            active: true,
            allowEmpty: worn === null,
            items: worn ? [captureItemSpec(worn, true)] : [],
            addedBy: by ?? this.self,
        };
        this.Slots[group] = slot;
        this.Events.emit("curseChanged", { group, active: true });
        return slot;
    }

    removeCurse(group: string): void {
        if (this.Slots[group]) {
            delete this.Slots[group];
            this.Events.emit("curseChanged", { group, active: false });
        }
    }

    setActive(group: string, active: boolean, by?: Originator): void {
        const slot = this.Slots[group];
        if (!slot || slot.active === active) {
            return;
        }
        slot.active = active;
        // As with rules: whoever switches it on is who it comes from
        if (active) {
            slot.addedBy = by ?? this.self;
        }
        this.Events.emit("curseChanged", { group, active });
    }

    /** Switches off what comes from people who have no say over the player any more, or with `all` everything. Returns how many curses. */
    dropOthers(all = false): number {
        const authority = this.ModuleManager.getModule<Authority>("authority");
        const goes = Object.values(this.Slots)
            .filter((slot) => slot.active && (all || authority?.hasSay(slot.addedBy?.member, "curses.edit", slot.group) === false));
        goes.forEach((slot) => this.setActive(slot.group, false));
        return goes.length;
    }

    setAllowEmpty(group: string, value: boolean): void {
        const slot = this.Slots[group];
        if (slot && (!value || this.groupAllowsNone(group))) {
            slot.allowEmpty = value;
        }
    }

    setStrict(group: string, index: number, value: boolean): void {
        const spec = this.Slots[group]?.items[index];
        if (spec) {
            spec.strict = value;
        }
    }

    /** Sets the padlock the slot enforces ("" = none). Inapplicable locks (no owner/lover) may be stored; enforcement waits. */
    setLock(group: string, lock: string): boolean {
        const slot = this.Slots[group];
        if (!slot || !CURSE_LOCKS.some((l) => l.asset === lock)) {
            return false;
        }
        // Body parts take no padlocks
        if (lock !== "" && this.isBodyGroupName(group)) {
            return false;
        }
        if (lock === "") {
            delete slot.lock;
        } else {
            slot.lock = lock;
        }
        return true;
    }

    /** Sets a curse's conditions (sanitized); pass null/{} to clear. */
    setCurseConditions(group: string, raw: unknown): boolean {
        const slot = this.Slots[group];
        if (!slot) {
            return false;
        }
        const sanitized = sanitizeConditions(raw);
        if (sanitized === null) {
            return false;
        }
        if (Object.keys(sanitized).length === 0) {
            delete slot.conditions;
        } else {
            slot.conditions = sanitized;
        }
        return true;
    }

    /** Adds the currently worn item in the slot to its allowed list. */
    addCurrentItem(group: string): boolean {
        const slot = this.Slots[group];
        const worn = slot ? InventoryGet(Player, slot.group) : null;
        if (!slot || !worn) {
            return false;
        }
        if (slot.items.some((s) => itemMatchesSpec(worn, s))) {
            return false;
        }
        slot.items.push(captureItemSpec(worn, true));
        return true;
    }

    removeItem(group: string, index: number): void {
        this.Slots[group]?.items.splice(index, 1);
    }

    /**
     * Adds a catalog-picked item to a cursed slot's allowed list - loose by
     * nature (there is no worn state to capture), so any color/type passes.
     */
    addCatalogItem(group: string, assetName: string): boolean {
        const slot = this.Slots[group];
        const asset = AssetGet(Player.AssetFamily, group as AssetGroupName, assetName);
        if (!slot || !asset || !asset.Wear || asset.IsLock || slot.items.length >= 12) {
            return false;
        }
        // Body specs come from capture only - a loose catalog pick would
        // accept any color (skin tone, hair color), defeating the point
        if (this.isBodyGroupName(group)) {
            return false;
        }
        if (slot.items.some((s) => s.asset === asset.Name)) {
            return false;
        }
        slot.items.push({ asset: asset.Name, name: asset.Description, strict: false });
        return true;
    }

    override get CanDisable(): boolean {
        return true;
    }

    /** Who last touched a cursed place, so they can be told why it does not stay that way. */
    private readonly touchedBy = new Map<string, number>();
    /** When each of them was told, per place. */
    private readonly told = new Map<string, number>();

    private look(group: string): string {
        const worn = InventoryGet(Player, group as AssetGroupName);
        return `${worn?.Asset.Name} ${worn?.Property?.LockedBy}`;
    }

    /** Where the curse comes from and who can lift it. */
    private reasonFor(slot: CurseSlotData, it = "it"): string {
        return `${isOwnCurse(slot, Player.MemberNumber) ? `You cursed ${it} yourself.` : `${slot.addedBy!.name} cursed ${it}.`} ${this.canEdit()
            ? `You can lift ${it} under Curses in your BCS.` : `Whoever controls your BCS can lift ${it}.`}`;
    }

    /** Somebody else took a cursed item off in vain, or put something there. They may not have BCS. */
    private tellToucher(slot: CurseSlotData): void {
        const member = this.touchedBy.get(slot.group);
        this.touchedBy.delete(slot.group);
        const them = member === undefined ? undefined : ChatRoomCharacter.find((C) => C.MemberNumber === member);
        const key = `${member}:${slot.group}`;
        if (!them || Date.now() - (this.told.get(key) ?? -Infinity) < EXPLAIN_AGAIN_MS) {
            return;
        }
        this.told.set(key, Date.now());
        const name = Player.Nickname || Player.Name;
        const may = this.ModuleManager.getModule<Authority>("authority")?.hasPermission(member!, "curses.edit", slot.group) === true;
        SendAction(`There is a curse on ${name}'s ${placeName(slot.group).toLocaleLowerCase()}, so what you did does not last. `
            + (may ? `You can lift the curse in ${name}'s BCS, under Curses.`
                : this.Preset === "Dominant" ? `Only ${name} can lift the curse, or somebody they allow to.` : `Only the people who control ${name} can lift the curse.`), them);
    }

    override Load(): void {
        for (const name of CHANGED_BY_OTHERS) {
            this.addHook(name, 0, (args, next) => {
                const data = args[0] as { Source?: number; SourceMemberNumber?: number } | undefined;
                const from = data?.Source ?? data?.SourceMemberNumber;
                const slots = Object.values(this.Slots).filter((slot) => slot.active);
                if (typeof from !== "number" || from === Player.MemberNumber || slots.length === 0) {
                    return next(args);
                }
                const before = slots.map((slot) => this.look(slot.group));
                const result = next(args);
                slots.forEach((slot, i) => {
                    if (this.look(slot.group) !== before[i]) {
                        this.touchedBy.set(slot.group, from);
                    }
                });
                return result;
            });
        }
        this.migrateCapturedLocks();
        // Until 0.3.0 no curse was in effect in the Dominant setup. What is still on from then must not suddenly take hold
        if (this.Data.ownInDominant !== true) {
            this.Data.ownInDominant = true;
            if (this.Preset === "Dominant") {
                this.dropOthers(true);
            }
        }
        this.tickTimer = setInterval(() => this.check(), TICK_MS);

        this.subscribeBCXCurses();

        // Remote curse management - validated here, never trusting the requester
        this.addSyncListener("CurseCommand", (sender, content) => this.onCurseCommand(sender, content));
        this.addSyncListener("CurseCommandResult", (sender, content) => {
            if (content.ok === false) {
                NotifyRefused(sender, "curse change", content.reason);
            }
        });
    }

    /**
     * One-time save migration: item specs used to capture the whole property
     * blob, padlock included, and strict comparison enforced it incidentally.
     * Lock state now lives in the slot's `lock` setting - seed it from any
     * captured padlock we can enforce, then strip lock state out of the specs.
     */
    private migrateCapturedLocks(): void {
        for (const slot of Object.values(this.Slots)) {
            for (const spec of slot.items) {
                const captured = (spec.property as Record<string, unknown> | undefined)?.["LockedBy"];
                if (slot.lock === undefined && typeof captured === "string"
                    && CURSE_LOCKS.some((l) => l.asset !== "" && l.asset === captured)) {
                    slot.lock = captured;
                }
                const stripped = cursedProperty(spec.property);
                if (JSON.stringify(stripped) !== JSON.stringify(spec.property)) {
                    spec.property = stripped;
                }
            }
        }
    }

    private onCurseCommand(sender: Character, content: BCSMessageContent): void {
        const senderNumber = sender.MemberNumber;
        if (typeof senderNumber !== "number") {
            return;
        }
        const reject = (reason: string): void => {
            SendBCSMessage({ message: "CurseCommandResult", ok: false, group: content.group, reason }, senderNumber);
        };

        const { action, group, index, value } = content;
        if (typeof group !== "string") {
            reject("invalid command");
            return;
        }
        const hardcore = this.ModuleManager.getModule<Core>("core")?.hardcoreSenderBlock(senderNumber);
        if (hardcore) {
            reject(hardcore);
            return;
        }
        const authority = this.ModuleManager.getModule<Authority>("authority");
        if (!authority?.hasPermission(senderNumber, "curses.edit", group)) {
            reject("no permission for this slot");
            return;
        }

        let applied = false;
        let verb = "changed the curse on";
        if (action === "addCurse" && this.curseableGroups().some((g) => g.Name === group)) {
            this.addCurse(group as AssetGroupName, { member: senderNumber, name: nameOf(sender) });
            verb = "cursed";
            applied = true;
        } else if (action === "removeCurse" && this.Slots[group]) {
            this.removeCurse(group);
            verb = "lifted the curse on";
            applied = true;
        } else if (action === "setActive" && typeof value === "boolean" && this.Slots[group]) {
            this.setActive(group, value, { member: senderNumber, name: nameOf(sender) });
            verb = value ? "reactivated the curse on" : "suspended the curse on";
            applied = true;
        } else if (action === "setAllowEmpty" && typeof value === "boolean" && this.Slots[group]) {
            this.setAllowEmpty(group, value);
            applied = true;
        } else if (action === "setStrict" && typeof value === "boolean" && Number.isInteger(index) && this.Slots[group]?.items[index as number]) {
            this.setStrict(group, index as number, value);
            applied = true;
        } else if (action === "removeItem" && Number.isInteger(index) && this.Slots[group]?.items[index as number]) {
            this.removeItem(group, index as number);
            applied = true;
        } else if (action === "addCurrentItem" && this.Slots[group]) {
            applied = this.addCurrentItem(group);
            verb = "allowed your current item under the curse on";
        } else if (action === "addCatalogItem" && typeof value === "string" && this.Slots[group]) {
            applied = this.addCatalogItem(group, value);
            verb = "allowed an item under the curse on";
        } else if (action === "setLock" && typeof value === "string" && this.Slots[group]) {
            applied = this.setLock(group, value);
            verb = value === "" ? "removed the lock from the curse on" : "changed the lock of the curse on";
        } else if (action === "setConditions" && this.Slots[group]) {
            applied = this.setCurseConditions(group, value ?? {});
            verb = "changed the conditions of the curse on";
        }

        if (!applied) {
            reject("invalid command");
            return;
        }

        const label = placeName(group);
        BCSNotifyPlayer(`${nameOf(sender)} (#${senderNumber}) ${verb} your ${label}.`);
        this.ModuleManager.getModule<Logging>("logging")
            ?.log("curse", `${nameOf(sender)} (#${senderNumber}) ${verb} ${label}`);
        SendBCSMessage({ message: "CurseCommandResult", ok: true, group }, senderNumber);
    }

    override Unload(): void {
        if (this.tickTimer !== null) {
            clearInterval(this.tickTimer);
            this.tickTimer = null;
        }
        super.Unload();
    }

    /**
     * Another enforcement system (a set lost in a bet) temporarily owns a
     * group - the curse on it stops restoring until the given time has passed.
     */
    yieldSlot(group: string, ms: number): void {
        this.suspendedUntil.set(group, Math.max(this.suspendedUntil.get(group) ?? 0, Date.now() + ms));
    }

    private readonly bcxActed = new Map<string, number>();

    /** The slots cursed right now. */
    activeGroups(): string[] {
        return !this.Config.Active ? [] : Object.values(this.Slots).filter((slot) => slot.active).map((slot) => slot.group);
    }

    /** Whether a BCX curse changed this group a moment ago. */
    bcxActedOn(group: string): boolean {
        return Date.now() - (this.bcxActed.get(group) ?? 0) < 10_000;
    }

    /** A BCX curse acted on a group; if we curse it too, our curse yields. */
    private onBCXCurseTrigger(group: string): void {
        this.bcxActed.set(group, Date.now());
        if (!this.activeGroups().includes(group)) {
            return;
        }
        this.bcxHolds.add(group);
        const overlap = this.ModuleManager.getModule<Overlap>("overlap");
        if (overlap?.mayTakeCurse(group) === true) {
            // Asked at once: until BCX lets go, the item would come and go
            void overlap.sync();
            return;
        }
        this.consecutiveRestores.delete(group);
        if (!this.bcxYieldNotified.has(group)) {
            this.bcxYieldNotified.add(group);
            const label = placeName(group);
            BCSNotifyPlayer(`BCX also curses your ${label} - the BCS curse yields to it.`);
            this.ModuleManager.getModule<Logging>("logging")
                ?.log("curse", `BCS curse on ${label} yields to a BCX curse on the same slot`);
        }
    }

    /** Enforcement pass: restore any cursed slot whose contents violate its specs. */
    /**
     * Tandem mode: a BCX curse acting on a group we also curse means both
     * mods would fight over the slot every tick - yield ours and let BCX
     * own it. Retried from the tick because BCX may load AFTER BCS (a
     * one-shot attempt at Load left doubly-cursed groups fighting all
     * session). Guarded: a BCX API failure must never break the module.
     */
    private subscribeBCXCurses(): void {
        if (this.bcxSubscribed) {
            return;
        }
        try {
            this.bcxSubscribed = this.SDK.onBCX("curseTrigger", (data) => this.onBCXCurseTrigger(data.group));
        } catch (e) {
            debug("Could not subscribe to BCX curse triggers:", e);
        }
    }

    private check(): void {
        this.subscribeBCXCurses();
        // Pause enforcement entirely while disconnected/relogging
        if (typeof Player === "undefined" || !Player.MemberNumber || !Array.isArray(Player.Appearance) || !ServerIsConnected) {
            return;
        }
        this.tickRestores = [];
        this.tickRemovals = [];
        this.tickRelocks = [];
        for (const slot of Object.values(this.Slots)) {
            if (slot.active) {
                try {
                    this.checkSlot(slot);
                } catch (e) {
                    debug(`Curse check failed for ${slot.group}:`, e);
                }
            }
        }
        // ONE refresh and ONE server update per tick, however many slots
        // changed. Per-slot pushes would flood the server when many curses
        // trigger at once (stripping a fully cursed outfit) - the classic
        // rate-limit disconnect. Batched, the worst case is one update per
        // 1.5s regardless of slot count.
        if (this.tickDirty) {
            this.tickDirty = false;
            CharacterRefresh(Player, false);
            if (ServerPlayerIsInChatRoom()) {
                ChatRoomCharacterUpdate(Player);
            } else {
                ServerPlayerAppearanceSync();
            }
        }
        this.tellTick();
        this.announceTick();
    }

    private tellTick(): void {
        const notes = this.tickNotes;
        this.tickNotes = [];
        if (notes.length === 0) {
            return;
        }
        const reasons = [...new Set(notes.map(({ slot }) => this.reasonFor(slot, notes.length === 1 ? "it" : "them")))];
        const what = notes.length === 1 ? notes[0]!.text
            : `Several of your curses took effect: ${listed(notes.map(({ slot }) => placeName(slot.group).toLocaleLowerCase()))}.`;
        TellPlayer(`${what} ${reasons.length === 1 ? reasons[0]! : "Curses in your BCS says where they come from."}`);
    }

    /** One aggregated room announcement per tick for curse effects. */
    private announceTick(): void {
        const restores = this.tickRestores;
        const removals = this.tickRemovals;
        const relocks = this.tickRelocks;
        this.tickRestores = [];
        this.tickRemovals = [];
        this.tickRelocks = [];
        if ((restores.length === 0 && removals.length === 0 && relocks.length === 0)
            || this.Data.announce === false
            || this.ModuleManager.getModule<Rules>("rules")?.Unheard === true
            || !ServerPlayerIsInChatRoom()
            || Date.now() - this.lastAnnounce < NOTIFY_COOLDOWN_MS) {
            return;
        }
        this.lastAnnounce = Date.now();

        const name = Player.Nickname || Player.Name;
        const possessive = ({ HeHim: "his", SheHer: "her" } as Record<string, string>)[Player.GetPronouns()] ?? "their";
        const slotName = (group: string): string =>
            placeName(group).toLocaleLowerCase();

        let text: string;
        if ([restores, removals, relocks].filter((list) => list.length > 0).length > 1) {
            text = `Multiple curses on ${name} have taken effect.`;
        } else if (relocks.length === 1) {
            text = `The lock on ${name}'s ${slotName(relocks[0]!.group)} clicks shut again.`;
        } else if (relocks.length > 1) {
            text = `The locks on several of ${name}'s cursed items click shut again.`;
        } else if (removals.length === 1) {
            text = `The curse on ${name}'s ${slotName(removals[0]!.group)} causes ${possessive} ${removals[0]!.itemName} to fall off.`;
        } else if (removals.length === 2) {
            text = `The curses on ${name}'s ${slotName(removals[0]!.group)} and ${slotName(removals[1]!.group)} cause ${possessive} items to fall off.`;
        } else if (removals.length > 2) {
            text = `Multiple curses on ${name} cause ${possessive} items to fall off.`;
        } else if (restores.length === 1) {
            text = `The curse on ${name}'s ${slotName(restores[0]!.group)} has caused ${possessive} ${restores[0]!.itemName} to reappear.`;
        } else if (restores.length === 2) {
            text = `The curses on ${name}'s ${slotName(restores[0]!.group)} and ${slotName(restores[1]!.group)} have caused ${possessive} items to reappear.`;
        } else {
            text = `Multiple cursed items on ${name} are now in effect and have reappeared.`;
        }
        SendAction(text);
    }

    /** A slot given up to a BCX curse stays with it until that curse is off, then ours goes on. */
    private leftToBCX(group: string): boolean {
        if (!this.bcxHolds.has(group)) {
            return false;
        }
        if (this.bcxCurses(group)) {
            return true;
        }
        this.bcxHolds.delete(group);
        return false;
    }

    /** Whether BCX has a curse on this place right now. */
    bcxCurses(group: string): boolean {
        try {
            return this.SDK.bcxAPI()?.getCurseInfo(group as AssetGroupName)?.active === true;
        } catch {
            // No answer: ours goes on, and yields again if BCX is still there
            return false;
        }
    }

    private checkSlot(slot: CurseSlotData): void {
        if (this.leftToBCX(slot.group)) {
            return;
        }
        const suspended = this.suspendedUntil.get(slot.group) ?? 0;
        if (Date.now() < suspended) {
            return;
        }

        // Timer expiry ends the curse
        if (conditionsExpired(slot.conditions)) {
            const label = placeName(slot.group);
            if (slot.conditions?.timerAction === "remove") {
                this.removeCurse(slot.group);
                BCSNotifyPlayer(`The curse on your ${label} has lifted.`);
            } else {
                if (slot.conditions) {
                    delete slot.conditions.timerEnd;
                    delete slot.conditions.timerAction;
                }
                this.setActive(slot.group, false);
                BCSNotifyPlayer(`The curse on your ${label} has expired.`);
            }
            return;
        }

        // Requirements gate enforcement without ending the curse
        if (!conditionsMet(slot.conditions, this.ModuleManager.getModule<Roles>("roles"))) {
            this.consecutiveRestores.delete(slot.group);
            return;
        }

        const worn = InventoryGet(Player, slot.group);

        if (!worn) {
            if (slot.allowEmpty || slot.items.length === 0) {
                this.consecutiveRestores.delete(slot.group);
                return;
            }
            debug(`Curse violation on ${slot.group}: slot empty, expected ${slot.items[0]!.asset}`);
            this.restore(slot, slot.items[0]!, "add");
            return;
        }

        // The same hair may be allowed in two colors
        const same = slot.items.filter((s) => s.asset === worn.Asset.Name);
        const spec = same.find((s) => itemMatchesSpec(worn, s)) ?? same[0];
        if (!spec) {
            debug(`Curse violation on ${slot.group}: ${worn.Asset.Name} is not an allowed item`);
            const canBeEmpty = this.groupAllowsNone(slot.group);
            if (slot.items.length === 0) {
                // A mandatory body group with no allowed items has nothing
                // enforceable - never bare a torso
                if (canBeEmpty) {
                    this.restore(slot, null, "remove");
                }
            } else if (!slot.allowEmpty || !canBeEmpty) {
                this.restore(slot, slot.items[0]!, "swap");
            } else {
                this.restore(slot, null, "remove");
            }
            return;
        }
        if (spec.strict && !itemMatchesSpec(worn, spec)) {
            debug(`Curse violation on ${slot.group}: state mismatch`, {
                worn: { color: worn.Color, difficulty: worn.Difficulty, property: worn.Property, craft: worn.Craft },
                spec: { color: spec.color, difficulty: spec.difficulty, property: spec.property, craft: spec.craft },
            });
            this.restore(slot, spec, "update");
            return;
        }

        // The right item is worn - now the lock requirement, if any. An
        // inapplicable lock (Owner/Lover padlock without one) waits quietly.
        if (slot.lock && worn.Property?.LockedBy !== slot.lock
            && lockApplicableFor(Player, slot.lock) && InventoryDoesItemAllowLock(worn)) {
            debug(`Curse violation on ${slot.group}: expected ${slot.lock}, found ${worn.Property?.LockedBy ?? "no lock"}`);
            this.relock(slot, worn);
            return;
        }

        // Slot is compliant - the fight (if any) is over
        this.consecutiveRestores.delete(slot.group);
    }

    /** Snaps the configured padlock back onto a compliant item. Shares the restore guards. */
    private relock(slot: CurseSlotData, worn: Item): void {
        const now = Date.now();
        if (now - (this.lastRestore.get(slot.group) ?? 0) < RESTORE_COOLDOWN_MS) {
            return;
        }
        this.lastRestore.set(slot.group, now);

        const failures = (this.consecutiveRestores.get(slot.group) ?? 0) + 1;
        this.consecutiveRestores.set(slot.group, failures);
        if (failures > MAX_CONSECUTIVE_RESTORES) {
            this.suspendedUntil.set(slot.group, now + SUSPEND_MS);
            this.consecutiveRestores.delete(slot.group);
            const groupName = placeName(slot.group);
            err(`Curse lock on ${slot.group} is not converging (something keeps rejecting the lock) - pausing enforcement for ${SUSPEND_MS / 1000}s`);
            BCSNotifyPlayer(`The lock on your cursed ${groupName} could not hold and is resting for a minute.`);
            return;
        }

        this.applyLock(slot, worn);
        this.tickDirty = true;
        this.tickRelocks.push({ group: slot.group, itemName: worn.Craft?.Name || worn.Asset.Description });
        debug(`Curse relocked ${slot.group} with ${slot.lock}`);
        if (now - (this.lastNotify.get(slot.group) ?? 0) >= NOTIFY_COOLDOWN_MS) {
            this.lastNotify.set(slot.group, now);
            this.tickNotes.push({ slot, text: `The lock on your cursed ${placeName(slot.group).toLocaleLowerCase()} snapped shut again.` });
            this.Events.emit("curseTriggered", { group: slot.group, action: "relock" });
        }
        this.tellToucher(slot);
    }

    /**
     * Locks the item with the slot's configured padlock. The key holder is the
     * curse's placer when it was placed remotely, the wearer otherwise - and a
     * placer who is not in the room still becomes the holder (InventoryLock can
     * only resolve loaded characters, so the member fields are set by hand).
     */
    private applyLock(slot: CurseSlotData, item: Item): void {
        if (!slot.lock) {
            return;
        }
        if (item.Property?.LockedBy) {
            InventoryUnlock(Player, item, false);
        }
        const holder = slot.addedBy?.member ?? Player.MemberNumber ?? -1;
        const holderChar = holder === Player.MemberNumber
            ? Player
            : Character.find((c) => c.MemberNumber === holder) ?? null;
        try {
            // Update false: callers run inside the tick, which flushes once
            InventoryLock(Player, item, slot.lock as AssetLockType, holderChar, false);
        } catch (e) {
            debug(`Curse lock ${slot.lock} on ${slot.group} failed:`, e);
            return;
        }
        if (item.Property?.LockedBy === slot.lock && holderChar === null && holder !== -1) {
            item.Property.LockMemberNumber = holder;
            item.Property.LockMemberName = slot.addedBy?.name ?? MemberNumberToName(holder);
        }
    }

    private restore(slot: CurseSlotData, spec: CurseItemSpec | null, action: "add" | "remove" | "swap" | "update"): void {
        // Belt and braces: never strip a mandatory body group, whatever
        // state a remote command or old save maneuvered the slot into
        if (spec === null && !this.groupAllowsNone(slot.group)) {
            return;
        }
        const now = Date.now();
        const last = this.lastRestore.get(slot.group) ?? 0;
        if (now - last < RESTORE_COOLDOWN_MS) {
            return;
        }
        this.lastRestore.set(slot.group, now);

        const failures = (this.consecutiveRestores.get(slot.group) ?? 0) + 1;
        this.consecutiveRestores.set(slot.group, failures);
        if (failures > MAX_CONSECUTIVE_RESTORES) {
            this.suspendedUntil.set(slot.group, now + SUSPEND_MS);
            this.consecutiveRestores.delete(slot.group);
            const groupName = placeName(slot.group);
            err(`Curse on ${slot.group} is not converging (something keeps rejecting the restore) - pausing enforcement for ${SUSPEND_MS / 1000}s`);
            BCSNotifyPlayer(`The curse on your ${groupName} could not hold and is resting for a minute.`);
            return;
        }

        if (spec === null) {
            const removed = InventoryGet(Player, slot.group);
            if (removed) {
                this.tickRemovals.push({
                    group: slot.group,
                    itemName: removed.Craft?.Name || removed.Asset.Description,
                });
            }
            // Refresh false everywhere: mutations here are flushed as ONE
            // update at the end of the tick (see check())
            InventoryRemove(Player, slot.group, false);
        } else {
            const face = InventoryGet(Player, slot.group)?.Property?.Expression;
            const item = wearSpec(spec, slot.group);
            if (item && spec.property !== undefined) {
                // Old saves may still carry lock props in the capture - never
                // resurrect a stale lock, the slot's lock setting owns locks
                item.Property = cursedProperty(jsonClone(spec.property)) ?? {};
            }
            // Eyes that are closed stay closed
            if (item && typeof face === "string") {
                item.Property = { ...item.Property, Expression: face };
            }
            // Adopt the as-restored state so the next tick compares equal -
            // default colors/asset properties can differ from the capture and
            // would otherwise re-trigger forever (fight loop)
            const worn = InventoryGet(Player, slot.group);
            if (worn && worn.Asset.Name === spec.asset) {
                adoptRestoredState(spec, worn);
                if (slot.lock && lockApplicableFor(Player, slot.lock) && InventoryDoesItemAllowLock(worn)) {
                    this.applyLock(slot, worn);
                }
            } else {
                err(`Curse restore on ${slot.group} did not stick: expected ${spec.asset}, slot now has ${worn?.Asset.Name ?? "nothing"}`);
            }
            if (action === "add" || action === "swap") {
                this.tickRestores.push({ group: slot.group, itemName: spec.name });
            }
        }
        this.tickDirty = true;
        debug(`Curse restored ${slot.group} (${action})`);
        const lastNotified = this.lastNotify.get(slot.group) ?? 0;
        if (now - lastNotified >= NOTIFY_COOLDOWN_MS) {
            this.lastNotify.set(slot.group, now);
            const groupName = placeName(slot.group).toLocaleLowerCase();
            const what = spec === null ? "it has to stay empty" : action === "update" ? `"${spec.name}" has to stay exactly as it was` : `"${spec.name}" came back`;
            this.tickNotes.push({ slot, text: `There is a curse on your ${groupName}: ${what}.` });
            this.Events.emit("curseTriggered", { group: slot.group, action });
        }
        this.tellToucher(slot);
    }
}
