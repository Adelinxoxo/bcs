import { ModuleInstance } from "@/system/module/ModuleInstance";
import { ModuleConfig, PermissionDefinition } from "@/system/module/ModuleTypes";
import { BCS_APP_NAME, BCS_SHORT_NAME, BCS_AUTHOR, BCS_VERSION, BCS_VERSION_ENDPOINT, BCS_WEBSITE, PET_PART } from "@/system/Constants";
import { log, warn } from "@/system/Console";
import { InfoBeep } from "@/utils/BCUtils";
import { BCSVersionCompare, parseBCSVersion } from "@/utils/Version";
import { AnySetting } from "@/system/gui/Settings";

import { BCSNotifyLines, BCSNotifyPlayer, EscapeHtml, SendAction, SendBCSMessage } from "@/utils/Messaging";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import { KnownMember, bindMemberCache, rememberCharacter } from "@/utils/MemberCache";
import { drawPetRings, ringEntriesFromMirror } from "@/system/pet/PetHud";
import type { BCSCharacter } from "@/utils/BCSCharacter";
import appLogo from "@/images/logo.svg";
import { Role, RoleNames } from "@/system/Roles";
import { planPermissions, setupById } from "@/system/setup/Setups";
import { MAX_OWN_PRESETS, presetPayload } from "@/system/rules/RulePresets";
import type { ActivePreset, RulePreset } from "@/system/rules/RulePresets";
import type { SetupId, SetupPlan } from "@/system/setup/Setups";
import { modalAsk } from "@/gui/Modal";
import type Authority from "@/modules/Authority";
import type Logging from "@/modules/Logging";
import type Strict from "@/modules/Strict";
import { readCollar } from "@/modules/Eternal";
import type Eternal from "@/modules/Eternal";
import type Overlap from "@/modules/Overlap";
import type Rules from "@/modules/Rules";
import type Bets from "@/modules/Bets";
import type { GUI as GUIModule } from "@/modules/GUI";

/** The Protection rule that forces both hardcore options on while in effect. */
export const HARDCORE_RULE = "protect.hardcore";
/** The two hardcore options; personal Core settings, never editable remotely. */
const HARDCORE_SETTINGS = ["hardcoreSelf", "hardcoreOthers"] as const;

/** Who handles what both BCX and BCS can do. */
export const LEADERS = ["BCX leads", "BCS leads"] as const;
export type Leader = typeof LEADERS[number];

const ANSWER_TIME = 2 * 60_000;
/** After a no, the same person cannot ask again for this long. */
const NO_LASTS = 5 * 60_000;

/** Update re-check choices; null ms means the login-time check only. */
const UPDATE_INTERVALS: readonly { label: string; ms: number | null }[] = [
    { label: "30 minutes", ms: 30 * 60_000 },
    { label: "1 hour", ms: 60 * 60_000 },
    { label: "3 hours", ms: 180 * 60_000 },
    { label: "6 hours", ms: 360 * 60_000 },
    { label: "Login only", ms: null },
];

/**
 * Core housekeeping module: run preset, update notifications and, in tandem
 * mode, the BCX connection.
 */
export default class Core extends ModuleInstance {

    protected readonly SystemConfig: ModuleConfig = {
        Name: "Core",
        Version: BCS_VERSION,
        Author: BCS_AUTHOR,
        Description: "BCS core housekeeping",
        Active: true,
        HoverText: "General BCS settings: notifications and core behavior.",
        PublicData: false,
        Reference: "core",
        MenuString: "General",
    };

    override get Defaults(): Record<string, unknown> {
        return {
            ...super.Defaults,
            firstRun: true,
            setup: "Switch",
            knownMembers: {},
            conditionPresets: [],
            rulePresets: [],
        };
    }

    override get Permissions(): PermissionDefinition[] {
        return [{
            id: "core.modules",
            label: "Switch BCS modules on or off",
            defaultRole: Role.Owner,
            defaultSelf: true,
        }];
    }

    /**
     * Whether the player gave their own control away: only someone who may
     * edit their permissions can hand it back. Before the first setup
     * nothing is locked.
     */
    isLockedOut(): boolean {
        return !this.isFirstRun()
            && this.ModuleManager.getModule<Authority>("authority")?.hasPermission(Player.MemberNumber ?? -1, "authority.edit") === false;
    }

    /** Whether others decide about this player's BCS: they gave it away, or someone keeps it to themselves. */
    isHeld(): boolean {
        return this.isLockedOut()
            || (this.ModuleManager.getModule<Authority>("authority")?.SoleControl ?? null) !== null;
    }

    /** Whether BCX runs and steps aside for BCS, rather than the other way round. */
    bcsLeads(): boolean {
        return this.bcxInstalled() && this.getSetting<Leader>("leader") === "BCS leads";
    }

    override get Settings(): AnySetting[] {
        return [
            {
                type: "checkbox",
                name: "modalMode",
                category: "Appearance",
                label: "Open BCS as a floating window",
                hoverText: "Checked, the BCS window opens small and draggable on top of the club "
                    + "- you can keep reading and using chat while configuring. Unchecked, it "
                    + "opens filling the screen (the maximize button switches either way). "
                    + "/bcs menu opens it directly from a room.",
                default: true,
            },
            {
                type: "checkbox",
                name: "askPresets",
                category: "Being controlled",
                label: "Ask me before someone puts a preset on me",
                hoverText: "You get a yes or no question first, also when someone switches on "
                    + "many rules at once. Switched off, everyone you allow to change your rules "
                    + "can do it right away. Your owner never has to ask. Only you can change this.",
                default: true,
            },
            {
                type: "checkbox",
                name: "floatingButton",
                category: "Appearance",
                label: "Floating BCS button",
                hoverText: "Shows a small draggable BCS button over the club that opens the "
                    + "BCS window directly - no need to go through your profile. Drag it "
                    + "anywhere; the spot is remembered on this device.",
                default: false,
                onSet: () => this.ModuleManager.getModule<GUIModule>("gui")?.applyFloatingButton(),
            },
            {
                type: "option",
                name: "uiTheme",
                category: "Appearance",
                label: "BCS window theme",
                hoverText: "Color scheme of the BCS window when the Themed mod is not "
                    + "running - with Themed installed, its palette is used automatically.",
                options: ["Dark", "Light"],
                default: "Dark",
                onSet: () => this.ModuleManager.getModule<GUIModule>("gui")?.applyUiTheme(),
            },
            {
                type: "checkbox",
                name: "roomIcons",
                category: "Appearance",
                label: "Show the BCS icon above BCS users in the room",
                hoverText: "Draws the BCS logo next to BC's status icons above every character "
                    + "running BCS (including you). Hovering it shows their BCS version; a grayed "
                    + "icon means their permissions give you no access.",
                default: true,
            },
            ...(PET_PART ? [{
                type: "checkbox" as const,
                name: "petStatsOthers",
                category: "Appearance",
                label: "Show pet stats under pets who share them",
                hoverText: "Draws the stat rings of every BCS virtual pet in the room who "
                    + "broadcasts their levels (hover a ring for the exact value). Works "
                    + "without the Pet module - watching pets does not make you one.",
                default: false,
            }] : []),
            {
                type: "checkbox",
                name: "hardcoreSelf",
                category: "Hardcore mode",
                label: "Hardcore: block access to my BCS while I am bound",
                hoverText: "While your hands are bound, your own BCS menus and /bcs commands "
                    + "refuse to open - no reconfiguring your way out of a scene. Others' remote "
                    + "access to your BCS keeps working. This is your personal choice: nobody can "
                    + "change it remotely, but the Hardcore Mode rule forces it on while in effect.",
                default: false,
                active: () => !this.hardcoreRuleForced(),
            },
            {
                type: "checkbox",
                name: "hardcoreOthers",
                category: "Hardcore mode",
                label: "Hardcore: block bound people from using my BCS",
                hoverText: "Anyone whose hands are bound is refused when they try to change "
                    + "anything in your BCS (rules, curses, roles, commands, ...) - "
                    + "helpless people should not be configuring anyone. This is your personal "
                    + "choice: nobody can change it remotely, but the Hardcore Mode rule forces "
                    + "it on while in effect.",
                default: false,
                // It would keep the people in charge out
                active: () => !this.hardcoreRuleForced() && !this.isHeld(),
            },
            ...(this.bcxInstalled() ? [{
                type: "option" as const,
                name: "leader",
                category: "General",
                label: "When BCX and BCS have the same rule or curse",
                hoverText: "BCX leads: the BCS one waits while BCX has it on. BCS leads: the BCX one "
                    + "is switched off while BCS has it on, and back on afterwards. BCX keeps "
                    + "the ones you are not allowed to change there.",
                options: [...LEADERS],
                default: "BCX leads",
                active: () => !this.isHeld(),
            }] : []),
            ...this.moduleToggleSettings(),
        ];
    }

    /** One on/off checkbox per disableable feature module. */
    private moduleToggleSettings(): AnySetting[] {
        return this.ModuleManager.Modules.filter((m) => m.CanDisable).map((m) => ({
            type: "checkbox" as const,
            name: `module.${m.Slug}`,
            category: "Modules",
            label: `${m.Config.MenuString || m.Config.Name} module enabled`,
            default: m.DefaultEnabled,
            active: () => this.canManageModules(),
            onSet: (value: boolean) => this.applyModuleEnabled(m.Slug, value),
        }));
    }

    /** Whether the local player may switch modules (core.modules permission). */
    canManageModules(): boolean {
        const authority = this.ModuleManager.getModule<Authority>("authority");
        return authority?.hasPermission(Player.MemberNumber ?? -1, "core.modules") ?? false;
    }

    /** Whether the player has this feature module switched on. */
    isModuleEnabled(slug: string): boolean {
        // An eternal collar or a lost bet keeps the Rules module on -
        // switching it off would silently disarm the locked rules
        if (slug === "rules" && this.rulesModuleLocked() !== null) {
            return true;
        }
        return this.getSetting<boolean>(`module.${slug}`) !== false;
    }

    private get strict(): Strict | undefined {
        return this.ModuleManager.getModule<Strict>("strict");
    }

    private wearsEternalCollar(): boolean {
        return this.ModuleManager.getModule<Eternal>("eternal")?.Collar != null;
    }

    hasOwnerLocks(): boolean {
        return this.ModuleManager.getModule<Authority>("authority")?.OwnerOnly === true
            || (this.ModuleManager.getModule<Rules>("rules")?.OwnerLocks.length ?? 0) > 0;
    }

    /** Why the Rules module cannot be switched off right now, or null when it can. */
    private rulesModuleLocked(): string | null {
        if (this.wearsEternalCollar()) {
            return "you wear an eternal collar";
        }
        if ((this.ModuleManager.getModule<Bets>("bets")?.Debts.length ?? 0) > 0) {
            return "you still have to pay for a lost bet";
        }
        if (this.hasOwnerLocks()) {
            return "your owner has locked rules";
        }
        return this.strict?.State ? "strict mode is on" : null;
    }

    /** Live-applies a toggle: unload stops the module's hooks/listeners immediately. */
    private applyModuleEnabled(slug: string, enabled: boolean): void {
        const module = this.ModuleManager.getModule(slug);
        if (!module?.CanDisable) {
            return;
        }
        const rulesLock = slug === "rules" && !enabled ? this.rulesModuleLocked() : null;
        if (rulesLock !== null) {
            // Snap the checkbox back too - the stored setting must match
            this.setSetting("module.rules", true);
            BCSNotifyPlayer(`The Rules module stays on while ${rulesLock}.`);
            return;
        }
        module.Config.Active = enabled;
        if (enabled) {
            module.Load();
            this.Events.emit("moduleLoaded", { slug });
        } else {
            module.Unload();
            this.Events.emit("moduleUnloaded", { slug });
        }
        BCSNotifyPlayer(`The ${module.Config.MenuString || module.Config.Name} module is now ${enabled ? "enabled" : "disabled"}.`);
    }

    /**
     * The Hardcore Mode rule overrides the two hardcore options at READ time
     * (never writing them): lifting the rule restores the player's own stored
     * choices exactly, with no snapshot to lose or forge.
     */
    override getSetting<T>(name: string): T {
        if ((HARDCORE_SETTINGS as readonly string[]).includes(name) && this.hardcoreRuleForced()) {
            return true as T;
        }
        return super.getSetting(name);
    }

    /** Whether the Hardcore Mode rule currently forces both hardcore options on. */
    hardcoreRuleForced(): boolean {
        const rules = this.ModuleManager.getModule<Rules>("rules");
        if (!rules?.Config.Active || !this.isModuleEnabled("rules")) {
            return false;
        }
        try {
            return rules.peekRuleState(HARDCORE_RULE).enforce && rules.ruleInEffect(HARDCORE_RULE);
        } catch {
            return false;
        }
    }

    /** Hardcore option 1: the player's own BCS is off-limits right now. */
    hardcoreSelfBlocked(): boolean {
        return this.getSetting<boolean>("hardcoreSelf") === true && !Player.CanInteract();
    }

    /**
     * Hardcore option 2: the reason a remote command from this sender must be
     * refused, or null when it may proceed. Commands travel as chat-room
     * messages, so the sender is in the room and their restraints are visible;
     * an unknown sender is let through (nothing to judge them by).
     */
    hardcoreSenderBlock(senderNumber: number): string | null {
        if (this.getSetting<boolean>("hardcoreOthers") !== true
            || this.ModuleManager.getModule<Authority>("authority")?.isOwner(senderNumber)) {
            return null;
        }
        const character = (ChatRoomCharacter ?? []).find((c) => c.MemberNumber === senderNumber);
        if (character && !character.CanInteract()) {
            return "your hands are bound (hardcore mode)";
        }
        return null;
    }

    /** Shows the question; replaceable, so the tests can answer. */
    askPlayer: (text: string) => Promise<boolean> = (text) => modalAsk(text, ANSWER_TIME);
    private asking = false;
    private readonly saidNo = new Map<number, number>();

    /** Why this person cannot ask the player anything right now, or null. */
    askRefusal(senderNumber: number): string | null {
        if (Date.now() < (this.saidNo.get(senderNumber) ?? 0)) {
            return "they said no a moment ago";
        }
        return this.asking ? "they still have another question to answer" : null;
    }

    /**
     * Asks the player on behalf of someone else, one question at a time.
     * Resolves to null for a yes, otherwise to the reason for the other side.
     */
    async askFirst(sender: Character, senderNumber: number, question: string): Promise<string | null> {
        const refusal = this.askRefusal(senderNumber);
        if (refusal !== null) {
            return refusal;
        }
        this.asking = true;
        SendBCSMessage({ message: "Asked" }, senderNumber);
        try {
            const yes = await this.askPlayer(question);
            this.ModuleManager.getModule<Logging>("logging")
                ?.log("authority", `You said ${yes ? "yes" : "no"} to ${sender.Name} (#${senderNumber}): ${question.split("\n")[0]}`);
            if (yes) {
                return null;
            }
            this.saidNo.set(senderNumber, Date.now() + NO_LASTS);
            return "they said no";
        } finally {
            this.asking = false;
        }
    }

    /** The setup the player chose. */
    getPreset(): SetupId {
        const value = super.getSetting<string>("setup");
        return value === "Custom" ? value : setupById(value)?.id ?? "Switch";
    }

    /** Rule presets the player saved, for use on themselves and on everyone they control. */
    get OwnRulePresets(): ActivePreset[] {
        return Array.isArray(this.Data.rulePresets) ? this.Data.rulePresets as ActivePreset[] : [];
    }

    /** Saves a rule preset; one with the same name is replaced. */
    saveOwnRulePreset(preset: RulePreset): void {
        const others = this.OwnRulePresets.filter((p) => p.name !== preset.name);
        if (others.length < MAX_OWN_PRESETS) {
            this.Data.rulePresets = [...others, presetPayload(preset)];
        }
    }

    deleteOwnRulePreset(name: string): void {
        this.Data.rulePresets = this.OwnRulePresets.filter((p) => p.name !== name);
    }

    /** Wipes BCS and starts over. When this may happen is up to strict mode's reset. */
    async factoryReset(): Promise<boolean> {
        const lockedOut = this.isLockedOut();
        if (!await this.Storage.confirmWipe() || this.resetRefusal() !== null) {
            return false;
        }
        await this.ModuleManager.getModule<Overlap>("overlap")?.giveBack();
        this.Storage.wipe();
        if (ServerPlayerIsInChatRoom()) {
            SendAction(`${Player.Nickname || Player.Name} has wiped their BCS${lockedOut ? " to get their control back" : ""}.`);
        }
        this.Core.restart();
        return true;
    }

    /** Why there is no way to a reset at all right now, or null. An owner who is long gone cannot keep it shut. */
    resetRefusal(): string | null {
        if (this.strict?.ownerAbsent()) {
            return null;
        }
        if (this.wearsEternalCollar()) {
            return "You wear an eternal collar, so you cannot reset your BCS.";
        }
        return this.hasOwnerLocks() ? "Your owner locked you in, so you cannot reset your BCS." : null;
    }

    /** Whether the first-run welcome has not been completed yet. */
    isFirstRun(): boolean {
        return this.Data.firstRun === true;
    }

    completeFirstRun(): void {
        this.Data.firstRun = false;
    }

    /**
     * Why this setup cannot be chosen right now, or null. "Dominant" switches
     * every rule off, so it must not become a way out of what others hold.
     */
    setupRefusal(id: SetupId): string | null {
        if (this.ModuleManager.getModule<Authority>("authority")?.OwnerOnly) {
            return "Only your owner controls your BCS right now.";
        }
        const holder = this.ModuleManager.getModule<Authority>("authority")?.KeyHolder;
        if (holder?.only) {
            return `Only ${holder.name} controls your BCS right now: they have your keys.`;
        }
        if (this.strict?.State) {
            return "You cannot change this in strict mode.";
        }
        if (this.isLockedOut()) {
            return "You gave your control away. Only the people who hold it can change this.";
        }
        const lock = id === "Dominant" ? this.rulesModuleLocked() : null;
        return lock === null ? null : `You cannot become Dominant while ${lock}.`;
    }

    /** Fills in the permissions of a setup; returns whether it was allowed. */
    applySetup(id: SetupId, plan: SetupPlan): boolean {
        const authority = this.ModuleManager.getModule<Authority>("authority");
        if (!authority || this.setupRefusal(id) !== null) {
            return false;
        }
        for (const [permission, value] of Object.entries(planPermissions(plan, authority.PermissionDefs))) {
            authority.setSetting(`${permission}.role`, RoleNames[value.role]!);
            authority.setSetting(`${permission}.self`, value.self);
        }
        this.setSetting("setup", id);
        this.completeFirstRun();
        this.ModuleManager.getModule<Rules>("rules")?.applyPreset();
        BCSNotifyPlayer(`Your setup is now: ${id === "Custom" ? "your own" : id}.`);
        return true;
    }

    /** Latest released version per the website's version manifest; null until fetched. */
    private latestVersion: string | null = null;

    /** The version already announced this session; re-checks stay quiet about it. */
    private notifiedVersion: string | null = null;

    /** Pacing for periodic re-checks: one light timer compares elapsed time to the setting. */
    private updateCheckTimer: ReturnType<typeof setInterval> | null = null;
    private lastUpdateCheck = 0;

    getLatestVersion(): string | null {
        return this.latestVersion;
    }

    /** Fetches the manifest again once the configured re-check interval has elapsed. */
    private maybeRecheckUpdates(): void {
        const chosen = UPDATE_INTERVALS.find((interval) => interval.label === this.getSetting<string>("updateCheckInterval"));
        const ms = chosen !== undefined ? chosen.ms : 60 * 60_000;
        if (ms === null) {
            return;
        }
        if (Date.now() - this.lastUpdateCheck >= ms) {
            void this.fetchLatestVersion("interval");
        }
    }

    private async fetchLatestVersion(kind: "login" | "relog" | "interval"): Promise<void> {
        // Stamped even when the fetch fails - being offline must not turn the
        // pacing timer into a once-a-minute retry hammer
        this.lastUpdateCheck = Date.now();
        if (BCS_VERSION_ENDPOINT === "" || this.getSetting<boolean>("updateChecks") === false) {
            return;
        }
        try {
            // The endpoint's request count is the anonymous usage metric; only
            // the running version and the check kind travel with it. Dev
            // builds tag themselves so they can be filtered out of the counts.
            const params = `?v=${encodeURIComponent(BCS_VERSION)}&t=${BCS_DEV_ENV ? "dev" : kind}`;
            let response: Response | null = null;
            try {
                response = await fetch(`${BCS_VERSION_ENDPOINT}${params}`, { cache: "no-store" });
            } catch {
                response = null;
            }
            if (response === null || !response.ok) {
                // Metrics endpoint down - update checks fall back to the source
                response = await fetch(`${BCS_WEBSITE}/version.json`, { cache: "no-store" });
            }
            if (!response.ok) {
                return;
            }
            const data = await response.json() as { version?: unknown };
            if (typeof data.version === "string" && parseBCSVersion(data.version) !== null) {
                this.latestVersion = data.version;
                this.notifyIfOutdated();
            }
        } catch {
            // Offline or the manifest is not deployed yet - the menu just
            // omits the latest-version line
        }
    }

    /** Chat notices waiting for the player to be in a room (where local chat works). */
    private readonly pendingChatNotices: string[][] = [];

    /**
     * Shows boxed [BCS] chat lines now, or on the next room join when outside
     * a room (ChatRoomSendLocal no-ops there - the summon-rule lesson).
     */
    private queueChatNotice(lines: string[]): void {
        if (ServerPlayerIsInChatRoom()) {
            BCSNotifyLines(lines);
        } else {
            this.pendingChatNotices.push(lines);
        }
    }

    /** Notifies when a newer release than the running build is available. */
    private notifyIfOutdated(): void {
        const latestVersion = this.latestVersion;
        const latest = latestVersion !== null ? parseBCSVersion(latestVersion) : null;
        const current = parseBCSVersion(BCS_VERSION);
        if (latestVersion === null || latest === null || current === null) {
            return;
        }
        if (BCSVersionCompare(latest, current) > 0 && this.getSetting<boolean>("updateNotify")) {
            // Periodic re-checks announce each new version once per session
            if (latestVersion === this.notifiedVersion) {
                return;
            }
            this.notifiedVersion = latestVersion;
            this.queueChatNotice([
                `&#128276; Update available - v${EscapeHtml(latestVersion)} is out (you have v${BCS_VERSION}).`,
                "Reload the page to get the latest version.",
                "To silence these: /bcs updates off",
            ]);
            if (!ServerPlayerIsInChatRoom()) {
                InfoBeep(`${BCS_APP_NAME} v${this.latestVersion} is available - reload the club to update!`, 8000);
            }
        }
    }

    override Unload(): void {
        if (this.updateCheckTimer !== null) {
            clearInterval(this.updateCheckTimer);
            this.updateCheckTimer = null;
        }
        super.Unload();
    }

    /** DEV builds only: forces an immediate manifest fetch. */
    devForceUpdateCheck(): void {
        if (!BCS_DEV_ENV) {
            return;
        }
        void this.fetchLatestVersion("interval");
    }

    /** DEV builds only: fakes the latest-version manifest; null re-fetches the real one. */
    devSetLatestVersion(version: string | null): void {
        if (!BCS_DEV_ENV) {
            return;
        }
        this.latestVersion = version;
        if (version === null) {
            void this.fetchLatestVersion("interval");
        } else {
            this.notifyIfOutdated();
        }
    }

    override Load(): void {
        this.addSyncListener("Asked", (sender) => {
            BCSNotifyPlayer(`${sender.Name} gets to choose first. You hear their answer here.`);
        });
        this.addSyncListener("SaidYes", (sender) => {
            BCSNotifyPlayer(`${sender.Name} said yes.`);
        });
        this.checkForUpdate();
        void this.fetchLatestVersion("login");
        this.updateCheckTimer = setInterval(() => this.maybeRecheckUpdates(), 60_000);

        // BCS boots once per page load, so "login" means a fresh session.
        // Later successful logins in the same tab (BC's relog screen after a
        // disconnect) report as "relog" - the usage counts can then tell
        // fresh sessions and reconnects apart. Failed attempts carry an
        // error string instead of a payload object and are skipped.
        this.addHook("LoginResponse", 0, (args, next) => {
            const result = next(args);
            if (typeof args[0] === "object" && args[0] !== null) {
                void this.fetchLatestVersion("relog");
            }
            return result;
        });
        this.installRoomIcon();
        bindMemberCache(this.Data.knownMembers as Record<string, KnownMember>);

        // Flush queued chat notices once the player lands in a room; small
        // delay so BC finishes building the chat log first
        this.addHook("ChatRoomSync", 0, (args, next) => {
            const result = next(args);
            this.captureRoomMembers();
            this.Events.emit("roomMembersChanged", undefined);
            if (this.pendingChatNotices.length > 0) {
                const notices = this.pendingChatNotices.splice(0);
                setTimeout(() => notices.forEach((lines) => BCSNotifyLines(lines)), 500);
            }
            return result;
        });
        this.addHook("ChatRoomSyncMemberJoin", 0, (args, next) => {
            const result = next(args);
            this.captureRoomMembers();
            this.Events.emit("roomMembersChanged", undefined);
            return result;
        });
        this.addHook("ChatRoomSyncMemberLeave", 0, (args, next) => {
            const result = next(args);
            // Open remote views re-check their target on this bump and show
            // the departed message the moment the member is gone
            this.Events.emit("roomMembersChanged", undefined);
            return result;
        });
        // A new owner changes what an open window may do
        this.addHook("ChatRoomSyncCharacter", 0, (args, next) => {
            const member = args[0]?.Character?.MemberNumber;
            const owner = (): number | undefined =>
                ChatRoomCharacter.find((c) => c.MemberNumber === member)?.Ownership?.MemberNumber;
            const before = owner();
            const result = next(args);
            if (owner() !== before) {
                this.Events.emit("roomMembersChanged", undefined);
            }
            return result;
        });
        const mode = this.BCMode === "tandem"
            ? `tandem with BCX v${window.bcx?.version ?? "?"}`
            : "standalone";
        if (this.isFirstRun()) {
            InfoBeep(`Welcome to ${BCS_APP_NAME}! Open your character profile and click the BCS button to get set up.`, 10_000);
        } else {
            InfoBeep(`${BCS_SHORT_NAME} is ready.${this.BCMode === "tandem" ? ` BCX runs too: ${this.bcsLeads() ? "BCS" : "BCX"} handles what both do.` : ""}`);
        }
        log(`Ready! Running ${mode}.`);

        // BCX rule triggers are recorded by the Logging module in tandem mode
    }

    /** Remembers everyone currently in the room, so their names survive them going offline. */
    private captureRoomMembers(): void {
        for (const character of ChatRoomCharacter ?? []) {
            rememberCharacter(character);
        }
    }

    /** Per-member access preview for the room icon, refreshed at most once a second. */
    private readonly roomIconAccess = new Map<number, { access: boolean; until: number }>();

    /**
     * BCS logo above every BCS user's head, next to BC's own status icons.
     * BC calls the hooked function per character per frame (character view,
     * and the map view for the character under the cursor). X slot 430 sits
     * right of BC's last slot (admin, 390) and of WCE/BCX's icon cluster.
     */
    private installRoomIcon(): void {
        this.addHook("ChatRoomDrawCharacterStatusIcons", 1, (args, next) => {
            const result = next(args);
            try {
                this.drawRoomIcon(...args);
            } catch {
                // Drawing extras must never break BC's frame
            }
            try {
                this.drawOtherPetStats(...args);
            } catch {
                // Same rule for the pet rings
            }
            return result;
        });
    }

    /**
     * Stat rings under OTHER pets who broadcast their levels, drawn from
     * their synced mirror. Lives here (not in the Pet module) so watching
     * pets never requires opting into being one; the pet's own rings are
     * the Pet module's business.
     */
    private drawOtherPetStats(C: Character, CharX: number, CharY: number, Zoom: number): void {
        if (!PET_PART || this.getSetting<boolean>("petStatsOthers") !== true
            || C.IsPlayer() || typeof C.MemberNumber !== "number") {
            return;
        }
        const character = getChatroomCharacter(C.MemberNumber);
        if (!character?.BCSVersion) {
            return;
        }
        this.mpaPresent ??= this.SDK.modInstalled("MPA");
        drawPetRings(
            ringEntriesFromMirror(character.BCSData?.["pet"]),
            CharX, CharY, Zoom,
            { raise: this.mpaPresent },
        );
    }

    /** Cached once - checked per character per frame. */
    private mpaPresent: boolean | null = null;

    private drawRoomIcon(C: Character, CharX: number, CharY: number, Zoom: number): void {
        if (this.getSetting<boolean>("roomIcons") === false || typeof C.MemberNumber !== "number") {
            return;
        }
        const character = getChatroomCharacter(C.MemberNumber);
        if (!character?.BCSVersion) {
            return;
        }
        const hasAccess = this.roomIconHasAccess(character);
        // In-row gap between BC's relationship slot (ends at 190) and the
        // WCE-adjacent companion icon (~228): a 38px window, so the badge is
        // drawn a hair slimmer than BC's 40px icons. Slot 0 looked attached
        // to the neighboring character's cluster; the right end is WCE's.
        const x = CharX + 190 * Zoom;
        const y = CharY;
        const size = 36 * Zoom;
        MainCanvas.save();
        if (!hasAccess) {
            // Grayed out: this person's permissions give you no access
            MainCanvas.globalAlpha = 0.35;
        }
        // Soft white halo instead of a backplate: keeps the flat icon look
        // while staying visible on dark backgrounds
        MainCanvas.shadowColor = "rgba(255, 255, 255, 0.9)";
        MainCanvas.shadowBlur = 4 * Zoom;
        DrawImageResize(appLogo, x, y, size, size);
        DrawImageResize(appLogo, x, y, size, size);
        MainCanvas.restore();
        // Everyone with BCS sees who wears an eternal collar: a gold mark on the icon
        const eternal = character.isPlayer()
            ? this.wearsEternalCollar()
            : readCollar(character.BCSData?.["eternal"]?.["collar"]) !== null;
        if (eternal) {
            const radius = 12 * Zoom, midX = x + size - radius * 0.6, midY = y + size - radius * 0.6;
            MainCanvas.save();
            MainCanvas.beginPath();
            MainCanvas.arc(midX, midY, radius, 0, Math.PI * 2);
            MainCanvas.fillStyle = "#f0c25a";
            MainCanvas.fill();
            // A lying eight, for eternity
            MainCanvas.beginPath();
            for (const side of [-1, 1]) {
                const ring = midX + side * radius * 0.36;
                MainCanvas.moveTo(ring + radius * 0.32, midY);
                MainCanvas.arc(ring, midY, radius * 0.32, 0, Math.PI * 2);
            }
            MainCanvas.lineWidth = Math.max(1.5, 2.5 * Zoom);
            MainCanvas.strokeStyle = "#3a2405";
            MainCanvas.stroke();
            MainCanvas.restore();
        }
        if (MouseIn(x, y, size, size)) {
            const label = `BCS ${character.BCSVersion}${eternal ? ", eternal collar" : ""}${hasAccess ? "" : " - no access"}`;
            const prevAlign = MainCanvas.textAlign;
            MainCanvas.textAlign = "center";
            DrawRect(x + size / 2 - 150, y + size + 6, 300, 44, "rgba(0, 0, 0, 0.75)");
            DrawTextFit(label, x + size / 2, y + size + 28, 290, "White");
            MainCanvas.textAlign = prevAlign;
        }
    }

    /** Same best-effort preview the remote menu uses (gui.view), cached per second. */
    private roomIconHasAccess(character: BCSCharacter): boolean {
        if (character.isPlayer()) {
            return true;
        }
        const member = character.MemberNumber;
        const cached = this.roomIconAccess.get(member);
        const now = Date.now();
        if (cached && cached.until > now) {
            return cached.access;
        }
        const authority = this.ModuleManager.getModule<Authority>("authority");
        const access = authority?.remoteHasPermission(character, "gui.view") ?? false;
        this.roomIconAccess.set(member, { access, until: now + 1000 });
        // Bounded: entries for members long gone would otherwise pile up
        // across rooms for the whole session
        if (this.roomIconAccess.size > 120) {
            for (const [m, entry] of this.roomIconAccess) {
                if (entry.until <= now) {
                    this.roomIconAccess.delete(m);
                }
            }
        }
        return access;
    }

    /** Notifies once after an update and stamps the save with the new version. */
    private checkForUpdate(): void {
        const save = this.Storage.Data;
        const savedVersion = parseBCSVersion(save.version);
        const current = parseBCSVersion(BCS_VERSION);
        if (savedVersion === null || current === null) {
            warn(`Could not compare versions (save: ${save.version}, current: ${BCS_VERSION})`);
            // Still re-stamp an unparsable saved version, or this warning
            // repeats every login forever
            if (current !== null && save.version !== BCS_VERSION) {
                save.version = BCS_VERSION;
            }
            return;
        }
        if (BCSVersionCompare(current, savedVersion) > 0 && this.getSetting<boolean>("updateNotify")) {
            this.queueChatNotice([
                `&#128276; ${BCS_APP_NAME} updated to v${BCS_VERSION}.`,
            ]);
            if (!ServerPlayerIsInChatRoom()) {
                InfoBeep(`${BCS_APP_NAME} updated to v${BCS_VERSION}!`, 8000);
            }
        }
        if (save.version !== BCS_VERSION) {
            save.version = BCS_VERSION;
        }
    }
}
