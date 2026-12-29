import { rememberTyped, spokenPayload } from "@/rules/speechUtils";
import { ModuleInstance } from "@/system/module/ModuleInstance";
import { ModuleConfig, PermissionDefinition } from "@/system/module/ModuleTypes";
import { BCS_AUTHOR, BCS_VERSION } from "@/system/Constants";
import { Role } from "@/system/Roles";
import { InCharge, RuleContext, RuleDefinition, RuleStateData, UNHEARD, defaultRuleState, inChargeOf } from "@/system/rules/RuleTypes";
import { RULE_DEFINITIONS } from "@/rules/index";
import { BCSMessageContent, BCSNotifyPlayer, chatInSight, nameOf, NotifyRefused, SendAction, SendBCSMessage, TellPlayer } from "@/utils/Messaging";
import { decodeExport, encodeExport } from "@/utils/ExportImport";
import { jsonClone } from "@/utils/BCUtils";
import { ConditionData, conditionsExpired, conditionsMet, sanitizeConditions } from "@/system/conditions/Conditions";
import { debug, warn } from "@/system/Console";
import type { Originator } from "@/system/module/ModuleTypes";
import type Roles from "@/modules/Roles";
import { Limiter } from "@/system/rules/Limiter";
import { settingFits } from "@/system/gui/Settings";
import { DOLL_BODY, ONCE_PART, SAFEWORD_OFF, presetIsOld, presetPayload, resolvePreset } from "@/system/rules/RulePresets";
import type { ActivePreset, RulePreset } from "@/system/rules/RulePresets";
import type Core from "@/modules/Core";
import type Authority from "@/modules/Authority";
import type DataSync from "@/modules/DataSync";
import type Logging from "@/modules/Logging";
import type Bets from "@/modules/Bets";
import type { RuleBefore } from "@/modules/Bets";
import type Eternal from "@/modules/Eternal";

/** Status of a BCS rule's BCX equivalent (see {@link Rules.bcxEquivalentStatus}). */
export type BCXEquivalentStatus = "none" | "active" | "inEffect" | "both";

/**
 * Rules that change something instead of blocking it. On in BCX and BCS at once
 * they would undo each other for ever, or do their thing twice.
 */
const CLASHING = new Set([
    "speech.wordReplace", "speech.faltering", "social.greetRoom", "social.farewell",
    "other.listenToMyVoice", "other.summon", "control.nickname", "control.profile",
]);
const clashes = (id: string): boolean => CLASHING.has(id) || id.startsWith("settings.");

type RemoteCommandResult = { ok: true; notify: string; log: string; label: string; note?: string } | { ok: false; reason: string };

const SAFEWORD = "settings.safeword";
/** Switching on this many rules in one go is as big a step as a preset. */
const MANY_RULES = 5;
const MINUTE = 60_000;
/** How long BCS waits before it says again where a rule comes from. */
const EXPLAIN_AGAIN = 60 * MINUTE;
/** What rules stop within this time goes into the log together. */
const COUNT_TOGETHER = MINUTE / 2;
/** At most one message about missing buttons in this time. */
const HIDDEN_AGAIN = 10 * MINUTE;

/** How a rule was before a preset took it over. */
type BeforePreset = Pick<RuleStateData, "enforce" | "settings">;

export default class Rules extends ModuleInstance {

    private readonly registry = new Map<string, RuleDefinition>();
    private readonly installed = new Set<string>();
    private timerCheck: ReturnType<typeof setInterval> | null = null;
    /** Intervals owned by installed rules, cleared on uninstall. */
    private readonly ruleTimers = new Map<string, ReturnType<typeof setInterval>[]>();
    /** Cleanup callbacks registered by installed rules, run on uninstall. */
    private readonly ruleCleanups = new Map<string, (() => void)[]>();
    /** Cached BCX rule state handles (stable objects; their fields are live). */
    private readonly bcxRuleStates = new Map<string, BCX_RuleStateAPI | null>();

    protected readonly SystemConfig: ModuleConfig = {
        Name: "Rules",
        Version: BCS_VERSION,
        Author: BCS_AUTHOR,
        Description: "Restrictions on the player's behavior",
        Active: true,
        HoverText: "Rules restrict what you can do in the club. Each rule can be enforced "
            + "(the action is blocked) and/or logged (violations are recorded).",
        PublicData: true,
        Reference: "rules",
        MenuString: "Rules",
    };

    override get Permissions(): PermissionDefinition[] {
        return [{
            id: "rules.edit",
            label: "Change my rules",
            defaultRole: Role.Mistress,
            defaultSelf: true,
        }];
    }

    override get Defaults(): Record<string, unknown> {
        return { rules: {}, ruleOrder: [], ruleSort: "category", globalConditions: {}, bcxRules: {}, ownerLocks: [], preset: null, beforePreset: {}, totalBlind: false, dollSounds: false };
    }

    /** The shared conditions set that rules with `useGlobal` follow. Never has a timer. */
    get GlobalConditions(): ConditionData {
        const raw = this.Data.globalConditions;
        return (typeof raw === "object" && raw !== null ? raw : {}) as ConditionData;
    }

    /** True while a change made by the owner (or one they set up earlier, like a timer) is being applied. */
    private ownerActing = false;

    /** Runs changes past every lock; also for what a bet puts on and takes off again. */
    asOwner<T>(run: () => T): T {
        const before = this.ownerActing;
        this.ownerActing = true;
        try {
            return run();
        } finally {
            this.ownerActing = before;
        }
    }

    /**
     * Rules the player's BC Owner locked: only the owner may change them, no
     * matter what the permissions say. The locks sleep while there is no owner.
     */
    get OwnerLocks(): string[] {
        const raw = this.Data.ownerLocks;
        return Player.Ownership && Array.isArray(raw)
            ? raw.filter((id): id is string => typeof id === "string" && this.registry.has(id))
            : [];
    }

    isRuleOwnerLocked(id: string): boolean {
        return this.OwnerLocks.includes(id);
    }

    private setOwnerLock(id: string, locked: boolean): void {
        const others = this.OwnerLocks.filter((other) => other !== id);
        this.Data.ownerLocks = locked ? [...others, id] : others;
    }

    /** Whether the owner's lock refuses the change being made right now. */
    private sealedByOwner(id: string): boolean {
        return !this.ownerActing && this.isRuleOwnerLocked(id);
    }

    /** Whether the change being made right now is refused because the rule was lost in a bet. Never for the owner. */
    private sealedByBet(id: string): boolean {
        return !this.ownerActing && this.isRuleBetHeld(id);
    }

    /** The shared conditions gate every rule that follows them, so a locked one among them seals the set. */
    private globalConditionsSealed(): boolean {
        return !this.ownerActing && this.OwnerLocks.some((id) => this.peekRuleState(id).useGlobal === true);
    }

    /** Sets the global conditions (sanitized; timers are stripped - a shared timer expiring everything at once would surprise). */
    setGlobalConditions(raw: unknown): boolean {
        if (this.globalConditionsSealed()) {
            return false;
        }
        const sanitized = sanitizeConditions(raw);
        if (sanitized === null) {
            return false;
        }
        delete sanitized.timerEnd;
        delete sanitized.timerAction;
        this.Data.globalConditions = sanitized;
        return true;
    }

    setRuleUseGlobal(id: string, value: boolean): void {
        if (this.isRuleCollarLocked(id) || this.sealedByBet(id) || this.sealedByOwner(id)) {
            return;
        }
        this.ruleState(id).useGlobal = value;
    }

    /** The conditions that actually gate this rule: its own, or the shared global set. */
    effectiveConditions(id: string): ConditionData | undefined {
        const state = this.peekRuleState(id);
        return state.useGlobal === true ? this.GlobalConditions : state.conditions;
    }

    /** Custom display order for the rules list (rule ids; may include inactive ones). */
    get RuleOrder(): string[] {
        const raw = this.Data.ruleOrder;
        return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : [];
    }

    get SortMode(): "custom" | "category" {
        return this.Data.ruleSort === "custom" ? "custom" : "category";
    }

    setSortMode(mode: "custom" | "category"): void {
        this.Data.ruleSort = mode;
    }

    /**
     * Moves a rule one step in the custom display order. `displayed` is the
     * id list as currently shown - it becomes the stored order, so the first
     * move behaves exactly as seen on screen.
     */
    moveRuleInOrder(id: string, delta: -1 | 1, displayed: string[]): void {
        const order = [...displayed];
        const from = order.indexOf(id);
        const to = from + delta;
        if (from < 0 || to < 0 || to >= order.length) {
            return;
        }
        order[from] = order[to]!;
        order[to] = id;
        this.Data.ruleOrder = order;
    }

    override get HasGUI(): boolean {
        return true;
    }

    override get SupportsRemote(): boolean {
        return true;
    }

    get Definitions(): RuleDefinition[] {
        return [...this.registry.values()];
    }

    getDefinition(id: string): RuleDefinition | undefined {
        return this.registry.get(id);
    }

    /** Ids whose stored state had new-version defaults merged in already (one-time migration, not a per-call cost). */
    private readonly migratedRules = new Set<string>();

    /**
     * The rule's state WITHOUT persisting anything: an untouched rule gets a
     * transient default object. Reads go through here - Rules is public
     * data, so materializing all ~85 defaults into storage bloated every
     * save and room-wide sync message.
     */
    peekRuleState(id: string): RuleStateData {
        const definition = this.registry.get(id);
        if (!definition) {
            throw new Error(`Unknown rule: ${id}`);
        }
        const store = this.Data.rules as Record<string, RuleStateData>;
        const existing = store[id];
        if (existing === undefined) {
            return defaultRuleState(definition);
        }
        if (!this.migratedRules.has(id)) {
            this.migratedRules.add(id);
            // New settings/fields added by updates get their defaults merged in
            existing.announce ??= true;
            const defaults = defaultRuleState(definition).settings;
            for (const [key, value] of Object.entries(defaults)) {
                if (!(key in existing.settings)) {
                    existing.settings[key] = value;
                }
            }
        }
        return existing;
    }

    /** The rule's persisted state, created from defaults on first access (mutation paths only - readers use peekRuleState). */
    ruleState(id: string): RuleStateData {
        const state = this.peekRuleState(id);
        const store = this.Data.rules as Record<string, RuleStateData>;
        if (store[id] === undefined) {
            store[id] = state;
            this.migratedRules.add(id);
        }
        return store[id];
    }

    /**
     * Whether an eternal collar holds this rule: it is then forced active,
     * enforced and unconditional, and nobody may change that - the collar
     * dissolving (owner release) is the only unlock.
     */
    isRuleCollarLocked(id: string): boolean {
        return this.ModuleManager.getModule<Eternal>("eternal")?.lockedRuleIds().includes(id) ?? false;
    }

    /** Whether the player may change rule states locally. */
    canEdit(): boolean {
        const authority = this.ModuleManager.getModule<Authority>("authority");
        return authority?.hasPermission(Player.MemberNumber ?? -1, "rules.edit") ?? false;
    }

    /** Shareable code containing every rule's state, settings and the shared global conditions. */
    exportCode(): string {
        return encodeExport("rules", this.exportPayload());
    }

    /** The rules export payload; also embedded as-is in the "everything" code. */
    exportPayload(): unknown {
        return jsonClone({ rules: this.Data.rules, globalConditions: this.Data.globalConditions });
    }

    /** Applies a rules code; returns how many rules were imported. */
    importCode(code: string): number {
        if (!this.canEdit()) {
            return 0;
        }
        const payload = decodeExport(code, "rules");
        if (typeof payload !== "object" || payload === null) {
            return 0;
        }
        // Current codes wrap the rules record together with globalConditions;
        // older codes are the bare record ("rules" is never a rule id)
        let rulesRecord = payload as Record<string, unknown>;
        const wrapped = rulesRecord.rules;
        if (typeof wrapped === "object" && wrapped !== null) {
            if (rulesRecord.globalConditions !== undefined) {
                this.setGlobalConditions(rulesRecord.globalConditions);
            }
            rulesRecord = wrapped as Record<string, unknown>;
        }
        let applied = 0;
        for (const [id, raw] of Object.entries(rulesRecord)) {
            if (!this.registry.has(id) || typeof raw !== "object" || raw === null) {
                continue;
            }
            const state = raw as Partial<RuleStateData>;
            if (typeof state.enforce === "boolean") {
                this.setRuleEnforce(id, state.enforce);
            }
            if (typeof state.log === "boolean") {
                this.setRuleLog(id, state.log);
            }
            if (typeof state.announce === "boolean") {
                this.setRuleAnnounce(id, state.announce);
            }
            if (typeof state.useGlobal === "boolean") {
                this.setRuleUseGlobal(id, state.useGlobal);
            }
            if (typeof state.settings === "object" && state.settings !== null) {
                for (const [name, value] of Object.entries(state.settings)) {
                    this.setRuleSetting(id, name, value);
                }
            }
            this.setRuleActive(id, state.active === true);
            applied++;
        }
        // An eternal collar survives any import: its rules snap back on
        this.ModuleManager.getModule<Eternal>("eternal")?.holdRules();
        return applied;
    }

    /** The rule preset in use, or null. With all of its rules off there is none left to speak of. */
    get ActivePreset(): RulePreset | null {
        const preset = resolvePreset(this.Data.preset, (id) => this.registry.has(id));
        return preset && Object.keys(preset.rules).some((id) => this.peekRuleState(id).active) ? preset : null;
    }

    /** Whether the preset has got more rules since it was put on. */
    get PresetIsOld(): boolean {
        return presetIsOld(this.ActivePreset, this.Data.presetBy);
    }

    /** Who put the preset on the player, or null when they did it themselves. */
    get PresetGiver(): Originator | null {
        const by = this.Data.presetBy as Originator | null | undefined;
        if (by !== undefined) {
            return by;
        }
        // Put on before 0.3.0, when only the rules knew who switched them on
        return Object.keys(this.ActivePreset?.rules ?? {}).map((id) => this.peekRuleState(id))
            .find((state) => state.active && state.addedBy && state.addedBy.member !== Player.MemberNumber)?.addedBy ?? null;
    }

    /**
     * Who is in charge of the player as far as this rule goes: their owner, whoever has their keys, and
     * whoever put the preset on them that the rule belongs to. Rules leave the way to these people open.
     */
    inCharge(id: string): InCharge[] {
        const authority = this.ModuleManager.getModule<Authority>("authority");
        const owner = Player.Ownership?.MemberNumber;
        return inChargeOf(
            typeof owner === "number" && authority?.isOwner(owner) ? { member: owner, name: Player.Ownership!.Name } : null,
            authority?.KeyHolder, this.ActivePreset?.rules[id] ? this.PresetGiver : null,
        );
    }

    /** Whether the change being made right now may not touch this rule at all. */
    private presetMaySkip(id: string): boolean {
        return this.sealedByOwner(id) || this.sealedByBet(id) || this.isRuleCollarLocked(id);
    }

    /**
     * Switches a preset on (null = off): the rules the previous one brought
     * along go off, the new ones on. A rule that was on before all presets
     * is how it was again. Rules the owner, a lost bet or the eternal collar
     * holds stay as they are.
     * @returns how many of the preset's rules could not be touched, or null when the data is no preset
     */
    applyRulePreset(raw: unknown, by?: Originator): number | null {
        const preset = resolvePreset(raw, (id) => this.registry.has(id));
        if (preset === null && raw !== null) {
            return null;
        }
        const current = this.ActivePreset, next = preset?.rules ?? {};
        const old = { ...current?.rules };
        if (current && this.Data.presetBy === undefined) {
            ONCE_PART[current.id]?.forEach((id) => { old[id] ??= {}; });
        }
        // Putting the changes back does not hand the player to somebody else
        const giver = (current?.id === preset?.id && current?.name === preset?.name ? this.PresetGiver : null)
            ?? (by && by.member !== Player.MemberNumber ? { member: by.member, name: by.name } : null);
        const before = Object.keys(old).length === 0 ? {} : { ...this.Data.beforePreset as Record<string, BeforePreset> };
        // A lost rule stays as the bet has it. The preset is under it, for when the bet is over
        const below = (id: string): RuleBefore | null =>
            (this.sealedByBet(id) && !this.sealedByOwner(id) && !this.isRuleCollarLocked(id) ? this.bets?.ruleBefore(id) ?? null : null);
        for (const id of Object.keys(old)) {
            const earlier = before[id];
            const lost = below(id);
            // Switched off by hand in the meantime, it does not come back
            const active = (lost ?? this.peekRuleState(id)).active;
            if (!active || !next[id]) {
                delete before[id];
            }
            if (!active || next[id]) {
                continue;
            }
            if (lost) {
                this.bets!.setRuleBefore(id, earlier ? { active: true, ...earlier } : { ...lost, active: false });
            } else if (this.presetMaySkip(id)) {
                continue;
            } else if (earlier) {
                this.takeOver(id, earlier);
            } else {
                this.setRuleActive(id, false);
            }
        }
        let skipped = 0;
        for (const [id, settings] of Object.entries(next)) {
            const lost = below(id);
            const now = lost ?? this.peekRuleState(id);
            if (now.active && !old[id] && (lost || !this.presetMaySkip(id))) {
                before[id] = jsonClone({ enforce: now.enforce, settings: now.settings });
            }
            if (lost) {
                this.bets!.setRuleBefore(id, { active: true, enforce: true, settings: { ...lost.settings, ...settings } });
            }
            if (this.presetMaySkip(id)) {
                skipped++;
                continue;
            }
            this.takeOver(id, { enforce: true, settings });
            this.setRuleActive(id, true, by);
        }
        this.Data.beforePreset = before;
        this.Data.preset = preset === null ? null : presetPayload(preset);
        this.Data.presetBy = preset === null ? null : giver;
        if (this.ownerActing) {
            this.bets?.letGo(Object.keys(preset?.rules ?? {}));
        }
        return skipped;
    }

    private takeOver(id: string, { enforce, settings }: BeforePreset): void {
        for (const [name, value] of Object.entries(settings)) {
            this.setRuleSetting(id, name, value);
        }
        this.setRuleEnforce(id, enforce);
    }

    private get bets(): Bets | undefined {
        return this.ModuleManager.getModule<Bets>("bets");
    }

    /** Whether the player lost this rule in a bet that still runs. */
    isRuleBetHeld(id: string): boolean {
        return this.bets?.holdsRule(id) === true;
    }

    /** Moves the end of a rule's own timer; returns whether it has one that may be moved. */
    moveTimer(id: string, ms: number): boolean {
        const state = this.peekRuleState(id);
        if (!state.active || typeof state.conditions?.timerEnd !== "number" || this.sealedByOwner(id) || this.isRuleBetHeld(id)) {
            return false;
        }
        this.ruleState(id).conditions!.timerEnd = state.conditions.timerEnd + ms;
        return true;
    }

    /** Gives a rule without an end one; not when it is held by something else. */
    startTimer(id: string, end: number): void {
        const state = this.peekRuleState(id);
        if (state.active && typeof state.conditions?.timerEnd !== "number"
            && !this.sealedByOwner(id) && !this.isRuleBetHeld(id) && !this.isRuleCollarLocked(id)) {
            this.ruleState(id).conditions = { ...state.conditions, timerEnd: end, timerAction: "deactivate" };
        }
    }

    setRuleActive(id: string, active: boolean, by?: Originator): void {
        if (!active && this.isRuleCollarLocked(id)) {
            BCSNotifyPlayer("This rule is held by your eternal collar and cannot be switched off.");
            return;
        }
        if (!active && this.sealedByBet(id)) {
            BCSNotifyPlayer(`You lost a bet: the rule "${this.registry.get(id)?.name ?? id}" stays on until that is over.`);
            return;
        }
        const state = this.ruleState(id);
        if (state.active === active) {
            return;
        }
        if (this.sealedByOwner(id)) {
            BCSNotifyPlayer(`Your owner has locked the rule "${this.registry.get(id)?.name ?? id}" - only they can change it.`);
            return;
        }
        state.active = active;
        if (active) {
            state.addedBy = by ?? { member: Player.MemberNumber ?? -1, name: Player.Nickname || Player.Name };
            if (!this.RuleOrder.includes(id)) {
                this.Data.ruleOrder = [...this.RuleOrder, id];
            }
            this.installRule(id);
        } else {
            delete state.addedBy;
            // The timer belonged to this time only, not to the next
            delete state.conditions?.timerEnd;
            delete state.conditions?.timerAction;
            this.uninstallRule(id);
        }
        this.Events.emit("ruleChanged", { rule: id, active });
    }

    /** Switches off what comes from people who have no say over the player any more, or with `all` everything. Returns how many rules. */
    dropOthers(all = false): number {
        const authority = this.ModuleManager.getModule<Authority>("authority");
        const goes = (by: Originator | null | undefined, id: string): boolean => all || authority?.hasSay(by?.member, "rules.edit", id) === false;
        const on = (): string[] => [...this.registry.keys()].filter((id) => this.peekRuleState(id).active && !this.isRuleBetHeld(id));
        const before = on().length;
        if (this.ActivePreset && goes(this.PresetGiver, "_global_")) {
            this.applyRulePreset(null);
        }
        for (const id of on()) {
            if (goes(this.peekRuleState(id).addedBy, id)) {
                this.setRuleActive(id, false);
            }
        }
        return before - on().length;
    }

    setRuleEnforce(id: string, value: boolean): void {
        if (this.sealedByOwner(id)
            || (!value && (this.isRuleCollarLocked(id) || this.sealedByBet(id)))) {
            return;
        }
        this.ruleState(id).enforce = value;
    }

    setRuleLog(id: string, value: boolean): void {
        if (this.sealedByOwner(id)) {
            return;
        }
        this.ruleState(id).log = value;
    }

    setRuleAnnounce(id: string, value: boolean): void {
        if (this.sealedByOwner(id)) {
            return;
        }
        this.ruleState(id).announce = value;
    }

    /** Sets a rule's conditions (sanitized); pass null/{} to clear. */
    setRuleConditions(id: string, raw: unknown): boolean {
        if (!this.registry.has(id) || this.isRuleCollarLocked(id) || this.sealedByBet(id) || this.sealedByOwner(id)) {
            return false;
        }
        const sanitized = sanitizeConditions(raw);
        if (sanitized === null) {
            return false;
        }
        if (Object.keys(sanitized).length === 0) {
            delete this.ruleState(id).conditions;
        } else {
            this.ruleState(id).conditions = sanitized;
        }
        return true;
    }

    /** Whether the rule currently applies (active + conditions met). */
    ruleInEffect(id: string): boolean {
        // What was lost in a bet counts always: no conditions; BCX only where it would clash
        const deferred = this.ruleDeferredToBCX(id);
        if (this.isRuleBetHeld(id)) {
            return !deferred;
        }
        const state = this.peekRuleState(id);
        // Rules held by the eternal collar apply unconditionally: no conditions, no BCX
        // deferral - the lock must not be escapable through either
        if (this.isRuleCollarLocked(id)) {
            return state.active;
        }
        return state.active
            && !deferred
            && conditionsMet(this.effectiveConditions(id), this.ModuleManager.getModule<Roles>("roles"));
    }

    /**
     * Whether BCS keeps this rule to itself: the player chose that, or someone
     * holds them to it, so that their own BCX is no way around it.
     */
    private takesFromBCX(id: string): boolean {
        const core = this.ModuleManager.getModule<Core>("core");
        return core?.bcsLeads() === true || core?.isHeld() === true || this.isRuleOwnerLocked(id) || this.isRuleBetHeld(id);
    }

    /**
     * Live status of this rule's BCX equivalent in tandem mode:
     * "inEffect" - BCX polices it right now (BCS defers);
     * "both" - on in BCX as well, but BCS does not wait for it;
     * "active" - switched on in BCX but its conditions do not currently hold
     * (BCS does NOT defer - BCX is not policing - but the rule is listed so
     * the full BCX coverage stays visible);
     * "none" - no equivalent, or not on in BCX.
     */
    bcxEquivalentStatus(id: string): BCXEquivalentStatus {
        const definition = this.registry.get(id);
        if (!definition?.bcxEquivalent || !this.SDK.bcxInstalled()) {
            return "none";
        }
        let state = this.bcxRuleStates.get(definition.bcxEquivalent);
        if (state === undefined) {
            try {
                state = this.SDK.bcxAPI()?.getRuleState(definition.bcxEquivalent) ?? null;
            } catch {
                state = null;
            }
            this.bcxRuleStates.set(definition.bcxEquivalent, state);
        }
        try {
            if (state?.inEffect === true) {
                return this.takesFromBCX(id) && !clashes(id) && this.peekRuleState(id).active ? "both" : "inEffect";
            }
            // `condition` exists once the rule is added in BCX; its `active`
            // flag is BCX's on/off toggle
            const condition = state?.condition as { active?: boolean } | null | undefined;
            return condition?.active === true ? "active" : "none";
        } catch {
            return "none";
        }
    }

    /**
     * BCX's names for the rules that BCS has on and keeps to itself. Without
     * those that only record here while BCX really blocks.
     */
    bcxTwins(): string[] {
        if (!this.Config.Active) {
            return [];
        }
        const twins: string[] = [];
        for (const [id, { bcxEquivalent }] of this.registry) {
            const state = this.peekRuleState(id);
            if (bcxEquivalent && (state.active || this.isRuleBetHeld(id)) && this.takesFromBCX(id)
                && (state.enforce || this.SDK.bcxAPI()?.getRuleState(bcxEquivalent)?.isEnforced !== true)) {
                twins.push(bcxEquivalent);
            }
        }
        return twins;
    }

    nameOfBCXTwin(bcxId: string): string | undefined {
        return [...this.registry.values()].find((definition) => definition.bcxEquivalent === bcxId)?.name;
    }

    /**
     * True when tandem mode hands this rule over to BCX: the equivalent is
     * currently in effect. An equivalent that is active but conditionally off
     * does not defer - BCX is not policing, so the BCS rule keeps running.
     * BCX toggling its rule immediately un-pauses ours - the query is live.
     */
    ruleDeferredToBCX(id: string): boolean {
        if (this.bcxEquivalentStatus(id) !== "inEffect") {
            return false;
        }
        // What clashes waits even when BCS keeps the rule to itself: BCX is asked to let go
        // (see Overlap), and as long as it does not, fighting over it helps nobody
        return (clashes(id) || !this.takesFromBCX(id))
            && (!this.peekRuleState(id).enforce
                || this.bcxRuleStates.get(this.registry.get(id)!.bcxEquivalent!)?.isEnforced === true);
    }

    /**
     * Mirrors the BCX-equivalent statuses into this module's public data, so
     * remote viewers see which rules BCX covers on this client. Written only
     * on change; the changed-category broadcast then refreshes room mirrors.
     */
    private publishBCXStatus(): void {
        const statuses: Record<string, BCXEquivalentStatus> = {};
        if (this.SDK.bcxInstalled()) {
            for (const id of this.registry.keys()) {
                const status = this.bcxEquivalentStatus(id);
                if (status !== "none") {
                    statuses[id] = status;
                }
            }
        }
        if (JSON.stringify(this.Data.bcxRules ?? {}) !== JSON.stringify(statuses)) {
            this.Data.bcxRules = statuses;
        }
    }

    /** Sets a rule's custom setting; the value must match the setting's declared type. */
    setRuleSetting(id: string, name: string, value: unknown): boolean {
        const definition = this.registry.get(id);
        const setting = definition?.settings?.find((s) => s.name === name);
        if (!setting || this.sealedByBet(id) || this.sealedByOwner(id)) {
            return false;
        }
        if (!settingFits(setting, value)) {
            return false;
        }
        this.ruleState(id).settings[name] = value;
        return true;
    }

    override Init(): Promise<void> {
        for (const definition of RULE_DEFINITIONS) {
            if (this.registry.has(definition.id)) {
                warn(`Duplicate rule id ${definition.id}, skipping`);
                continue;
            }
            this.registry.set(definition.id, definition);
        }
        return Promise.resolve();
    }

    override get CanDisable(): boolean {
        return true;
    }

    override Load(): void {
        this.addHook("ChatRoomSendChat", 0, (args, next) => this.keepStoppedText(() => next(args)) as void);
        // Last in line: what gets here was changed by a rule at most, not stopped
        this.addHook("ServerSend", -100, (args, next) => {
            this.noteSent(args);
            return next(args);
        });
        // One-time slim-down: stored records identical to the rule's defaults
        // carry no information - older builds mass-materialized all ~85 of
        // them, bloating every save and room-wide sync message
        const store = this.Data.rules as Record<string, RuleStateData>;
        for (const [id, state] of Object.entries(store)) {
            const definition = this.registry.get(id);
            if (definition && JSON.stringify(state) === JSON.stringify(defaultRuleState(definition))) {
                delete store[id];
            }
        }

        this.blindInTheHarshest();
        this.soundsForDolls();
        // Until 0.3.0 no rule was in effect in the Dominant setup. What is still on from then must not suddenly take hold
        if (this.Data.ownInDominant !== true) {
            this.Data.ownInDominant = true;
            if (this.Preset === "Dominant") {
                this.dropOthers(true);
            }
        }
        for (const id of this.registry.keys()) {
            if (this.peekRuleState(id).active) {
                this.installRule(id);
            }
        }

        this.addHook("ChatRoomGenerateChatRoomChatMessage", 0, (args, next) => {
            const message = next(args);
            rememberTyped(message, args[1]);
            return message;
        });

        // Timer expiry: an expired rule deactivates itself
        this.timerCheck = setInterval(() => {
            for (const id of this.registry.keys()) {
                const state = this.peekRuleState(id);
                // A rule's timer is its own, also when it follows the global
                // conditions (which never have one)
                if (this.isRuleCollarLocked(id)
                    || this.isRuleBetHeld(id)) {
                    continue;
                }
                if (state.active && conditionsExpired(state.conditions)) {
                    const name = this.registry.get(id)!.name;
                    if (state.conditions?.timerAction === "remove") {
                        delete state.conditions;
                    } else if (state.conditions) {
                        delete state.conditions.timerEnd;
                        delete state.conditions.timerAction;
                    }
                    // On a locked rule only the owner can have set this timer
                    this.asOwner(() => this.setRuleActive(id, false));
                    BCSNotifyPlayer(`The rule "${name}" has expired.`);
                    this.ModuleManager.getModule<Logging>("logging")?.log("rule", `The time of the rule "${name}" ran out`);
                }
            }
            // Same beat keeps the synced BCX coverage map fresh for remote viewers
            this.publishBCXStatus();
        }, 5000);

        // Incoming remote edits: validate permission and value here - the
        // requester's UI is never trusted.
        this.addSyncListener("RuleCommand", (sender, content) => this.onRuleCommand(sender, content));
        this.addSyncListener("RuleCommandBatch", (sender, content) => this.onRuleCommandBatch(sender, content));
        this.addSyncListener("RuleCommandResult", (sender, content) => {
            if (content.ok === false) {
                NotifyRefused(sender, "rule change", content.reason);
                // Our optimistic mirror is wrong - ask for a fresh sync
                this.ModuleManager.getModule<DataSync>("data-sync")?.settingSync(true, sender.MemberNumber);
            }
        });
        this.addSyncListener("RuleCommandBatchResult", (sender, content) => {
            const failures = Array.isArray(content.failures) ? content.failures : [];
            if (content.ok === false && failures.length > 0) {
                const first = failures[0] as { reason?: string } | undefined;
                NotifyRefused(sender, failures.length === 1 ? "rule change" : `${failures.length} rule changes`, first?.reason);
                // Some optimistic mirror edits are wrong - ask for a fresh sync
                this.ModuleManager.getModule<DataSync>("data-sync")?.settingSync(true, sender.MemberNumber);
            }
        });
    }

    /** Until 0.2.1 the harshest presets came with "Heavy", which let the blind notice who is there. Whoever is in one gets it right, once. */
    private blindInTheHarshest(): void {
        if (this.Data.totalBlind === true) {
            return;
        }
        this.Data.totalBlind = true;
        const id = "settings.sensdep";
        const wanted = ["complete", "unheard"].includes(this.ActivePreset?.id ?? "") ? this.ActivePreset!.rules[id]!.value : undefined;
        if (wanted !== undefined && this.peekRuleState(id).active && this.peekRuleState(id).settings.value === "Heavy" && !this.isRuleBetHeld(id)) {
            this.ruleState(id).settings.value = wanted;
        }
    }

    /** In 0.3.0 a Doll could only wiggle. Whoever is one gets the sounds into the gag back, once. */
    private soundsForDolls(): void {
        if (this.Data.dollSounds === true) {
            return;
        }
        this.Data.dollSounds = true;
        const id = "control.activities";
        const { active, settings } = this.peekRuleState(id);
        if (this.ActivePreset?.id === "doll" && active && settings.ownBody === "Only a wiggle" && !this.isRuleBetHeld(id)) {
            this.ruleState(id).settings.ownBody = DOLL_BODY;
        }
    }

    override Unload(): void {
        if (this.timerCheck !== null) {
            clearInterval(this.timerCheck);
            this.timerCheck = null;
        }
        for (const id of [...this.installed]) {
            this.uninstallRule(id);
        }
        clearTimeout(this.hiddenTimer);
        this.hiddenTimer = undefined;
        this.countAll();
        clearTimeout(this.countTimer);
        this.countTimer = undefined;
        super.Unload();
    }

    private hookOwner(id: string): string {
        return `rules:${id}`;
    }

    private installRule(id: string): void {
        if (this.installed.has(id)) {
            return;
        }
        const definition = this.registry.get(id)!;
        try {
            definition.load(this.buildContext(definition));
            this.installed.add(id);
            debug(`Rule installed: ${id}`);
        } catch (e) {
            warn(`Failed to install rule ${id}:`, e);
            // Full teardown, not just hooks: a partial load may already have
            // registered intervals and cleanup callbacks, and since the rule
            // never entered `installed`, Unload would not clear them either
            this.uninstallRule(id);
        }
    }

    private uninstallRule(id: string): void {
        this.SDK.removeHooks(this.hookOwner(id));
        for (const timer of this.ruleTimers.get(id) ?? []) {
            clearInterval(timer);
        }
        this.ruleTimers.delete(id);
        for (const cleanup of this.ruleCleanups.get(id) ?? []) {
            try {
                cleanup();
            } catch (e) {
                warn(`Rule ${id} cleanup failed:`, e);
            }
        }
        this.ruleCleanups.delete(id);
        this.installed.delete(id);
        debug(`Rule uninstalled: ${id}`);
    }

    private buildContext(definition: RuleDefinition): RuleContext {
        const state = (): RuleStateData => this.peekRuleState(definition.id);
        return {
            hook: (functionName, priority, hook) => {
                this.SDK.addHook(this.hookOwner(definition.id), functionName, priority, hook);
            },
            setting: <T>(name: string): T => state().settings[name] as T,
            interval: (callback: () => void, ms: number) => {
                const timer = setInterval(callback, ms);
                const timers = this.ruleTimers.get(definition.id) ?? [];
                timers.push(timer);
                this.ruleTimers.set(definition.id, timers);
            },
            timeout: (callback: () => void, ms: number) => {
                // Shares the interval registry - clearInterval cancels
                // timeout ids too (same browser timer pool)
                const timer = setTimeout(callback, ms) as unknown as ReturnType<typeof setInterval>;
                const timers = this.ruleTimers.get(definition.id) ?? [];
                timers.push(timer);
                this.ruleTimers.set(definition.id, timers);
            },
            cleanup: (callback: () => void) => {
                const cleanups = this.ruleCleanups.get(definition.id) ?? [];
                cleanups.push(callback);
                this.ruleCleanups.set(definition.id, cleanups);
            },
            inEffect: () => this.ruleInEffect(definition.id),
            isEnforced: () => state().enforce && this.ruleInEffect(definition.id),
            isLogged: () => state().log && this.ruleInEffect(definition.id),
            trigger: (target?: number | null) => {
                if (!this.ruleInEffect(definition.id)) {
                    return;
                }
                this.reportTrigger(definition.id, "trigger", target ?? null);
                this.announceBreach(definition, "trigger");
            },
            triggerAttempt: (target?: number | null) => {
                if (!this.ruleInEffect(definition.id)) {
                    return;
                }
                this.reportTrigger(definition.id, "triggerAttempt", target ?? null);
                this.announceBreach(definition, "triggerAttempt");
            },
            notify: (message: string) => {
                this.pendingWhy.delete(definition.id);
                this.tell(definition.id, message);
            },
            tellRoom: (message: string) => this.tellRoom(definition.id, message),
            hides: () => this.hidden(definition.id),
            explainOnce: (message: string) => {
                if (!this.explained.has(definition.id)) {
                    this.explained.add(definition.id);
                    TellPlayer(`${message} It is "${definition.name}": ${this.reasonFor(definition.id)}`);
                }
            },
            inCharge: () => this.inCharge(definition.id).map(({ member }) => member),
            isInCharge: (memberNumber) => this.inCharge(definition.id).some(({ member }) => member === memberNumber),
            highestRoleOf: (memberNumber: number) => {
                const roles = this.ModuleManager.getModule<Roles>("roles");
                return roles?.highestRole(memberNumber) ?? Role.Public;
            },
            getInternal: <T>(name: string): T | undefined => state().internal?.[name] as T | undefined,
            setInternal: (name: string, value: unknown) => {
                const s = state();
                if (value === undefined) {
                    if (s.internal) {
                        delete s.internal[name];
                        if (Object.keys(s.internal).length === 0) {
                            delete s.internal;
                        }
                    }
                } else {
                    (s.internal ??= {})[name] = value;
                }
            },
        };
    }

    private reportTrigger(rule: string, type: "trigger" | "triggerAttempt", target: number | null): void {
        debug(`Rule ${type}: ${rule}`, target === null ? "" : `target #${target}`);
        this.count(rule, type, target);
        this.speechStopped ||= type === "triggerAttempt" && this.registry.get(rule)?.category === "Speech";
        if (this.peekRuleState(rule).enforce && !this.pendingWhy.has(rule)) {
            // The rule's own message comes right after this; if it has none, this one says what stopped the player
            this.pendingWhy.add(rule);
            queueMicrotask(() => {
                if (this.pendingWhy.delete(rule)) {
                    this.tell(rule, `The rule "${this.registry.get(rule)?.name ?? rule}" is on.`, true);
                }
            });
        }
    }

    /** What still has to go into the log and the statistics. */
    private readonly uncounted = new Map<string, { rule: string; type: "trigger" | "triggerAttempt"; target: number | null; times: number }>();
    private countTimer: ReturnType<typeof setTimeout> | undefined;

    /** The first one counts right away, what follows is collected: every entry saves and uploads everything anew. */
    private count(rule: string, type: "trigger" | "triggerAttempt", target: number | null): void {
        const key = `${rule} ${type} ${target}`;
        this.uncounted.set(key, { rule, type, target, times: (this.uncounted.get(key)?.times ?? 0) + 1 });
        if (this.countTimer === undefined) {
            this.countAll();
        }
    }

    private countAll(): void {
        clearTimeout(this.countTimer);
        this.countTimer = undefined;
        if (this.uncounted.size > 0) {
            const all = [...this.uncounted.values()];
            this.uncounted.clear();
            this.countTimer = setTimeout(() => this.countAll(), COUNT_TOGETHER);
            all.forEach((entry) => this.Events.emit("ruleTriggered", entry));
        }
    }

    // --- Telling the player what stops them ---

    /** Rules that just stopped the player and have not said so yet. */
    private readonly pendingWhy = new Set<string>();
    /** Rules that just took buttons away. */
    private readonly pendingHidden = new Set<string>();
    private hiddenTimer: ReturnType<typeof setTimeout> | undefined;
    private hiddenAt = -Infinity;
    /** Rules that said until the next login what they do. */
    private readonly explained = new Set<string>();
    /** When each reason was last given. Most rules of a preset share theirs, so it does not come with every one. */
    private readonly reasons = new Map<string, number>();
    private readonly forPlayer = new Limiter(3 * MINUTE, 3, MINUTE / 2);
    private readonly forRoom = new Limiter(5 * MINUTE, 2, MINUTE);

    /** Tells the player what a rule just did, now and then with where it comes from. */
    private tell(id: string, message: string, named = false): void {
        // What was in the chat has not been seen by somebody who looks at a menu now
        if (!this.forPlayer.allows(`${chatInSight() ? "" : "pop-up "}${message}`)) {
            return;
        }
        const reason = this.newReason(id);
        TellPlayer(reason === null ? message
            : named ? `${message.replace(/\.$/, "")}: ${reason}` : `${message} It is "${this.registry.get(id)?.name ?? id}": ${reason}`);
    }

    /** Where the rule comes from, unless the player was told so not long ago. */
    private newReason(id: string): string | null {
        const reason = this.reasonFor(id);
        const last = this.reasons.get(reason);
        if (last !== undefined && Date.now() - last < EXPLAIN_AGAIN) {
            return null;
        }
        this.reasons.set(reason, Date.now());
        return reason;
    }

    /** An action message about a rule. Everybody in the room reads these, so they come even more rarely. */
    private tellRoom(id: string, message: string): void {
        if (ServerPlayerIsInChatRoom() && this.forRoom.allows(id)) {
            SendAction(message);
        }
    }

    /** A rule stopped what the player was just saying. */
    private speechStopped = false;
    /** The player's own words went out all the same. */
    private speechSent = false;
    private noteSent(args: unknown[]): void {
        this.speechSent ||= spokenPayload(args, ["Chat", "Whisper", "Emote"]) !== null;
    }
    /** What a rule stopped goes back into the chat box, so nobody has to write a long line again because of one word. */
    private keepStoppedText(send: () => unknown): unknown {
        const input = document.getElementById("InputChat") as HTMLTextAreaElement | null;
        const text = input?.value ?? "";
        this.speechStopped = this.speechSent = false;
        const result = send();
        if (this.speechStopped && !this.speechSent && input && input.value === "" && text !== "") {
            input.value = text;
            input.dispatchEvent(new InputEvent("input"));
        }
        return result;
    }

    /** Where a rule comes from and who can lift it, in one or two sentences. */
    reasonFor(id: string): string {
        const lost = this.bets?.reasonFor(id);
        if (lost) {
            return lost;
        }
        if (this.isRuleCollarLocked(id)) {
            return "it belongs to your eternal collar. That only ends if your owner releases you in the game.";
        }
        const by = this.peekRuleState(id).addedBy;
        const own = !by || by.member === Player.MemberNumber;
        const from = own ? "you put it on yourself." : `${by.name} put it on you.`;
        const out = this.isRuleOwnerLocked(id) ? "Only your owner can switch it off."
            : this.canEdit() ? "You can switch it off under Rules in your BCS."
                : "Whoever controls your BCS can switch it off.";
        return `${from} ${out}`;
    }

    /** Several rules take buttons from the same menu: one message for all of them. */
    private hidden(id: string): void {
        if (this.explained.has(id) || this.pendingHidden.has(id) || Date.now() - this.hiddenAt < HIDDEN_AGAIN) {
            return;
        }
        this.pendingHidden.add(id);
        this.hiddenTimer ??= setTimeout(() => {
            this.hiddenTimer = undefined;
            const ids = [...this.pendingHidden];
            this.pendingHidden.clear();
            ids.forEach((rule) => this.explained.add(rule));
            this.hiddenAt = Date.now();
            const names = ids.map((rule) => `"${this.registry.get(rule)?.name ?? rule}"`);
            const reason = ids.length === 1 ? this.newReason(ids[0]!) : null;
            TellPlayer(ids.length === 1
                ? `Some buttons or options are missing because of the rule ${names[0]}${reason === null ? "." : `: ${reason}`}`
                : `Some buttons or options are missing because of the rules ${names.slice(0, -1).join(", ")} and ${names.at(-1)}. `
                    + "Your BCS shows under Rules where they come from and who can switch them off.");
        }, 150);
    }

    /** So whoever is in charge can see what the player changed while they were away. */
    recordOwnChange(text: string): void {
        this.ModuleManager.getModule<Logging>("logging")?.log("rule", text);
    }

    /** Whether the room hears nothing about what this player tries in vain. */
    get Unheard(): boolean {
        return this.Config.Active && this.peekRuleState(UNHEARD).enforce && this.ruleInEffect(UNHEARD);
    }

    /** Announces a breach to the room as an action message, when the rule wants it. */
    private announceBreach(definition: RuleDefinition, type: "trigger" | "triggerAttempt"): void {
        if (!this.peekRuleState(definition.id).announce || !ServerPlayerIsInChatRoom()
            || (type === "triggerAttempt" && this.Unheard)) {
            return;
        }
        const template = type === "triggerAttempt"
            ? definition.announceAttempt
            : (definition.announceViolation ?? definition.announceAttempt);
        if (!template) {
            return;
        }
        this.tellRoom(definition.id, template.replace(/\{Name\}/g, Player.Nickname || Player.Name));
    }

    /**
     * Validates and applies one remote command - permission, preset and lock
     * checks included - WITHOUT any notification, reply or sync (the single
     * and batched entry points add their own).
     */
    private applyRemoteCommand(sender: Character, senderNumber: number, content: BCSMessageContent): RemoteCommandResult {
        const owner = this.ModuleManager.getModule<Authority>("authority")?.isOwner(senderNumber) === true;
        return owner
            ? this.asOwner(() => this.runRemoteCommand(sender, senderNumber, content, true))
            : this.runRemoteCommand(sender, senderNumber, content, false);
    }

    private runRemoteCommand(sender: Character, senderNumber: number, content: BCSMessageContent, owner: boolean): RemoteCommandResult {
        const { action, rule, name, value } = content;
        const authority = this.ModuleManager.getModule<Authority>("authority");

        const hardcore = this.ModuleManager.getModule<Core>("core")?.hardcoreSenderBlock(senderNumber);
        if (hardcore) {
            return { ok: false, reason: hardcore };
        }

        if (action === "applyPreset") {
            if (!authority?.hasPermission(senderNumber, "rules.edit", "_global_")) {
                return { ok: false, reason: "no permission for their rules" };
            }
            const before = this.ActivePreset?.name;
            const skipped = this.applyRulePreset(value ?? null, { member: senderNumber, name: nameOf(sender) });
            if (skipped === null) {
                return { ok: false, reason: "they do not know this preset" };
            }
            const active = this.ActivePreset?.name;
            const note = skipped > 0 ? ` (${skipped} locked rule${skipped === 1 ? "" : "s"} left as they were)` : "";
            return active === undefined
                ? { ok: true, notify: `switched your preset ${before ?? ""} off${note}`, log: `switched the preset ${before ?? ""} off`, label: "Preset" }
                : { ok: true, notify: `put you in the preset "${active}"${note}`, log: `applied the preset "${active}"`, label: active, note };
        }

        // Global conditions affect every following rule, so a rule-scoped
        // grant is not enough - the scope below only matches full grants
        if (action === "setGlobalConditions") {
            if (!authority?.hasPermission(senderNumber, "rules.edit", "_global_")) {
                return { ok: false, reason: "no permission for when their rules apply" };
            }
            if (this.globalConditionsSealed()) {
                return { ok: false, reason: "their owner has locked rules that go by it" };
            }
            if (!this.setGlobalConditions(value ?? {})) {
                return { ok: false, reason: "invalid command" };
            }
            return {
                ok: true,
                notify: "changed when your rules apply",
                log: "changed when the rules apply",
                label: "when the rules apply",
            };
        }

        if (typeof rule !== "string" || !this.registry.has(rule)) {
            return { ok: false, reason: "unknown rule" };
        }
        if (!authority?.hasPermission(senderNumber, "rules.edit", rule)) {
            return { ok: false, reason: "no permission for this rule" };
        }
        if (action === "setOwnerLock") {
            if (!owner) {
                return { ok: false, reason: "only their owner can lock rules" };
            }
            if (typeof value !== "boolean") {
                return { ok: false, reason: "invalid command" };
            }
            const name = this.registry.get(rule)!.name;
            this.setOwnerLock(rule, value);
            return value
                ? { ok: true, notify: `locked your rule "${name}" - only they can change it now`, log: `locked rule "${name}"`, label: name }
                : { ok: true, notify: `unlocked your rule "${name}"`, log: `unlocked rule "${name}"`, label: name };
        }
        if (this.sealedByOwner(rule)) {
            return { ok: false, reason: "their owner has locked this rule" };
        }
        // Log/announce stay adjustable; everything that could weaken the
        // rule is sealed while the eternal collar is on
        if (this.isRuleCollarLocked(rule) && action !== "setLog" && action !== "setAnnounce") {
            return { ok: false, reason: "this rule is held by an eternal collar" };
        }
        if (this.sealedByBet(rule) && action !== "setLog" && action !== "setAnnounce") {
            return { ok: false, reason: "they lost this rule in a bet" };
        }

        let applied = false;
        let verb = "changed";
        if (action === "setActive" && typeof value === "boolean") {
            this.setRuleActive(rule, value, { member: senderNumber, name: nameOf(sender) });
            verb = value ? "activated" : "deactivated";
            applied = true;
        } else if (action === "setEnforce" && typeof value === "boolean") {
            this.setRuleEnforce(rule, value);
            verb = value ? "started enforcing" : "stopped enforcing";
            applied = true;
        } else if (action === "setLog" && typeof value === "boolean") {
            this.setRuleLog(rule, value);
            verb = value ? "enabled logging for" : "disabled logging for";
            applied = true;
        } else if (action === "setAnnounce" && typeof value === "boolean") {
            this.setRuleAnnounce(rule, value);
            verb = value ? "enabled breach announcements for" : "disabled breach announcements for";
            applied = true;
        } else if (action === "setSetting" && typeof name === "string") {
            applied = this.setRuleSetting(rule, name, value);
            verb = "changed the settings of";
        } else if (action === "setConditions") {
            applied = this.setRuleConditions(rule, value ?? {});
            verb = "changed the conditions of";
        } else if (action === "setUseGlobal" && typeof value === "boolean") {
            this.setRuleUseGlobal(rule, value);
            verb = value ? "set the global conditions for" : "set own conditions for";
            applied = true;
        }

        if (!applied) {
            return { ok: false, reason: "invalid command" };
        }
        // The owner's change must survive the bet, whose end restores the
        // state from before it was lost
        if (owner && action !== "setLog" && action !== "setAnnounce") {
            this.bets?.letGo([rule]);
        }
        const definition = this.registry.get(rule)!;
        return {
            ok: true,
            notify: `${verb} your rule "${definition.name}"`,
            log: `${verb} rule "${definition.name}"`,
            label: definition.name,
        };
    }

    private onRuleCommand(sender: Character, content: BCSMessageContent): void {
        const senderNumber = sender.MemberNumber;
        if (typeof senderNumber !== "number") {
            return;
        }
        const core = this.ModuleManager.getModule<Core>("core");
        const question = this.questionFor(sender, senderNumber, [content]);
        if (question === null || !core) {
            this.runSingleCommand(sender, senderNumber, content);
            return;
        }
        void core.askFirst(sender, senderNumber, question).then((refusal) => {
            if (refusal === null) {
                SendBCSMessage({ message: "SaidYes" }, senderNumber);
                this.runSingleCommand(sender, senderNumber, content);
            } else {
                SendBCSMessage({ message: "RuleCommandResult", ok: false, rule: content.rule, reason: refusal }, senderNumber);
            }
        });
    }

    /** What to ask the player before these commands run, or null when nothing has to be asked. */
    private questionFor(sender: Character, senderNumber: number, commands: BCSMessageContent[]): string | null {
        const authority = this.ModuleManager.getModule<Authority>("authority");
        const core = this.ModuleManager.getModule<Core>("core");
        if (core?.getSetting<boolean>("askPresets") === false || authority?.isOwner(senderNumber) === true
            || authority?.KeyHolder?.member === senderNumber || core?.hardcoreSenderBlock(senderNumber)) {
            return null;
        }
        // Whoever may not do it is refused anyway, without bothering the player
        if (authority?.hasPermission(senderNumber, "rules.edit", "_global_")) {
            for (const { action, value } of commands) {
                const preset = action === "applyPreset" ? resolvePreset(value, (id) => this.registry.has(id)) : null;
                if (preset !== null) {
                    return `${nameOf(sender)} (#${senderNumber}) wants to put you in the preset "${preset.name}" `
                        + `(${Object.keys(preset.rules).length} rules).\n\n${preset.description ? `${preset.description}\n\n` : ""}Do you let them?`;
                }
            }
        }
        const added = new Set(commands
            .filter((c) => c.action === "setActive" && c.value === true && typeof c.rule === "string"
                && this.registry.has(c.rule) && !this.peekRuleState(c.rule).active
                && authority?.hasPermission(senderNumber, "rules.edit", c.rule))
            .map((c) => this.registry.get(c.rule as string)!.name));
        // The safeword is never taken without a word, not even as a single rule
        const safeword = added.has(this.registry.get(SAFEWORD)!.name);
        if (added.size < MANY_RULES && !safeword) {
            return null;
        }
        const names = [...added];
        const more = names.length > 8 ? ` and ${names.length - 8} more` : "";
        return `${nameOf(sender)} (#${senderNumber}) wants to switch on ${names.length === 1 ? "a rule" : `${names.length} rules`} for you: `
            + `${names.slice(0, 8).join(", ")}${more}.\n\n${safeword ? `${SAFEWORD_OFF}\n\n` : ""}Do you let them?`;
    }

    private runSingleCommand(sender: Character, senderNumber: number, content: BCSMessageContent): void {
        const result = this.applyRemoteCommand(sender, senderNumber, content);
        if (!result.ok) {
            SendBCSMessage({ message: "RuleCommandResult", ok: false, rule: content.rule, reason: result.reason }, senderNumber);
            return;
        }
        this.record(sender, senderNumber, result);
        SendBCSMessage({ message: "RuleCommandResult", ok: true, rule: content.rule }, senderNumber);
        this.ModuleManager.getModule<DataSync>("data-sync")?.categorySync(this, senderNumber);
    }

    /** Tells the player what someone just did, and logs it. */
    private record(sender: Character, senderNumber: number, result: { notify: string; log: string }): void {
        BCSNotifyPlayer(`${nameOf(sender)} (#${senderNumber}) ${result.notify}.`);
        this.ModuleManager.getModule<Logging>("logging")
            ?.log("rule", `${nameOf(sender)} (#${senderNumber}) ${result.log}`);
    }

    /** Whether this person may put the player in presets. */
    mayOrderPresets(senderNumber: number): boolean {
        return this.ModuleManager.getModule<Authority>("authority")?.hasPermission(senderNumber, "rules.edit", "_global_") === true;
    }

    /**
     * A preset ordered by whisper (null = off), with the same checks and the
     * same question as one sent from the BCS window.
     * @param tell - answers the one who ordered it, who may not have BCS
     */
    async orderPreset(sender: Character, senderNumber: number, preset: ActivePreset | null, tell: (text: string) => void): Promise<void> {
        const before = this.ActivePreset;
        const anyOn = Object.keys(before?.rules ?? {}).some((id) => this.peekRuleState(id).active);
        if (preset === null && this.mayOrderPresets(senderNumber) && !anyOn) {
            tell("No preset is on.");
            return;
        }
        const content = { message: "RuleCommand", action: "applyPreset", rule: "", value: preset };
        const core = this.ModuleManager.getModule<Core>("core");
        const question = this.questionFor(sender, senderNumber, [content]);
        if (question !== null && core) {
            let refusal = core.askRefusal(senderNumber);
            if (refusal === null) {
                tell(`${Player.Nickname || Player.Name} gets to choose first. You will hear the answer here.`);
                refusal = await core.askFirst(sender, senderNumber, question);
            }
            if (refusal !== null) {
                tell(`Not done: ${refusal}.`);
                return;
            }
        }
        const result = this.applyRemoteCommand(sender, senderNumber, content);
        if (!result.ok) {
            tell(`Not done: ${result.reason}.`);
            return;
        }
        this.record(sender, senderNumber, result);
        this.ModuleManager.getModule<DataSync>("data-sync")?.categorySync(this, senderNumber);
        if (preset !== null) {
            tell(`${result.label} is on${result.note ?? ""}. Whisper "!bcs off" to end it.`);
            return;
        }
        const left = [...this.registry.keys()].filter((id) => this.peekRuleState(id).active).length;
        tell(`${before?.name} is off.${left === 0 ? "" : ` ${left} other rule${left === 1 ? " is" : "s are"} still on.`}`);
    }

    /**
     * A saved batch of edits: every command is validated and applied exactly
     * like a single RuleCommand, but the whole batch produces ONE
     * notification, ONE log entry, ONE reply and ONE data sync - the
     * per-click message flood was noticeably laggy for both sides.
     */
    private onRuleCommandBatch(sender: Character, content: BCSMessageContent): void {
        const senderNumber = sender.MemberNumber;
        if (typeof senderNumber !== "number" || !Array.isArray(content.commands)) {
            return;
        }
        const commands = content.commands.slice(0, 300)
            .filter((c): c is BCSMessageContent => typeof c === "object" && c !== null);
        const core = this.ModuleManager.getModule<Core>("core");
        const question = this.questionFor(sender, senderNumber, commands);
        if (question === null || !core) {
            this.runCommandBatch(sender, senderNumber, commands);
            return;
        }
        void core.askFirst(sender, senderNumber, question).then((refusal) => {
            if (refusal === null) {
                SendBCSMessage({ message: "SaidYes" }, senderNumber);
                this.runCommandBatch(sender, senderNumber, commands);
            } else {
                const failures = commands.map((c) => ({ rule: c.rule, reason: refusal }));
                SendBCSMessage({ message: "RuleCommandBatchResult", ok: false, applied: 0, failures }, senderNumber);
            }
        });
    }

    private runCommandBatch(sender: Character, senderNumber: number, commands: BCSMessageContent[]): void {
        let applied = 0;
        const touched: string[] = [];
        const failures: { rule: unknown; reason: string }[] = [];
        for (const command of commands) {
            const result = this.applyRemoteCommand(sender, senderNumber, command);
            if (result.ok) {
                applied++;
                if (!touched.includes(result.label)) {
                    touched.push(result.label);
                }
            } else {
                failures.push({ rule: command.rule, reason: result.reason });
            }
        }
        if (applied > 0) {
            const shown = touched.slice(0, 4).join(", ");
            const more = touched.length > 4 ? ` +${touched.length - 4} more` : "";
            // Nearly always it is a whole set going on or off. "Enforced" comes along with switching on
            const on = new Set(commands.filter((c) => c.action === "setActive" && c.value === true).map((c) => c.rule));
            const told = commands.filter((c) => !(c.action === "setEnforce" && c.value === true && on.has(c.rule)));
            const value = told[0]?.value;
            const done = failures.length === 0 && told.every((c) => c.action === "setActive" && c.value === value)
                ? `switched ${touched.length} rule${touched.length === 1 ? "" : "s"} ${value === true ? "on" : "off"}` : "changed rules";
            BCSNotifyPlayer(`${nameOf(sender)} (#${senderNumber}) ${done}: ${shown}${more}.`);
            this.ModuleManager.getModule<Logging>("logging")
                ?.log("rule", `${nameOf(sender)} (#${senderNumber}) ${done} (${shown}${more})`);
        }
        SendBCSMessage({ message: "RuleCommandBatchResult", ok: failures.length === 0, applied, failures }, senderNumber);
        if (applied > 0) {
            this.ModuleManager.getModule<DataSync>("data-sync")?.categorySync(this, senderNumber);
        }
    }
}
