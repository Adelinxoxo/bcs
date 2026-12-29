import { ModuleInstance } from "@/system/module/ModuleInstance";
import { ModuleConfig, PermissionDefinition } from "@/system/module/ModuleTypes";
import { BCS_AUTHOR, BCS_VERSION } from "@/system/Constants";
import { Role, RoleNames, roleFromName } from "@/system/Roles";
import { AnySetting } from "@/system/gui/Settings";
import { warn } from "@/system/Console";
import { BCSNotifyPlayer, nameOf, SafeReasonSuffix, SendBCSMessage } from "@/utils/Messaging";
import { modalAsk } from "@/gui/Modal";
import type Bets from "@/modules/Bets";
import type Core from "@/modules/Core";
import type Curses from "@/modules/Curses";
import type Eternal from "@/modules/Eternal";
import type Logging from "@/modules/Logging";
import type Roles from "@/modules/Roles";
import type Rules from "@/modules/Rules";
import type Strict from "@/modules/Strict";
import type { ModuleInstance as AnyModule } from "@/system/module/ModuleInstance";
import type { BCSCharacter } from "@/utils/BCSCharacter";

/**
 * Whether a grant set covers a permission, honoring scoped entries
 * (`perm:scope`). Full grants cover every scope; without a queried scope,
 * any scoped grant still counts as access to the permission in general.
 */
function matchGrants(grants: Set<string>, permissionId: string, scope?: string): boolean {
    if (grants.has(permissionId)) {
        return true;
    }
    if (scope !== undefined) {
        return grants.has(`${permissionId}:${scope}`);
    }
    const prefix = `${permissionId}:`;
    for (const grant of grants) {
        if (grant.startsWith(prefix)) {
            return true;
        }
    }
    return false;
}

/** Someone the player handed the keys of their BCS. */
export interface KeyHolder {
    member: number;
    name: string;
    /** Nobody else but the owner may change anything while they have them. */
    only: boolean;
}

/** Keys are lent: whoever has them does not decide who is in control once they are back. */
const NOT_WITH_KEYS = ["authority.edit", "roles.assign", "roles.revoke", "core.modules"];

function readKeys(raw: unknown): KeyHolder | null {
    const keys = raw as Partial<KeyHolder> | null | undefined;
    return typeof keys?.member === "number"
        ? { member: keys.member, name: String(keys.name ?? `#${keys.member}`), only: keys.only === true }
        : null;
}

/** How often a new owner is looked for, and how long the question about them stays open. */
const TICK_MS = 5000;
/** Looks before an owner counts as gone, so that a hiccup of the connection does not free anybody. */
const GONE_AFTER = 3;
const ASK_LASTS = 5 * 60_000;

/** Whoever may change one of these in somebody's BCS may look into it as well, or they could not get there. */
const LOOK = "gui.view";
const NEEDS_A_LOOK = ["rules.edit", "curses.edit", "authority.edit", "roles.assign", "roles.revoke", "core.modules"];

/** Looking stays as it was while one person keeps someone to themselves; everything else is theirs. */
const isLooking = (permissionId: string): boolean => permissionId.endsWith(".view");

/**
 * Central permission checks. Modules register PermissionDefinitions
 * (collected by the ModuleManager); each becomes a configurable pair of
 * "lowest role allowed" and "can I do this to myself".
 */
export default class Authority extends ModuleInstance {

    private readonly registry = new Map<string, PermissionDefinition>();

    protected readonly SystemConfig: ModuleConfig = {
        Name: "Authority",
        Version: BCS_VERSION,
        Author: BCS_AUTHOR,
        Description: "Who is allowed to do what",
        Active: true,
        HoverText: "Each entry controls one BCS permission: the lowest role allowed to use it on you, "
            + "and whether you may use it on yourself. Roles are ordered BC Owner > Co-Owner > Lover > "
            + "Mistress > Whitelist > Friend > Public. Your BC Owner may always do everything, unless you use the "
            + "Dominant setup and have not given them control; ghosted and blacklisted members are always denied.",
        PublicData: true,
        Reference: "authority",
        MenuString: "Permissions",
    };

    override get Permissions(): PermissionDefinition[] {
        return [{
            id: "authority.edit",
            label: "Change my permissions",
            defaultRole: Role.Owner,
            defaultSelf: true,
        }];
    }

    override get SupportsRemote(): boolean {
        return true;
    }

    override get EditPermission(): string | null {
        return "authority.edit";
    }

    /** Every registered permission, for grant checklists and diagnostics. */
    get PermissionDefs(): PermissionDefinition[] {
        return [...this.registry.values()];
    }

    override Load(): void {
        // "Owner" was renamed to "Co-Owner" after 0.4.0 - rewrite stored values
        for (const [key, value] of Object.entries(this.Data)) {
            if (key.endsWith(".role") && value === "Owner") {
                this.Data[key] = "Co-Owner";
            }
        }

        this.addSyncListener("OnlyMe", (sender, content) => {
            if (typeof sender.MemberNumber === "number" && typeof content.value === "boolean") {
                this.onOnlyMe(sender, sender.MemberNumber, content.value);
            }
        });
        this.addSyncListener("KeysAsk", (sender) => {
            if (typeof sender.MemberNumber === "number") {
                void this.onKeysAsk(sender, sender.MemberNumber);
            }
        });
        this.addSyncListener("KeysBack", (sender) => {
            if (typeof sender.MemberNumber === "number") {
                this.onKeysBack(sender, sender.MemberNumber);
            }
        });
        this.addSyncListener("KeysAnswer", (sender, content) => {
            BCSNotifyPlayer(content.ok === true
                ? `${nameOf(sender)} gave you the keys of their BCS. Open it from their profile.`
                : `${nameOf(sender)} did not give you their keys${SafeReasonSuffix(content.reason)}`);
        });

        this.addSyncListener("ControlAsk", (sender) => {
            if (typeof sender.MemberNumber === "number") {
                void this.onControlAsk(sender, sender.MemberNumber);
            }
        });
        this.addSyncListener("ControlBack", (sender) => {
            if (typeof sender.MemberNumber === "number") {
                this.onControlBack(sender, sender.MemberNumber);
            }
        });
        this.addSyncListener("ControlAnswer", (sender, content) => {
            const name = nameOf(sender);
            const no = SafeReasonSuffix(content.reason);
            BCSNotifyPlayer(content.ok === true ? `${name} gave you control of their BCS. You can change everything in it now.`
                : content.back === true ? `You still control ${name}'s BCS${no}` : `${name} did not give you control of their BCS${no}`);
        });
        this.timer = setInterval(() => this.tick(), TICK_MS);

        // An owner in control is never shut out: they cannot be blacklisted or ghosted
        // while the ownership lasts (ending it in the club lifts this)
        this.addHook("ChatRoomListUpdate", 10, (args, next) => {
            const [list, adding, memberNumber] = args;
            if (adding && (list === Player.BlackList || list === Player.GhostList)
                && typeof memberNumber === "number") {
                if (this.isOwner(memberNumber)) {
                    BCSNotifyPlayer("You cannot blacklist or ghost your owner.");
                    return;
                }
                // Blocking someone always works, and then they hold nothing of yours
                if (this.KeyHolder?.member === memberNumber) {
                    this.Data.keys = null;
                }
            }
            return next(args);
        });
    }

    private timer: ReturnType<typeof setInterval> | null = null;

    override Unload(): void {
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
        super.Unload();
    }

    // --- The owner ---

    private get gameOwner(): number | null {
        const owner = Player.Ownership?.MemberNumber;
        return typeof owner === "number" && owner !== Player.MemberNumber ? owner : null;
    }

    /**
     * Whether the player's owner in the game controls their BCS. They always do,
     * except in the Dominant setup: there nobody does, until the player gives it to
     * them. After that only the owner can give it back, so it is no way out.
     */
    get OwnerControls(): boolean {
        const owner = this.gameOwner;
        if (owner === null) {
            return false;
        }
        const given = this.Data.ownerControl;
        return this.ModuleManager.getModule<Core>("core")?.getPreset() !== "Dominant"
            // Before 0.2.0 the owner always had it: tick() finds out whether that has to stay
            || given === undefined || given === owner
            || this.ModuleManager.getModule<Eternal>("eternal")?.Collar?.owner === owner;
    }

    /**
     * Whether the member is the player's BC Owner (trial or full collar), read from the
     * game, and controls their BCS. Everything the owner may do depends on this.
     */
    isOwner(memberNumber: number): boolean {
        return this.gameOwner === memberNumber && this.OwnerControls;
    }

    /** Another setup was chosen. In the Dominant one, an owner who had control keeps it; everywhere else they have it anyway. */
    setupChosen(dominant: boolean, had: boolean): void {
        this.Data.ownerControl = dominant && had ? this.gameOwner : null;
        // They just read what it means for their owner, so no question about it right after
        this.Data.ownerAsked = this.gameOwner;
    }

    /** Whether there is an owner who does not control the player's BCS. */
    get OwnerLeftOut(): boolean {
        return this.gameOwner !== null && !this.OwnerControls;
    }

    /** What it means to give the owner control, for the question before it. */
    static readonly CONTROL_MEANS = "They can then change your rules, your curses and everything else in your BCS without asking you. "
        + "Everyone else stays out, because you use the Dominant setup. Only they can give you the control back.";

    /** A Dominant player puts their owner in charge. */
    giveControl(): void {
        const owner = this.gameOwner;
        if (owner === null || this.ModuleManager.getModule<Core>("core")?.getPreset() !== "Dominant") {
            return;
        }
        const had = this.OwnerControls;
        this.Data.ownerControl = this.Data.ownerAsked = owner;
        this.question?.abort();
        if (had) {
            return;
        }
        const name = Player.Ownership?.Name ?? "Your owner";
        this.refreshWindow();
        BCSNotifyPlayer(`${name} controls your BCS now.`);
        this.ModuleManager.getModule<Logging>("logging")?.log("authority", `You gave your owner ${name} (#${owner}) control of your BCS`);
        SendBCSMessage({ message: "ControlAnswer", ok: true }, owner);
    }

    private async onControlAsk(sender: Character, senderNumber: number): Promise<void> {
        const core = this.ModuleManager.getModule<Core>("core");
        if (!core || core.isFirstRun() || senderNumber !== this.gameOwner || this.OwnerControls) {
            return;
        }
        const refusal = await core.askFirst(sender, senderNumber,
            `${nameOf(sender)} (#${senderNumber}) owns you in the game and asks for control of your BCS.\n\n${Authority.CONTROL_MEANS}\n\nDo you give it to them?`);
        if (refusal === null && senderNumber === this.gameOwner) {
            this.giveControl();
        } else {
            SendBCSMessage({ message: "ControlAnswer", ok: false, reason: refusal ?? "you do not own them any more" }, senderNumber);
        }
    }

    /** The owner lets go of a Dominant player: from then on nobody controls them. */
    private onControlBack(sender: Character, senderNumber: number): void {
        const core = this.ModuleManager.getModule<Core>("core");
        if (!core || !this.isOwner(senderNumber) || core.getPreset() !== "Dominant") {
            return;
        }
        const refusal = this.ModuleManager.getModule<Eternal>("eternal")?.Collar ? "they wear your eternal collar"
            : (this.ModuleManager.getModule<Bets>("bets")?.Debts.length ?? 0) > 0 ? "they still have to pay for a lost bet" : null;
        if (refusal !== null) {
            SendBCSMessage({ message: "ControlAnswer", ok: false, back: true, reason: refusal }, senderNumber);
            return;
        }
        // Nothing that only the owner can end may stay behind
        this.Data.ownerControl = this.Data.ownerOnly = this.Data.keys = null;
        const rules = this.ModuleManager.getModule<Rules>("rules");
        const strict = this.ModuleManager.getModule<Strict>("strict");
        if (strict) {
            strict.Data.strict = null;
        }
        if (rules) {
            rules.Data.ownerLocks = [];
        }
        this.tell(sender, `${nameOf(sender)} gave you control of your BCS back. You use the Dominant setup, so nobody controls you now.`);
        this.freeFromOthers();
    }

    /** Whether somebody may still do this to the player, or it was the player themselves. */
    hasSay(member: number | undefined, permissionId: string, scope: string): boolean {
        return member === undefined || member === Player.MemberNumber || this.hasPermission(member, permissionId, scope);
    }

    /**
     * From now on nobody controls the player: they chose the Dominant setup, or their owner let go of them.
     * What others put on them goes off. Their own stays, and so does what comes from people they allow by hand.
     */
    freeFromOthers(): void {
        const parts = ([["rule", this.ModuleManager.getModule<Rules>("rules")], ["curse", this.ModuleManager.getModule<Curses>("curses")]] as const)
            .map(([what, module]) => [what, module?.dropOthers() ?? 0] as const).filter(([, count]) => count > 0)
            .map(([what, count]) => `${count} ${what}${count === 1 ? "" : "s"}`);
        if (parts.length > 0) {
            const text = `Nobody controls you now, so what others put on you was switched off: ${parts.join(" and ")}.`;
            this.refreshWindow();
            BCSNotifyPlayer(text);
            this.ModuleManager.getModule<Logging>("logging")?.log("authority", text);
        }
    }

    /** Shows the question about a new owner; replaceable, so the tests can answer. */
    askAboutOwner: (text: string, withdrawn: AbortSignal) => Promise<boolean> =
        (text, withdrawn) => modalAsk(text, ASK_LASTS, withdrawn, false, ["Give them control", "No"]);
    private question: AbortController | null = null;
    /** Looks in a row in which the owner with control was not the owner any more. */
    private missed = 0;

    tick(): void {
        const core = this.ModuleManager.getModule<Core>("core");
        const owner = this.gameOwner;
        if (this.question && (owner === null || this.OwnerControls)) {
            this.question.abort();
        }
        if (!core || core.isFirstRun() || core.getPreset() !== "Dominant") {
            this.missed = 0;
            return;
        }
        // Whoever had control does not own them any more
        const gone = typeof this.Data.ownerControl === "number" && this.Data.ownerControl !== owner && !this.OwnerControls;
        this.missed = gone ? this.missed + 1 : 0;
        if (this.missed >= GONE_AFTER) {
            this.missed = 0;
            this.Data.ownerControl = this.Data.ownerAsked = null;
            this.freeFromOthers();
        }
        if (owner === null) {
            return;
        }
        if (this.Data.ownerControl === undefined) {
            this.Data.ownerControl = this.heldBy(owner) ? owner : null;
            this.refreshWindow();
            if (!this.OwnerControls) {
                this.freeFromOthers();
            }
        }
        if (!this.OwnerControls && this.Data.ownerAsked !== owner && !this.question) {
            void this.askAbout(owner);
        }
    }

    /** Somebody Dominant got an owner. Asked once for each of them. */
    private async askAbout(owner: number): Promise<void> {
        this.question = new AbortController();
        const { signal } = this.question;
        const name = Player.Ownership?.Name ?? "Somebody";
        try {
            const yes = await this.askAboutOwner(`${name} (#${owner}) owns you in the game. You use the Dominant setup, so nobody controls your BCS, not even they.\n\n`
                + `Do you want to give them control?\n\n${Authority.CONTROL_MEANS}\n\nIf you say no, you can still do it later, at the top of your BCS.`, signal);
            if (signal.aborted || owner !== this.gameOwner) {
                return;
            }
            this.Data.ownerAsked = owner;
            if (yes) {
                this.giveControl();
            }
        } finally {
            this.question = null;
        }
    }

    /** Whether anything on the player comes from their owner: in 0.1.7 and before, a Dominant player's owner had control. */
    private heldBy(owner: number): boolean {
        const by = (value: unknown): boolean => (value as { addedBy?: { member?: unknown } } | undefined)?.addedBy?.member === owner;
        const active = (module: AnyModule | undefined, key: string): boolean =>
            Object.values((module?.Data[key] ?? {}) as Record<string, { active?: boolean }>).some((state) => state.active === true && by(state));
        const rules = this.ModuleManager.getModule<Rules>("rules");
        return this.Data.ownerOnly === owner || (rules?.OwnerLocks.length ?? 0) > 0
            || this.ModuleManager.getModule<Strict>("strict")?.State?.by === owner
            || this.ModuleManager.getModule<Eternal>("eternal")?.Collar?.owner === owner
            || active(rules, "rules") || active(this.ModuleManager.getModule("curses"), "slots");
    }

    /**
     * The owner keeps the player to themselves: nobody else, the player and
     * whoever has their keys included, can change anything, and every permission waits untouched
     * until they switch it off. Bound to this one owner, so it ends with the
     * ownership.
     */
    get OwnerOnly(): boolean {
        const owner = Player.Ownership?.MemberNumber;
        return typeof owner === "number" && this.Data.ownerOnly === owner && this.isOwner(owner);
    }

    /** Who was handed the keys, or null. The owner stands above them in everything. */
    get KeyHolder(): KeyHolder | null {
        return readKeys(this.Data.keys);
    }

    /** The only person who may change anything right now, or null when the permissions count. */
    get SoleControl(): number | null {
        const keys = this.KeyHolder;
        return this.OwnerOnly ? Player.Ownership!.MemberNumber! : keys?.only ? keys.member : null;
    }

    /** An open window follows right away. */
    private refreshWindow(): void {
        this.Events.emit("characterSyncReceived", { memberNumber: Player.MemberNumber! });
    }

    private tell(sender: Character, notice: string): void {
        this.refreshWindow();
        BCSNotifyPlayer(notice);
        this.ModuleManager.getModule<Logging>("logging")?.log("authority", `${notice} (${nameOf(sender)}, #${sender.MemberNumber})`);
    }

    /** The switch that shuts everyone else out: the owner's, or that of whoever has the keys. */
    private onOnlyMe(sender: Character, senderNumber: number, on: boolean): void {
        const keys = this.KeyHolder;
        if (this.isOwner(senderNumber)) {
            if (on === this.OwnerOnly) {
                return;
            }
            this.Data.ownerOnly = on ? senderNumber : null;
        } else if (keys?.member === senderNumber && keys.only !== on) {
            this.Data.keys = { ...keys, only: on };
        } else {
            return;
        }
        const name = nameOf(sender);
        this.tell(sender, !on
            ? `${name} loosens their grip: your BCS is as open as before again.`
            : this.isOwner(senderNumber)
                ? `You are completely at ${name}'s mercy now. They own you and your BCS: nobody else can change anything, not even you.`
                : `You are at ${name}'s mercy now. They have your keys, and nobody else can change anything, not even you.${this.OwnerControls ? " Only your owner stands above them." : ""}`);
    }

    /** Why the keys cannot be handed over right now, or null. */
    keysRefusal(): string | null {
        if (this.OwnerOnly) {
            return "only their owner controls their BCS right now";
        }
        return this.KeyHolder ? "someone else has their keys" : null;
    }

    /** The player hands someone their keys. Only ever after the player said yes. */
    giveKeys(member: number, name: string): boolean {
        if (this.keysRefusal() !== null || member === Player.MemberNumber || member === this.gameOwner) {
            return false;
        }
        this.Data.keys = { member, name, only: false };
        this.refreshWindow();
        BCSNotifyPlayer(`${name} has the keys of your BCS now.`);
        this.ModuleManager.getModule<Logging>("logging")?.log("authority", `You gave ${name} (#${member}) your keys`);
        SendBCSMessage({ message: "KeysAnswer", ok: true }, member);
        return true;
    }

    /** What handing over the keys means, for the question before it. */
    keysQuestion(): string {
        return "With your keys they can change your rules and curses, and lock everyone else out, also you. "
            + (this.OwnerControls
                ? "They keep them until they or your owner end it."
                : "They keep them until they give them back.");
    }

    /** This question cannot be switched off: keys are always handed over by the player. */
    private async onKeysAsk(sender: Character, senderNumber: number): Promise<void> {
        const core = this.ModuleManager.getModule<Core>("core");
        if (!core || this.isOwner(senderNumber) || !this.hasPermission(senderNumber, "gui.view")) {
            return;
        }
        // Somebody Dominant is not bothered with it: they can hand their keys over themselves
        const refusal = this.keysRefusal() ?? (this.Preset === "Dominant" ? "their setup is Dominant, so they decide themselves who gets their keys" : null) ?? await core.askFirst(sender, senderNumber,
            `${nameOf(sender)} (#${senderNumber}) asks for the keys of your BCS.\n\n${this.keysQuestion()}\n\nDo you give them?`);
        if (refusal !== null || !this.giveKeys(senderNumber, nameOf(sender))) {
            SendBCSMessage({ message: "KeysAnswer", ok: false, reason: refusal ?? this.keysRefusal() }, senderNumber);
        }
    }

    /** Whoever has the keys gives them back, or the owner takes them away. */
    private onKeysBack(sender: Character, senderNumber: number): void {
        const keys = this.KeyHolder;
        if (!keys || (keys.member !== senderNumber && !this.isOwner(senderNumber))) {
            return;
        }
        this.Data.keys = null;
        this.tell(sender, keys.member === senderNumber
            ? `${nameOf(sender)} gave you your keys back.`
            : `${nameOf(sender)} took your keys from ${keys.name}.`);
    }

    /** Whether someone else's owner keeps them to themselves. */
    remoteOwnerOnly(character: BCSCharacter): boolean {
        const owner = character.Character.Ownership?.MemberNumber;
        return typeof owner === "number" && character.BCSData?.["authority"]?.["ownerOnly"] === owner;
    }

    remoteKeyHolder(character: BCSCharacter): KeyHolder | null {
        return readKeys(character.BCSData?.["authority"]?.["keys"]);
    }

    /** Flips the switch on someone the PLAYER owns or has the keys of. Shown right away; their client decides. */
    setRemoteOnlyMe(character: BCSCharacter, on: boolean): void {
        SendBCSMessage({ message: "OnlyMe", value: on }, character.MemberNumber);
        character.BCSData ??= {};
        const data = (character.BCSData["authority"] ??= {});
        if (this.isOwnerOf(character)) {
            data["ownerOnly"] = on ? Player.MemberNumber : null;
        } else {
            data["keys"] = { ...this.remoteKeyHolder(character), only: on };
        }
    }

    askForKeys(character: BCSCharacter): void {
        SendBCSMessage({ message: "KeysAsk" }, character.MemberNumber);
    }

    returnKeys(character: BCSCharacter): void {
        SendBCSMessage({ message: "KeysBack" }, character.MemberNumber);
        character.BCSData ??= {};
        (character.BCSData["authority"] ??= {})["keys"] = null;
    }

    /** Whether the PLAYER is the BC Owner of another character and controls their BCS. */
    isOwnerOf(character: BCSCharacter): boolean {
        return character.Character.Ownership?.MemberNumber === Player.MemberNumber
            // How they tell that nobody controls them; before 0.2.0 only those without an owner did
            && character.BCSData?.["bets"]?.["dominant"] !== true;
    }

    /** Whether the PLAYER owns them in the game, but was not given control of their BCS. */
    leftOutBy(character: BCSCharacter): boolean {
        return character.Character.Ownership?.MemberNumber === Player.MemberNumber && !this.isOwnerOf(character);
    }

    /** Whether they are Dominant and gave the PLAYER, their owner, control. */
    gaveControl(character: BCSCharacter): boolean {
        return this.isOwnerOf(character) && character.BCSData?.["authority"]?.["ownerControl"] === Player.MemberNumber;
    }

    askForControl(character: BCSCharacter): void {
        SendBCSMessage({ message: "ControlAsk" }, character.MemberNumber);
    }

    returnControl(character: BCSCharacter): void {
        SendBCSMessage({ message: "ControlBack" }, character.MemberNumber);
    }

    /** @internal Called by the ModuleManager with every module's permission definitions. */
    registerPermissions(definitions: PermissionDefinition[]): void {
        for (const def of definitions) {
            if (this.registry.has(def.id)) {
                warn(`Permission ${def.id} registered twice, keeping the first definition`);
                continue;
            }
            this.registry.set(def.id, def);
        }
    }

    /** Settings are generated from the registered permissions. */
    override get Settings(): AnySetting[] {
        const settings: AnySetting[] = [];
        for (const def of this.registry.values()) {
            settings.push({
                type: "option",
                name: `${def.id}.role`,
                label: def.label,
                options: [...RoleNames],
                default: RoleNames[def.defaultRole]!,
                hoverText: "Lowest role that may do this to you",
            });
            settings.push({
                type: "checkbox",
                name: `${def.id}.self`,
                label: `${def.label}, by myself`,
                default: def.defaultSelf,
            });
        }
        return settings;
    }

    /**
     * Whether the given member may use the given permission on the player.
     * Unknown permissions are always denied. The BC Owner always passes while in control,
     * before any setting or list is looked at; other ghosted/blacklisted members never do.
     * @param scope - The specific object being touched (rule id, curse slot);
     *   scoped custom-role grants (`perm:scope`) only pass for their scope.
     *   Without a scope, any grant for the permission counts as access.
     */
    hasPermission(memberNumber: number, permissionId: string, scope?: string): boolean {
        const def = this.registry.get(permissionId);
        if (!def) {
            warn(`Checked unknown permission: ${permissionId}`);
            return false;
        }
        const sole = this.SoleControl;
        if (sole !== null && memberNumber !== sole && !this.isOwner(memberNumber) && !isLooking(permissionId)) {
            return false;
        }
        if (memberNumber === Player.MemberNumber) {
            return this.getSetting<boolean>(`${permissionId}.self`)
                && (isLooking(permissionId) || !this.ModuleManager.getModule<Strict>("strict")?.State);
        }
        if (this.isOwner(memberNumber)) {
            return true;
        }
        if (Player.BlackList.includes(memberNumber) || Player.GhostList.includes(memberNumber)) {
            return false;
        }
        if (this.KeyHolder?.member === memberNumber && !NOT_WITH_KEYS.includes(permissionId)) {
            return true;
        }
        return this.granted(memberNumber, permissionId, scope)
            || (permissionId === LOOK && NEEDS_A_LOOK.some((id) => this.granted(memberNumber, id)));
    }

    /** Whether the roles of somebody else are enough for this, whoever has the say right now. */
    private granted(memberNumber: number, permissionId: string, scope?: string): boolean {
        const def = this.registry.get(permissionId);
        const roles = this.ModuleManager.getModule<Roles>("roles");
        if (!def || !roles) {
            return false;
        }
        const storedRole = roleFromName(this.getSetting<string>(`${permissionId}.role`));
        const minRole = storedRole ?? def.defaultRole;
        // "Nobody but the owner" is nobody at all while the owner has no control. They may still look
        if (roles.highestRole(memberNumber) <= minRole && (minRole !== Role.BCOwner || isLooking(permissionId))) {
            return true;
        }
        // Custom roles grant additively on top of the hierarchy
        return matchGrants(roles.customGrantsOf(memberNumber), permissionId, scope);
    }

    /**
     * Best-effort preview of whether the PLAYER holds a permission on another
     * character, evaluated from that character's synced public data. The
     * target's own client remains the real authority - this only decides what
     * UI to offer. Whitelist/Friend standing is not visible remotely, so the
     * preview can under-estimate (never over-estimates roles it can see).
     */
    remoteHasPermission(character: BCSCharacter, permissionId: string, scope?: string): boolean {
        if (character.isPlayer()) {
            return this.hasPermission(Player.MemberNumber ?? -1, permissionId, scope);
        }
        if (!this.registry.has(permissionId)) {
            return false;
        }
        if (!this.isOwnerOf(character)) {
            const keys = this.remoteKeyHolder(character);
            const mine = keys?.member === Player.MemberNumber;
            if ((this.remoteOwnerOnly(character) || (keys?.only && !mine)) && !isLooking(permissionId)) {
                return false;
            }
            if (mine && !NOT_WITH_KEYS.includes(permissionId)) {
                return true;
            }
        }
        return this.remoteGranted(character, permissionId, scope)
            || (permissionId === LOOK && NEEDS_A_LOOK.some((id) => this.remoteGranted(character, id)));
    }

    /** The same as `granted`, for the player's own roles with somebody else. */
    private remoteGranted(character: BCSCharacter, permissionId: string, scope?: string): boolean {
        const def = this.registry.get(permissionId);
        if (!def) {
            return false;
        }
        const authorityData = character.BCSData?.["authority"];
        const storedName = authorityData?.[`${permissionId}.role`];
        const stored = typeof storedName === "string" ? roleFromName(storedName) : null;
        const minRole = stored ?? def.defaultRole;
        if (this.viewerRoleToward(character) <= minRole
            && (minRole !== Role.BCOwner || isLooking(permissionId) || this.isOwnerOf(character))) {
            return true;
        }
        // Custom-role grants from the target's synced data
        const me = Player.MemberNumber ?? -1;
        const customRoles = character.BCSData?.["roles"]?.["customRoles"];
        if (typeof customRoles === "object" && customRoles !== null) {
            const grants = new Set<string>();
            for (const role of Object.values(customRoles as Record<string, { members?: number[]; grants?: string[] }>)) {
                if (Array.isArray(role.members) && role.members.includes(me) && Array.isArray(role.grants)) {
                    role.grants.forEach((g) => grants.add(g));
                }
            }
            return matchGrants(grants, permissionId, scope);
        }
        return false;
    }

    /** The player's highest role toward another character, from their synced data and visible BC relationships. */
    private viewerRoleToward(character: BCSCharacter): Role {
        const me = Player.MemberNumber ?? -1;
        const rolesData = character.BCSData?.["roles"];
        const inList = (key: string): boolean => {
            const list = rolesData?.[key];
            return Array.isArray(list) && list.includes(me);
        };
        if (character.Character.Ownership?.MemberNumber === me) {
            return Role.BCOwner;
        }
        if (inList("owners")) {
            return Role.Owner;
        }
        if ((character.Character.Lovership ?? []).some((l) => l.MemberNumber === me)) {
            return Role.Lover;
        }
        if (inList("mistresses")) {
            return Role.Mistress;
        }
        return Role.Public;
    }
}
