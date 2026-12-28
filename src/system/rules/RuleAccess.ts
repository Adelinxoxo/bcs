import { InCharge, RuleDefinition, RuleStateData, defaultRuleState, inChargeOf } from "@/system/rules/RuleTypes";
import { COLLAR_RULES, readCollar } from "@/modules/Eternal";
import { SendBCSMessage } from "@/utils/Messaging";
import { jsonClone } from "@/utils/BCUtils";
import type { ConditionData } from "@/system/conditions/Conditions";
import { hasOldPresets, presetIsOld, presetPayload, resolvePreset } from "@/system/rules/RulePresets";
import type { RulePreset } from "@/system/rules/RulePresets";
import type Rules from "@/modules/Rules";
import type { BCXEquivalentStatus } from "@/modules/Rules";
import type Authority from "@/modules/Authority";
import type { BCSCharacter } from "@/utils/BCSCharacter";

/**
 * Uniform interface the rules screens use, regardless of whose rules
 * are being viewed: the player's own (local) or another character's (remote).
 */
export interface RuleAccess {
    definitions(): RuleDefinition[];
    state(id: string): RuleStateData;
    /** The owner's custom display order (rule ids); read-only for remote viewers. */
    order(): string[];
    /** The owner's list sort preference. */
    sortMode(): "custom" | "category";
    canEdit(): boolean;
    setActive(id: string, value: boolean): void;
    setEnforce(id: string, value: boolean): void;
    setLog(id: string, value: boolean): void;
    setAnnounce(id: string, value: boolean): void;
    setSetting(id: string, name: string, value: unknown): void;
    setConditions(id: string, conditions: ConditionData): void;
    /** The shared conditions set that rules with `useGlobal` follow. */
    globalConditions(): ConditionData;
    setGlobalConditions(conditions: ConditionData): void;
    setUseGlobal(id: string, value: boolean): void;
    /** Whether an eternal collar holds this rule (forced on, nobody may change it). */
    collarLocked(id: string): boolean;
    /** Whether the rule is locked by the character's BC Owner. */
    ownerLocked(id: string): boolean;
    /** Whether the viewer is that owner, who alone may lock, unlock and change locked rules. */
    isOwner(): boolean;
    setOwnerLock(id: string, value: boolean): void;
    /** The rule preset in use, or null. */
    preset(): RulePreset | null;
    /** Whether that preset has got more rules since it was put on. */
    presetIsOld(): boolean;
    /** The version of their BCS, when it is one that still has the old presets. */
    oldPresets(): string | null;
    /** Who the rule never cuts them off from. */
    inCharge(id: string): InCharge[];
    /** Applies a rule preset right away (null switches the current one off). */
    applyPreset(preset: RulePreset | null): void;
    /**
     * Status of the rule's BCX equivalent on the OWNER's client: live query
     * for the own view, the synced coverage map for remote characters.
     */
    bcxStatus(id: string): BCXEquivalentStatus;
    /** Queued-but-unsent remote edits (always 0 for local and draft access). */
    pendingCount(): number;
    /** Sends every queued edit to the target. No-op for local and draft access. */
    save(): void;
    /** Drops every queued edit without sending. No-op for local and draft access. */
    discard(): void;
}

/** Direct access to the player's own rules. */
export class LocalRuleAccess implements RuleAccess {

    constructor(private readonly rules: Rules) {}

    private name(id: string): string {
        return this.rules.Definitions.find((d) => d.id === id)?.name ?? id;
    }

    definitions(): RuleDefinition[] {
        return this.rules.Definitions;
    }

    state(id: string): RuleStateData {
        return this.rules.peekRuleState(id);
    }

    order(): string[] {
        return this.rules.RuleOrder;
    }

    sortMode(): "custom" | "category" {
        return this.rules.SortMode;
    }

    canEdit(): boolean {
        return this.rules.canEdit();
    }

    setActive(id: string, value: boolean): void {
        const before = this.state(id).active;
        this.rules.setRuleActive(id, value);
        if (this.state(id).active !== before) {
            this.rules.recordOwnChange(`You switched ${value ? "on" : "off"} "${this.name(id)}"`);
        }
    }

    setEnforce(id: string, value: boolean): void {
        const before = this.state(id).enforce;
        this.rules.setRuleEnforce(id, value);
        if (this.state(id).enforce !== before) {
            this.rules.recordOwnChange(`You switched "Enforced" ${value ? "on" : "off"} for "${this.name(id)}"`);
        }
    }

    setLog(id: string, value: boolean): void {
        this.rules.setRuleLog(id, value);
    }

    setAnnounce(id: string, value: boolean): void {
        this.rules.setRuleAnnounce(id, value);
    }

    setSetting(id: string, name: string, value: unknown): void {
        this.rules.setRuleSetting(id, name, value);
    }

    setConditions(id: string, conditions: ConditionData): void {
        this.rules.setRuleConditions(id, conditions);
    }

    globalConditions(): ConditionData {
        return this.rules.GlobalConditions;
    }

    setGlobalConditions(conditions: ConditionData): void {
        this.rules.setGlobalConditions(conditions);
    }

    setUseGlobal(id: string, value: boolean): void {
        this.rules.setRuleUseGlobal(id, value);
    }

    collarLocked(id: string): boolean {
        return this.rules.isRuleCollarLocked(id);
    }

    ownerLocked(id: string): boolean {
        return this.rules.isRuleOwnerLocked(id);
    }

    isOwner(): boolean {
        return false;
    }

    setOwnerLock(): void {
        // Nobody locks their own rules
    }

    preset(): RulePreset | null {
        return this.rules.ActivePreset;
    }

    presetIsOld(): boolean {
        return this.rules.PresetIsOld;
    }

    oldPresets(): string | null {
        return null;
    }

    inCharge(id: string): InCharge[] {
        return this.rules.inCharge(id);
    }

    applyPreset(preset: RulePreset | null): void {
        this.rules.applyRulePreset(preset === null ? null : presetPayload(preset),
            { member: Player.MemberNumber ?? -1, name: Player.Name });
        this.rules.recordOwnChange(preset === null ? "You switched your preset off" : `You put yourself in the preset "${preset.name}"`);
    }

    bcxStatus(id: string): BCXEquivalentStatus {
        return this.rules.bcxEquivalentStatus(id);
    }

    // Local edits apply directly - nothing ever queues
    pendingCount(): number {
        return 0;
    }

    save(): void {}

    discard(): void {}
}

interface PendingRuleEdit {
    action: string;
    rule: string;
    name?: string;
    value: unknown;
}

/**
 * Unsent remote rule edits, keyed by target member number. Module-scoped so
 * every screen editing the same character (list, config, conditions editor)
 * shares one batch; it survives navigation until saved or discarded.
 */
const pendingRuleEdits = new Map<number, PendingRuleEdit[]>();

/** Queued-but-unsent remote rule edit counts per member (window close guard). */
export function pendingRuleEditCounts(): Map<number, number> {
    const counts = new Map<number, number>();
    for (const [member, edits] of pendingRuleEdits) {
        if (edits.length > 0) {
            counts.set(member, countRules(edits));
        }
    }
    return counts;
}

/** What people call one change: a rule touched in three places is still one rule. */
function countRules(edits: readonly PendingRuleEdit[]): number {
    return new Set(edits.map((edit) => edit.rule)).size;
}

/** Drops a member's queued remote rule edits without sending them. */
export function discardPendingRuleEdits(member: number): void {
    pendingRuleEdits.delete(member);
}

/** Applies one queued edit onto a rule state (shared by the read overlay and the optimistic save). */
function applyEditToState(state: RuleStateData, edit: PendingRuleEdit): void {
    switch (edit.action) {
        case "setActive": state.active = edit.value === true; break;
        case "setEnforce": state.enforce = edit.value === true; break;
        case "setLog": state.log = edit.value === true; break;
        case "setAnnounce": state.announce = edit.value === true; break;
        case "setUseGlobal": state.useGlobal = edit.value === true; break;
        case "setSetting":
            if (typeof edit.name === "string") {
                state.settings[edit.name] = edit.value;
            }
            break;
        case "setConditions": state.conditions = edit.value as ConditionData; break;
    }
}

/**
 * Access to another character's rules: reads the mirror synced via DataSync,
 * overlaid with the local batch of unsent edits. Writes only queue - the
 * editor keeps working against the overlay lag-free - until save() sends the
 * whole batch for the target's client to validate and apply (or reject).
 * The target's CategorySync reply is the authoritative correction.
 */
export class RemoteRuleAccess implements RuleAccess {

    constructor(
        private readonly rules: Rules,
        private readonly authority: Authority | undefined,
        private readonly character: BCSCharacter,
    ) {}

    definitions(): RuleDefinition[] {
        return this.rules.Definitions;
    }

    state(id: string): RuleStateData {
        const stored = this.mirror()?.[id];
        const definition = this.rules.getDefinition(id);
        const base = stored
            ?? (definition ? defaultRuleState(definition) : { active: false, enforce: false, log: false, announce: false, settings: {} });
        // Unsent edits overlay the mirror at read time, so the view shows
        // them even after a fresh sync from the target replaces the mirror
        const edits = this.pending.filter((e) => e.rule === id);
        if (edits.length === 0) {
            return base;
        }
        const overlaid = jsonClone(base);
        for (const edit of edits) {
            applyEditToState(overlaid, edit);
        }
        return overlaid;
    }

    order(): string[] {
        const raw = this.character.BCSData?.["rules"]?.["ruleOrder"];
        return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : [];
    }

    sortMode(): "custom" | "category" {
        return this.character.BCSData?.["rules"]?.["ruleSort"] === "custom" ? "custom" : "category";
    }

    /** Best-effort preview using the target's synced authority/roles data; the target enforces for real. */
    canEdit(): boolean {
        return this.authority?.remoteHasPermission(this.character, "rules.edit") ?? false;
    }

    setActive(id: string, value: boolean): void {
        this.queue("setActive", id, undefined, value);
    }

    setEnforce(id: string, value: boolean): void {
        this.queue("setEnforce", id, undefined, value);
    }

    setLog(id: string, value: boolean): void {
        this.queue("setLog", id, undefined, value);
    }

    setAnnounce(id: string, value: boolean): void {
        this.queue("setAnnounce", id, undefined, value);
    }

    setSetting(id: string, name: string, value: unknown): void {
        this.queue("setSetting", id, name, value);
    }

    setConditions(id: string, conditions: ConditionData): void {
        this.queue("setConditions", id, undefined, conditions);
    }

    globalConditions(): ConditionData {
        const pendingGlobal = [...this.pending].reverse().find((e) => e.action === "setGlobalConditions");
        if (pendingGlobal) {
            return pendingGlobal.value as ConditionData;
        }
        const raw = this.character.BCSData?.["rules"]?.["globalConditions"];
        return (typeof raw === "object" && raw !== null ? raw : {}) as ConditionData;
    }

    setGlobalConditions(conditions: ConditionData): void {
        this.queue("setGlobalConditions", "", undefined, conditions);
    }

    setUseGlobal(id: string, value: boolean): void {
        this.queue("setUseGlobal", id, undefined, value);
    }

    collarLocked(id: string): boolean {
        return readCollar(this.character.BCSData?.["eternal"]?.["collar"]) !== null && COLLAR_RULES.includes(id);
    }

    ownerLocked(id: string): boolean {
        const pending = this.pending.find((e) => e.action === "setOwnerLock" && e.rule === id);
        if (pending) {
            return pending.value === true;
        }
        return this.character.Character.Ownership ? this.mirroredLocks().includes(id) : false;
    }

    isOwner(): boolean {
        return this.authority?.isOwnerOf(this.character) ?? false;
    }

    setOwnerLock(id: string, value: boolean): void {
        this.queue("setOwnerLock", id, undefined, value);
    }

    preset(): RulePreset | null {
        const preset = resolvePreset(this.character.BCSData?.["rules"]?.["preset"], (id) => this.rules.getDefinition(id) !== undefined);
        return preset && Object.keys(preset.rules).some((id) => this.state(id).active) ? preset : null;
    }

    presetIsOld(): boolean {
        return this.character.BCSVersion !== null && this.oldPresets() === null
            && presetIsOld(this.preset(), this.character.BCSData?.["rules"]?.["presetBy"]);
    }

    oldPresets(): string | null {
        return hasOldPresets(this.character.BCSVersion) ? this.character.BCSVersion : null;
    }

    /** As their own BCS sees it; it sends along who has the keys and who put the preset on. */
    inCharge(id: string): InCharge[] {
        if (this.oldPresets() !== null) {
            // That way through is new
            return [];
        }
        const owner = this.character.Character.Ownership;
        const keys = this.authority?.remoteKeyHolder(this.character);
        const giver = this.preset()?.rules[id] ? this.character.BCSData?.["rules"]?.["presetBy"] as Partial<InCharge> | null | undefined : null;
        return inChargeOf(typeof owner?.MemberNumber === "number" ? { member: owner.MemberNumber, name: owner.Name } : null, keys, giver);
    }

    /** Switches one rule on or off at once, past the edits that are still waiting. */
    switchNow(id: string, on: boolean): void {
        const edits: PendingRuleEdit[] = [
            ...(on ? [{ action: "setEnforce", rule: id, value: true }] : []),
            { action: "setActive", rule: id, value: on },
        ];
        edits.forEach((edit) => this.applyToMirror(edit));
        SendBCSMessage({ message: "RuleCommandBatch", commands: edits }, this.character.MemberNumber);
    }

    /**
     * Sent at once and not shown until their client answers: a preset touches too much to guess the outcome.
     * The same preset again undoes all changes; with another one, unsent changes to other rules go on waiting.
     */
    applyPreset(preset: RulePreset | null): void {
        const old = this.preset();
        const left = preset !== null && old?.id === preset.id && old.name === preset.name ? []
            : this.pending.filter((edit) => !old?.rules[edit.rule] && !preset?.rules[edit.rule]);
        this.discard();
        if (left.length > 0) {
            pendingRuleEdits.set(this.character.MemberNumber, left);
        }
        this.send("applyPreset", "", undefined, preset === null ? null : presetPayload(preset, this.character.BCSVersion));
    }

    private mirroredLocks(): unknown[] {
        const raw = this.character.BCSData?.["rules"]?.["ownerLocks"];
        return Array.isArray(raw) ? raw : [];
    }

    /** The target's synced BCX coverage map (published by their client; older versions lack it). */
    bcxStatus(id: string): BCXEquivalentStatus {
        const raw = this.character.BCSData?.["rules"]?.["bcxRules"];
        const value = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>)[id] : undefined;
        return value === "inEffect" || value === "active" || value === "both" ? value : "none";
    }

    pendingCount(): number {
        return countRules(this.pending);
    }

    /**
     * Sends every queued edit. Targets on this version get one
     * RuleCommandBatch (one validation pass, one notification, one reply,
     * one data sync); older targets get the edits as individual commands.
     * The mirror is updated optimistically so the view holds until the
     * target's authoritative sync arrives.
     */
    save(): void {
        const edits = this.pending;
        if (edits.length === 0) {
            return;
        }
        pendingRuleEdits.delete(this.character.MemberNumber);
        for (const edit of edits) {
            this.applyToMirror(edit);
        }
        if (this.supportsBatch()) {
            SendBCSMessage({ message: "RuleCommandBatch", commands: edits }, this.character.MemberNumber);
        } else {
            for (const edit of edits) {
                this.send(edit.action, edit.rule, edit.name, edit.value);
            }
        }
    }

    discard(): void {
        pendingRuleEdits.delete(this.character.MemberNumber);
    }

    private get pending(): PendingRuleEdit[] {
        return pendingRuleEdits.get(this.character.MemberNumber) ?? [];
    }

    /** Queues an edit, replacing an earlier queued edit of the same field. */
    private queue(action: string, rule: string, name: string | undefined, value: unknown): void {
        const edits = pendingRuleEdits.get(this.character.MemberNumber) ?? [];
        const replaced = edits.findIndex((e) => e.action === action && e.rule === rule && e.name === name);
        if (replaced >= 0) {
            edits.splice(replaced, 1);
        }
        edits.push({ action, rule, name, value });
        pendingRuleEdits.set(this.character.MemberNumber, edits);
    }

    /**
     * Batched commands shipped in the same release as the synced BCX coverage
     * map - its presence in the mirror is the capability probe (the key
     * exists, possibly empty, on every client of that version).
     */
    private supportsBatch(): boolean {
        return this.character.BCSData?.["rules"]?.["bcxRules"] !== undefined;
    }

    private applyToMirror(edit: PendingRuleEdit): void {
        if (edit.action === "setGlobalConditions") {
            this.character.BCSData ??= {};
            const moduleData = (this.character.BCSData["rules"] ??= { rules: {} });
            moduleData["globalConditions"] = edit.value;
            return;
        }
        if (edit.action === "setOwnerLock") {
            const others = this.mirroredLocks().filter((id) => id !== edit.rule);
            this.character.BCSData ??= {};
            const moduleData = (this.character.BCSData["rules"] ??= { rules: {} });
            moduleData["ownerLocks"] = edit.value === true ? [...others, edit.rule] : others;
            return;
        }
        applyEditToState(this.ensureMirror(edit.rule), edit);
    }

    private mirror(): Record<string, RuleStateData> | undefined {
        const moduleData = this.character.BCSData?.["rules"];
        return moduleData?.["rules"] as Record<string, RuleStateData> | undefined;
    }

    private ensureMirror(id: string): RuleStateData {
        this.character.BCSData ??= {};
        const moduleData = (this.character.BCSData["rules"] ??= { rules: {} });
        const store = (moduleData["rules"] ??= {}) as Record<string, RuleStateData>;
        store[id] ??= this.state(id);
        return store[id];
    }

    private send(action: string, rule: string, name: string | undefined, value: unknown): void {
        SendBCSMessage({
            message: "RuleCommand",
            action,
            rule,
            name,
            value,
        }, this.character.MemberNumber);
    }
}
