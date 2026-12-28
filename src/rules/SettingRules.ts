import { RuleContext, RuleDefinition } from "@/system/rules/RuleTypes";
import { followSenses } from "@/rules/senses";

/**
 * Forced BC settings: each rule pins one base-game preference to a configured
 * value. Enforcement is a revert loop (like Control-nickname): the setting
 * snaps back within seconds of being changed, whatever UI changed it. With
 * "restore" on, the pre-rule value is snapshotted (persisted, so it survives
 * relog) and put back when the rule stops applying - conditions ending,
 * un-enforcing, or deactivation.
 */

const SETTING_CHECK_MS = 2500;

/** Holds the setting at whatever the player had when the rule took hold. */
export const KEEP_SETTING = "Keep as it is";

/** Pushes every settings group these rules touch to the server (mirrors BC's preference save). */
function preferenceSync(): void {
    ServerAccountUpdate.QueueData({
        ArousalSettings: Player.ArousalSettings,
        GameplaySettings: Player.GameplaySettings,
        ImmersionSettings: Player.ImmersionSettings,
        OnlineSettings: Player.OnlineSettings,
        OnlineSharedSettings: Player.OnlineSharedSettings,
        GraphicsSettings: Player.GraphicsSettings,
        // The server only tells the room when it gets the old name, so the game sends both
        ItemPermission: Player.AllowedInteractions,
        AllowedInteractions: Player.AllowedInteractions,
        RestrictionSettings: Player.RestrictionSettings,
    });
}

/** Label<->value choices per setting rule id, for the BCX migration translator. */
export const SETTING_RULE_CHOICES: Record<string, readonly { label: string; value: unknown }[]> = {};

interface ForcedSettingSpec<T> {
    id: string;
    /** The BC setting's name as the player knows it (rule shows as "Force '<name>'") */
    setting: string;
    description: string;
    bcxEquivalent?: string;
    /** Picker labels mapped to the BC value they force */
    choices: readonly { label: string; value: T }[];
    defaultChoice: string;
    /** Offers "Keep as it is": for settings that are the player's own limit rather than an effect */
    canKeep?: boolean;
    /** Current value; undefined = settings group unavailable (rule waits) */
    get(): T | undefined;
    set(value: T): void;
    /** What the rule needs besides the setting */
    load?(ctx: RuleContext): void;
}

function forcedSettingRule<T>(spec: ForcedSettingSpec<T>): RuleDefinition {
    SETTING_RULE_CHOICES[spec.id] = spec.choices;
    return {
        id: spec.id,
        name: `Force '${spec.setting}'`,
        description: `${spec.description} The setting stays at the value picked here and cannot be changed while the rule is on.`,
        category: "Settings",
        bcxEquivalent: spec.bcxEquivalent,
        // No announce texts: a revert loop in chat would be spam - corrections
        // are logged (when logging is on) and otherwise silent
        settings: [
            {
                type: "option",
                name: "value",
                label: "Set to",
                options: [...(spec.canKeep ? [KEEP_SETTING] : []), ...spec.choices.map((c) => c.label)],
                default: spec.defaultChoice,
            },
            {
                type: "checkbox",
                name: "restore",
                label: "Restore their own setting when the rule ends",
                default: true,
            },
        ],
        load(ctx) {
            // Whether the pin currently holds (in-memory; the snapshot itself
            // is persisted internal state so relog cannot lose the original)
            let applied = false;
            /** The value the rule has already put in place */
            let held: T | undefined;
            const restore = (): void => {
                applied = false;
                held = undefined;
                // The persisted snapshot is the authority on whether there is
                // anything to undo - after a relog `applied` starts false
                // while the BC setting is still pinned, so gating on it left
                // the pin stuck (and the stale snapshot could later clobber a
                // manual change)
                const previous = ctx.getInternal<T>("previous");
                if (previous === undefined) {
                    return;
                }
                if (ctx.setting<boolean>("restore") && spec.get() !== undefined) {
                    spec.set(previous);
                    preferenceSync();
                }
                ctx.setInternal("previous", undefined);
            };
            ctx.cleanup(restore);
            spec.load?.(ctx);
            ctx.interval(() => {
                if (typeof Player === "undefined" || !Player.MemberNumber || !ServerIsConnected) {
                    return;
                }
                if (!ctx.isEnforced()) {
                    restore();
                    return;
                }
                const chosen = ctx.setting<string>("value");
                const current = spec.get();
                const wanted = spec.canKeep && chosen === KEEP_SETTING
                    ? ctx.getInternal<T>("previous") ?? current
                    : spec.choices.find((c) => c.label === chosen)?.value;
                if (wanted === undefined || current === undefined) {
                    return;
                }
                if (!applied) {
                    applied = true;
                    // Keep an existing snapshot (e.g. from before a relog) -
                    // the current value would already be the forced one
                    if (ctx.getInternal("previous") === undefined) {
                        ctx.setInternal("previous", current);
                    }
                }
                if (current !== wanted) {
                    spec.set(wanted);
                    preferenceSync();
                    // Setting it the first time is the rule's doing, not the player's
                    if (held === wanted) {
                        ctx.trigger();
                        ctx.notify(`A rule keeps the setting "${spec.setting}" as it is.`);
                    }
                }
                held = wanted;
            }, SETTING_CHECK_MS);
        },
    };
}

const TOGGLE = (on: string, off: string): readonly { label: string; value: boolean }[] => [
    { label: on, value: true },
    { label: off, value: false },
];

// --- General ---

export const ForceItemPermission = forcedSettingRule<AllowedInteractions>({
    id: "settings.itemPermission",
    setting: "Item permission",
    description: "Decides who is allowed to use items on the player.",
    bcxEquivalent: "setting_item_permission",
    choices: [
        { label: "Everyone, no exceptions", value: 0 },
        { label: "Everyone, except blacklist", value: 1 },
        { label: "Owner, Lovers, whitelist & Dominants", value: 2 },
        { label: "Owner, Lovers and whitelist only", value: 3 },
        { label: "Owner and Lovers only", value: 4 },
        { label: "Owner only", value: 5 },
    ],
    defaultChoice: "Everyone, no exceptions",
    canKeep: true,
    get: () => Player.AllowedInteractions,
    set: (value) => {
        Player.AllowedInteractions = value;
    },
});

export const ForceLockpickingSelf = forcedSettingRule<boolean>({
    id: "settings.lockpickingSelf",
    setting: "Locks on you can't be picked",
    description: "Decides whether locks on the player can be picked at all.",
    bcxEquivalent: "setting_forbid_lockpicking",
    choices: TOGGLE("Locks cannot be picked", "Locks can be picked"),
    defaultChoice: "Locks cannot be picked",
    get: () => Player.OnlineSharedSettings?.DisablePickingLocksOnSelf,
    set: (value) => {
        Player.OnlineSharedSettings.DisablePickingLocksOnSelf = value;
    },
});

export const ForceSPRoomLock = forcedSettingRule<boolean>({
    id: "settings.spRooms",
    setting: "Cannot enter single-player rooms when restrained",
    description: "Decides whether being restrained blocks entering single-player rooms.",
    bcxEquivalent: "setting_forbid_SP_rooms",
    choices: TOGGLE("Blocked while restrained", "Always allowed"),
    defaultChoice: "Blocked while restrained",
    get: () => Player.GameplaySettings?.OfflineLockedRestrained,
    set: (value) => {
        Player.GameplaySettings.OfflineLockedRestrained = value;
    },
});

export const ForceSafewordSetting = forcedSettingRule<boolean>({
    id: "settings.safeword",
    setting: "Allow safeword use",
    description: "Decides whether the player can use the game's safeword. Without it they lose the in-game "
        + "safeword release - use with care and consent.",
    bcxEquivalent: "setting_forbid_safeword",
    choices: TOGGLE("Safeword allowed", "Safeword disabled"),
    defaultChoice: "Safeword disabled",
    get: () => Player.GameplaySettings?.EnableSafeword,
    set: (value) => {
        Player.GameplaySettings.EnableSafeword = value;
    },
});

// --- Arousal ---

export const ForceArousalMeter = forcedSettingRule<string>({
    id: "settings.arousalMeter",
    setting: "Arousal meter",
    description: "Decides how the player's arousal meter works.",
    bcxEquivalent: "setting_arousal_meter",
    choices: [
        { label: "Disable sexual activities", value: "Inactive" },
        { label: "Allow without a meter", value: "NoMeter" },
        { label: "Allow with a manual meter", value: "Manual" },
        { label: "Allow with a hybrid meter", value: "Hybrid" },
        { label: "Allow with a locked meter", value: "Automatic" },
    ],
    defaultChoice: "Allow with a hybrid meter",
    canKeep: true,
    get: () => Player.ArousalSettings?.Active,
    set: (value) => {
        Player.ArousalSettings!.Active = value as typeof Player.ArousalSettings.Active;
    },
});

export const ForceArousalStutter = forcedSettingRule<string>({
    id: "settings.arousalStutter",
    setting: "Arousal speech stuttering",
    description: "Decides when arousal makes the player's speech stutter.",
    bcxEquivalent: "setting_arousal_stutter",
    choices: [
        { label: "Never stutter", value: "None" },
        { label: "When aroused", value: "Arousal" },
        { label: "When vibrated", value: "Vibration" },
        { label: "Aroused & vibrated", value: "All" },
    ],
    defaultChoice: "Aroused & vibrated",
    get: () => Player.ArousalSettings?.AffectStutter,
    set: (value) => {
        Player.ArousalSettings!.AffectStutter = value as typeof Player.ArousalSettings.AffectStutter;
    },
});

export const ForceVibeModes = forcedSettingRule<boolean>({
    id: "settings.vibeModes",
    setting: "Block advanced vibrator modes",
    description: "Decides whether advanced (escalating/random/edging) vibrator modes work on the player.",
    bcxEquivalent: "setting_block_vibe_modes",
    choices: TOGGLE("Advanced modes blocked", "Advanced modes allowed"),
    defaultChoice: "Advanced modes allowed",
    get: () => Player.ArousalSettings?.DisableAdvancedVibes,
    set: (value) => {
        Player.ArousalSettings!.DisableAdvancedVibes = value;
    },
});

// --- Online ---

export const ForceAfkBubble = forcedSettingRule<boolean>({
    id: "settings.afkBubble",
    setting: "Show AFK bubble",
    description: "Decides whether the player shows the automatic AFK bubble when idle.",
    bcxEquivalent: "setting_show_afk",
    choices: TOGGLE("AFK bubble shown", "AFK bubble hidden"),
    defaultChoice: "AFK bubble shown",
    get: () => Player.OnlineSettings?.EnableAfkTimer,
    set: (value) => {
        Player.OnlineSettings!.EnableAfkTimer = value;
    },
});

export const ForceBodyModAccess = forcedSettingRule<boolean>({
    id: "settings.bodyMod",
    setting: "Allow others to alter your whole appearance",
    description: "Decides whether people with wardrobe access may change the player's whole "
        + "appearance including body parts.",
    bcxEquivalent: "setting_allow_body_mod",
    choices: TOGGLE("Full appearance access", "Body is off-limits"),
    defaultChoice: "Full appearance access",
    get: () => Player.OnlineSharedSettings?.AllowFullWardrobeAccess,
    set: (value) => {
        Player.OnlineSharedSettings.AllowFullWardrobeAccess = value;
    },
});

export const ForceCosplayLock = forcedSettingRule<boolean>({
    id: "settings.cosplayChange",
    setting: "Prevent others from changing cosplay items",
    description: "Decides whether others may change the player's cosplay items (ears, tails, wings).",
    bcxEquivalent: "setting_forbid_cosplay_change",
    choices: TOGGLE("Cosplay items protected", "Cosplay items changeable"),
    defaultChoice: "Cosplay items changeable",
    get: () => Player.OnlineSharedSettings?.BlockBodyCosplay,
    set: (value) => {
        Player.OnlineSharedSettings.BlockBodyCosplay = value;
    },
});

// --- Immersion ---

export const ForceSensDepSetting = forcedSettingRule<string>({
    id: "settings.sensdep",
    setting: "Sensory deprivation setting",
    description: "Decides how strongly blindness items affect the player.",
    bcxEquivalent: "setting_sensdep",
    choices: [
        { label: "Light", value: "SensDepLight" },
        { label: "Normal", value: "Normal" },
        { label: "Hide names", value: "SensDepNames" },
        { label: "Heavy", value: "SensDepTotal" },
        { label: "Total", value: "SensDepExtreme" },
    ],
    defaultChoice: "Normal",
    get: () => Player.GameplaySettings?.SensDepChatLog,
    set: (value) => {
        Player.GameplaySettings.SensDepChatLog = value as typeof Player.GameplaySettings.SensDepChatLog;
    },
    load: followSenses,
});

export const ForceHideMessages = forcedSettingRule<boolean>({
    id: "settings.hideMessages",
    setting: "Hide others' messages",
    description: "Decides whether the player still reads what others say and do with each other while they are completely "
        + "deaf and blind. The game always lets (brackets) through.",
    choices: TOGGLE("Hidden while deaf and blind", "Always shown"),
    defaultChoice: "Hidden while deaf and blind",
    get: () => Player.ImmersionSettings?.SenseDepMessages,
    set: (value) => {
        Player.ImmersionSettings!.SenseDepMessages = value;
    },
});

export const ForceUngarbled = forcedSettingRule<boolean>({
    id: "settings.ungarbled",
    setting: "Show ungarbled contents of messages if available",
    description: "Decides whether the player can read what a gagged person really wanted to say, however deaf the player is. Only some people's "
        + "games send that along.",
    choices: TOGGLE("Shown", "Hidden"),
    defaultChoice: "Hidden",
    get: () => Player.ImmersionSettings?.ShowUngarbledMessages,
    set: (value) => {
        Player.ImmersionSettings!.ShowUngarbledMessages = value;
    },
});

export const ForceBlindExamine = forcedSettingRule<boolean>({
    id: "settings.blindExamine",
    setting: "Disable examining when blind",
    description: "Decides whether the player can still click other people and look at them while they see nothing.",
    choices: TOGGLE("Not while blind", "Always possible"),
    defaultChoice: "Not while blind",
    get: () => Player.GameplaySettings?.BlindDisableExamine,
    set: (value) => {
        Player.GameplaySettings.BlindDisableExamine = value;
    },
});

const BYPASSES = ["BypassStruggle", "SlowImmunity", "BypassNPCPunishments", "NoSpeechGarble"] as const;

/** The four under "Restrictions" as one value: the names of those that are on. */
export const ForceNoBypass = forcedSettingRule<string>({
    id: "settings.noBypass",
    setting: "Restrictions",
    description: "The game lets players on the easiest difficulty skip things: struggling, being slowed down when they leave, "
        + "punishments, and their own gag. With this rule all four are off.",
    choices: [{ label: "Nothing is skipped", value: "" }],
    defaultChoice: "Nothing is skipped",
    canKeep: true,
    get: () => Player.RestrictionSettings && BYPASSES.filter((name) => Player.RestrictionSettings[name]).join(),
    set: (value) => {
        for (const name of BYPASSES) {
            Player.RestrictionSettings[name] = value.split(",").includes(name);
        }
    },
});

export const ForceHideNonAdjacent = forcedSettingRule<boolean>({
    id: "settings.hideNonAdjacent",
    setting: "Hide non-adjacent players while partially blind",
    description: "Decides whether partial blindness hides everyone not standing next to the player.",
    bcxEquivalent: "setting_hide_non_adjecent",
    choices: TOGGLE("Hidden while blind", "Always visible"),
    defaultChoice: "Hidden while blind",
    get: () => Player.ImmersionSettings?.BlindAdjacent,
    set: (value) => {
        Player.ImmersionSettings!.BlindAdjacent = value;
    },
    load(ctx) {
        // The game also goes by it when somebody sees nothing at all, and then lets them notice
        // the two people on either side. It is about the partly blind only
        ctx.hook("ChatRoomUpdateDisplay", 5, (args, next) => {
            const settings = Player.ImmersionSettings;
            if (!settings?.BlindAdjacent || Player.GetBlindLevel() < 3 || !ctx.isEnforced()) {
                return next(args);
            }
            settings.BlindAdjacent = false;
            try {
                return next(args);
            } finally {
                settings.BlindAdjacent = true;
            }
        });
    },
});

export const ForceBlindRoomGarbling = forcedSettingRule<boolean>({
    id: "settings.blindRoomGarbling",
    setting: "Garble chatroom names and descriptions while blind",
    description: "Decides whether room names and descriptions garble while the player is blind.",
    bcxEquivalent: "setting_blind_room_garbling",
    choices: TOGGLE("Garbled while blind", "Always readable"),
    defaultChoice: "Garbled while blind",
    get: () => Player.ImmersionSettings?.ChatRoomMuffle,
    set: (value) => {
        Player.ImmersionSettings!.ChatRoomMuffle = value;
    },
});

export const ForceRelogRestraints = forcedSettingRule<boolean>({
    id: "settings.relogKeepsRestraints",
    setting: "Keep all restraints when relogging",
    description: "Decides whether restraints stay on through a relog.",
    bcxEquivalent: "setting_relog_keeps_restraints",
    choices: TOGGLE("Restraints kept", "Restraints removed"),
    defaultChoice: "Restraints kept",
    get: () => Player.GameplaySettings?.DisableAutoRemoveLogin,
    set: (value) => {
        Player.GameplaySettings.DisableAutoRemoveLogin = value;
    },
});

export const ForceLeashedRoomChange = forcedSettingRule<boolean>({
    id: "settings.leashedRoomChange",
    setting: "Players can drag you to rooms when leashed",
    description: "Decides whether leash holders can drag the player between rooms.",
    bcxEquivalent: "setting_leashed_roomchange",
    choices: TOGGLE("Dragging allowed", "Dragging blocked"),
    defaultChoice: "Dragging allowed",
    get: () => Player.OnlineSharedSettings?.AllowPlayerLeashing,
    set: (value) => {
        Player.OnlineSharedSettings.AllowPlayerLeashing = value;
    },
});

export const ForceRoomRejoin = forcedSettingRule<boolean>({
    id: "settings.roomRejoin",
    setting: "Return to chatrooms on relog",
    description: "Decides whether the player returns to the room they were in when they relog.",
    bcxEquivalent: "setting_room_rejoin",
    choices: TOGGLE("Returns to the room", "Starts in the main hall"),
    defaultChoice: "Returns to the room",
    get: () => Player.ImmersionSettings?.ReturnToChatRoom,
    set: (value) => {
        Player.ImmersionSettings!.ReturnToChatRoom = value;
    },
});

export const ForcePlugVibeEvents = forcedSettingRule<boolean>({
    id: "settings.plugVibeEvents",
    setting: "Events while plugged or vibed",
    description: "Decides whether worn plugs and vibrators cause random immersive chat events.",
    bcxEquivalent: "setting_plug_vibe_events",
    choices: TOGGLE("Events enabled", "Events disabled"),
    defaultChoice: "Events enabled",
    get: () => Player.ImmersionSettings?.StimulationEvents,
    set: (value) => {
        Player.ImmersionSettings!.StimulationEvents = value;
    },
});

export const ForceTintEffects = forcedSettingRule<boolean>({
    id: "settings.tintEffects",
    setting: "Allow item tint effects",
    description: "Decides whether items may tint the player's vision (colored hoods etc.).",
    bcxEquivalent: "setting_allow_tint_effects",
    choices: TOGGLE("Tints allowed", "Tints disabled"),
    defaultChoice: "Tints allowed",
    get: () => Player.ImmersionSettings?.AllowTints,
    set: (value) => {
        Player.ImmersionSettings!.AllowTints = value;
    },
});

// --- Graphics ---

export const ForceBlurEffects = forcedSettingRule<boolean>({
    id: "settings.blurEffects",
    setting: "Allow item blur effects",
    description: "Decides whether items may blur the player's vision.",
    bcxEquivalent: "setting_allow_blur_effects",
    choices: TOGGLE("Blur allowed", "Blur disabled"),
    defaultChoice: "Blur allowed",
    get: () => Player.GraphicsSettings?.AllowBlur,
    set: (value) => {
        Player.GraphicsSettings!.AllowBlur = value;
    },
});

export const ForceUpsideDownView = forcedSettingRule<boolean>({
    id: "settings.upsideDownView",
    setting: "Flip room vertically when upside-down",
    description: "Decides whether hanging upside-down flips the player's view of the room.",
    bcxEquivalent: "setting_upsidedown_view",
    choices: TOGGLE("View flips", "View stays upright"),
    defaultChoice: "View flips",
    get: () => Player.GraphicsSettings?.InvertRoom,
    set: (value) => {
        Player.GraphicsSettings!.InvertRoom = value;
    },
});

export const SETTING_RULES: readonly RuleDefinition[] = [
    ForceItemPermission,
    ForceLockpickingSelf,
    ForceSPRoomLock,
    ForceNoBypass,
    ForceSafewordSetting,
    ForceArousalMeter,
    ForceArousalStutter,
    ForceVibeModes,
    ForceAfkBubble,
    ForceBodyModAccess,
    ForceCosplayLock,
    ForceSensDepSetting,
    ForceHideMessages,
    ForceUngarbled,
    ForceHideNonAdjacent,
    ForceBlindExamine,
    ForceBlindRoomGarbling,
    ForceRelogRestraints,
    ForceLeashedRoomChange,
    ForceRoomRejoin,
    ForcePlugVibeEvents,
    ForceTintEffects,
    ForceBlurEffects,
    ForceUpsideDownView,
];
