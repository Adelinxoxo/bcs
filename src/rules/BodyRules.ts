import { RuleContext, RuleDefinition } from "@/system/rules/RuleTypes";
import { blockKneelButton } from "@/rules/roomButtons";
import { stringListValue } from "@/system/gui/Settings";

/** Every pose the self pose menu can offer, for validating configured names. */
const ALL_POSE_NAMES: readonly string[] = [
    "BaseUpper", "BackBoxTie", "BackCuffs", "BackElbowTouch", "OverTheHead", "Yoked",
    "BaseLower", "Kneel", "KneelingSpread", "LegsClosed", "Spread",
    "Hogtied", "AllFours", "Suspension", "TapedHands",
];

let poseOverrideDepth = 0;

/**
 * Runs a BCS pose correction with the pose-block clamps bypassed: the
 * forcing rules (ForceKneeling/ForcedPosition/ForcedAfk) must not be
 * silenced by BCS's own ForbidPoseChanges/ForbiddenPoses clamps - those
 * police the PLAYER's changes, not corrections other rules make.
 */
export function withPoseOverride<T>(fn: () => T): T {
    poseOverrideDepth++;
    try {
        return fn();
    } finally {
        poseOverrideDepth--;
    }
}

type PoseClickStatus = (C: Character, pose: Pose) => string | null;

/** Registers a status callback on the self pose menu; removed when the rule deactivates. */
function addPoseClickStatus(ctx: RuleContext, key: string, callback: PoseClickStatus): void {
    // Same extensible-record situation as the item grid callbacks
    const callbacks = DialogSelfMenuMapping.Pose.clickStatusCallbacks as unknown as Record<string, PoseClickStatus>;
    callbacks[key] = callback;
    ctx.cleanup(() => {
        delete callbacks[key];
    });
}

/** Greys out every button leading to a forbidden pose, in the pose menu and above the room; `tried` hears of clicks on them. */
function greyOutPoses(ctx: RuleContext, id: string, name: string, forbidden: (poseName: string) => boolean, tried: () => void): void {
    addPoseClickStatus(ctx, `BCS_${id}`, (C, pose) =>
        ctx.isEnforced() && C.IsPlayer() && forbidden(pose.Name) ? `Blocked by BCS rule: "${name}"` : null);
    ctx.hook("DialogSelfMenuMapping.Pose.eventListeners._ClickDisabledButton", 0, (args, next) => {
        // Hooks do not forward `this` (the button), but the event's
        // currentTarget is that same button
        const menu = DialogSelfMenuMapping.Pose as unknown as {
            C: Character | null;
            _GetClickedObject(button: HTMLButtonElement): Pose | null;
        };
        const button = (args[0] as MouseEvent | undefined)?.currentTarget;
        const pose = button instanceof HTMLButtonElement ? menu._GetClickedObject(button) : null;
        if (ctx.isEnforced() && menu.C?.IsPlayer() && pose && forbidden(pose.Name)) {
            tried();
        }
        return next(args);
    });
    blockKneelButton(ctx, name, forbidden, tried);
}

/** Case-insensitive match of a configured pose list against a pose name. */
function poseListed(ctx: RuleContext, settingName: string, poseName: string): boolean {
    return stringListValue(ctx.setting<unknown>(settingName))
        .some((entry) => entry.trim().toLocaleLowerCase() === poseName.toLocaleLowerCase());
}

/** Shared plumbing: block/observe unaided self pose changes matching `applies`. */
function poseBlockRule(
    id: string,
    name: string,
    description: string,
    settings: RuleDefinition["settings"],
    applies: (ctx: RuleContext, poseName: string) => boolean,
): RuleDefinition {
    return {
        id,
        name,
        description,
        category: "Body",
        bcxEquivalent: "block_restrict_allowed_poses",
        announceAttempt: "{Name} tried to change into a pose a rule forbids.",
        announceViolation: "{Name} changed into a pose a rule forbids.",
        settings,
        load(ctx) {
            greyOutPoses(ctx, id, name, (pose) => applies(ctx, pose), () => {
                ctx.triggerAttempt();
                ctx.notify("A rule forbids you from changing your pose.");
            });
            // The unaided-status clamp catches every non-menu path too (e.g.
            // chat commands and other mods going through the pose framework)
            ctx.hook("PoseCanChangeUnaidedStatus", 0, (args, next) => {
                const status = next(args) as PoseChangeStatus;
                const [C, poseName] = args as unknown as [Character, string];
                if (poseOverrideDepth === 0 && ctx.isEnforced() && C?.IsPlayer() && applies(ctx, poseName)) {
                    return Math.min(status, PoseChangeStatus.NEVER_WITHOUT_AID) as PoseChangeStatus;
                }
                return status;
            });
            ctx.hook("DialogSelfMenuMapping.Pose._ClickButton", 0, (args, next) => {
                const C = args[1] as Character;
                const pose = args[2] as Pose;
                if (ctx.inEffect() && !ctx.isEnforced() && C.IsPlayer() && applies(ctx, pose.Name)) {
                    ctx.trigger();
                }
                return next(args);
            });
        },
    };
}

/** The player cannot change their own pose at all. */
export const ForbidPoseChanges = poseBlockRule(
    "body.forbidPoses",
    "Forbid changing poses",
    "The player cannot change their own body pose unaided - kneeling, standing up, "
        + "spreading and every other pose stays as it is. Others (and items) can still pose them.",
    undefined,
    () => true,
);

/** Specific poses from a configured list are off-limits. */
export const ForbiddenPoses = poseBlockRule(
    "body.forbiddenPoses",
    "Forbid specific poses",
    "The player cannot take the poses in this list by themselves. The names are: "
        + `${ALL_POSE_NAMES.join(", ")}.`,
    [{
        type: "stringList",
        name: "poses",
        label: "Forbidden poses:",
        default: [],
        entryLabel: "pose name",
        maxChars: 30,
    }],
    (ctx, poseName) => poseListed(ctx, "poses", poseName),
);

const KNEEL_CHECK_MS = 4000;

/** Forced to kneel: standing poses are blocked and standing up is corrected. */
export const ForceKneeling: RuleDefinition = {
    id: "body.forceKneel",
    name: "Forced to kneel",
    description: "The player has to stay on their knees. When they stand up, they are put back down, unless "
        + "restraints keep them standing.",
    category: "Body",
    announceViolation: "{Name} is put back down on their knees.",
    load(ctx) {
        const standing = (poseName: string): boolean =>
            ["BaseLower", "LegsClosed", "Spread"].includes(poseName);
        greyOutPoses(ctx, "body.forceKneel", "Forced to kneel", standing, () => {
            ctx.triggerAttempt();
            ctx.notify("A rule keeps you on your knees.");
        });
        ctx.hook("PoseCanChangeUnaidedStatus", 0, (args, next) => {
            const status = next(args) as PoseChangeStatus;
            const [C, poseName] = args as unknown as [Character, string];
            if (ctx.isEnforced() && C?.IsPlayer() && standing(poseName)) {
                return Math.min(status, PoseChangeStatus.NEVER_WITHOUT_AID) as PoseChangeStatus;
            }
            return status;
        });
        /** Down already since the rule began: getting up is the player's doing, being put down the first time is not */
        let held = false;
        ctx.interval(() => {
            if (!ctx.isEnforced()) {
                held = false;
                return;
            }
            if (typeof Player === "undefined" || !Player.MemberNumber || !ServerIsConnected) {
                return;
            }
            if (Player.IsKneeling()) {
                held = true;
                return;
            }
            // Only correct what the player could correct themselves - a pose
            // held by restraints/items is not theirs to change (or ours).
            // Own pose-block clamps are bypassed: they police the player,
            // not this rule's corrections.
            const corrected = withPoseOverride(() => {
                if (!PoseCanChangeUnaided(Player, "Kneel")) {
                    return false;
                }
                // Not forced: that would let go of the arms
                PoseSetActive(Player, "Kneel");
                return true;
            });
            if (!corrected) {
                return;
            }
            if (ServerPlayerIsInChatRoom()) {
                ChatRoomCharacterUpdate(Player);
            }
            if (held) {
                ctx.trigger();
            }
            ctx.notify(held ? "A rule forces you back onto your knees." : "A rule puts you on your knees.");
            held = true;
        }, KNEEL_CHECK_MS);
    },
};

const POSITION_CHECK_MS = 4000;

/** Selectable position per body area; "Any" leaves that area free. */
interface PositionOption {
    label: string;
    pose: AssetPoseName | null;
    /** BC's pose-menu silhouette; null poses (and Spread/Hogtied, which have none) get a text button */
    icon: string | null;
}

const ARMS_POSITIONS: readonly PositionOption[] = [
    { label: "Any", pose: null, icon: null },
    { label: "Free", pose: "BaseUpper", icon: "Icons/Poses/BaseUpper.png" },
    { label: "Hands behind back", pose: "BackBoxTie", icon: "Icons/Poses/BackBoxTie.png" },
    { label: "Elbows behind back", pose: "BackElbowTouch", icon: "Icons/Poses/BackElbowTouch.png" },
    { label: "Wrists behind back", pose: "BackCuffs", icon: "Icons/Poses/BackCuffs.png" },
    { label: "Yoked", pose: "Yoked", icon: "Icons/Poses/Yoked.png" },
    { label: "Arms overhead", pose: "OverTheHead", icon: "Icons/Poses/OverTheHead.png" },
];

const LEGS_POSITIONS: readonly PositionOption[] = [
    { label: "Any", pose: null, icon: null },
    { label: "Standing", pose: "BaseLower", icon: "Icons/Poses/BaseLower.png" },
    { label: "Legs closed", pose: "LegsClosed", icon: "Icons/Poses/LegsClosed.png" },
    { label: "Legs spread", pose: "Spread", icon: null },
    { label: "Kneeling", pose: "Kneel", icon: "Icons/Poses/Kneel.png" },
    { label: "Kneeling spread", pose: "KneelingSpread", icon: "Icons/Poses/KneelingSpread.png" },
];

const FULL_POSITIONS: readonly PositionOption[] = [
    { label: "Any", pose: null, icon: null },
    { label: "Hogtied", pose: "Hogtied", icon: null },
    { label: "All fours", pose: "AllFours", icon: "Icons/Poses/AllFours.png" },
];

/** The pose category each forcible pose lives in (mirrors BC's PoseFemale3DCG). */
const POSE_CATEGORY: Partial<Record<string, AssetPoseCategory>> = {
    BaseUpper: "BodyUpper", BackBoxTie: "BodyUpper", BackElbowTouch: "BodyUpper",
    BackCuffs: "BodyUpper", Yoked: "BodyUpper", OverTheHead: "BodyUpper",
    BaseLower: "BodyLower", LegsClosed: "BodyLower", Spread: "BodyLower",
    Kneel: "BodyLower", KneelingSpread: "BodyLower",
    Hogtied: "BodyFull", AllFours: "BodyFull",
};

/** Forced position: pins arms and/or legs (or the whole body) to chosen poses. */
export const ForcedPosition: RuleDefinition = {
    id: "body.forcedPosition",
    name: "Forced position",
    description: "The player is held in the position picked below: arms, legs, or the whole body (hogtied or "
        + "on all fours). When they change it, they go back. Poses that come from restraints are left "
        + "alone.",
    category: "Body",
    announceViolation: "{Name} is put back into the required position.",
    settings: [
        {
            type: "option",
            name: "fullPose",
            label: "Full body (overrides arms/legs)",
            options: FULL_POSITIONS.map((o) => o.label),
            icons: FULL_POSITIONS.map((o) => o.icon),
            default: "Any",
        },
        {
            type: "option",
            name: "armsPose",
            label: "Arms",
            options: ARMS_POSITIONS.map((o) => o.label),
            icons: ARMS_POSITIONS.map((o) => o.icon),
            default: "Any",
        },
        {
            type: "option",
            name: "legsPose",
            label: "Legs",
            options: LEGS_POSITIONS.map((o) => o.label),
            icons: LEGS_POSITIONS.map((o) => o.icon),
            default: "Any",
        },
    ],
    load(ctx) {
        // The poses currently being pinned (none when everything is "Any")
        const targets = (): AssetPoseName[] => {
            const pick = (options: readonly PositionOption[], setting: string): AssetPoseName | null =>
                options.find((o) => o.label === ctx.setting<string>(setting))?.pose ?? null;
            const full = pick(FULL_POSITIONS, "fullPose");
            if (full) {
                return [full];
            }
            return [pick(ARMS_POSITIONS, "armsPose"), pick(LEGS_POSITIONS, "legsPose")]
                .filter((p): p is AssetPoseName => p !== null);
        };

        // A pose selection is blocked when it would move a pinned body area
        // away from its target (a full-body pin controls every area)
        const blocked = (poseName: string): boolean => {
            const pinned = targets();
            if (pinned.length === 0 || pinned.includes(poseName as AssetPoseName)) {
                return false;
            }
            const category = POSE_CATEGORY[poseName];
            if (!category) {
                return false;
            }
            return pinned.some((t) => POSE_CATEGORY[t] === "BodyFull" || POSE_CATEGORY[t] === category);
        };

        greyOutPoses(ctx, "body.forcedPosition", "Forced position", blocked, () => {
            ctx.triggerAttempt();
            ctx.notify("A rule keeps you in position.");
        });
        ctx.hook("PoseCanChangeUnaidedStatus", 0, (args, next) => {
            const status = next(args) as PoseChangeStatus;
            const [C, poseName] = args as unknown as [Character, string];
            if (ctx.isEnforced() && C?.IsPlayer() && blocked(poseName)) {
                return Math.min(status, PoseChangeStatus.NEVER_WITHOUT_AID) as PoseChangeStatus;
            }
            return status;
        });

        /** The position the player is in already: leaving it is their doing, being put into it is not */
        let held = "";
        ctx.interval(() => {
            if (!ctx.isEnforced()) {
                held = "";
                return;
            }
            if (typeof Player === "undefined" || !Player.MemberNumber || !ServerIsConnected) {
                return;
            }
            const wanted = targets().join();
            let corrected = false;
            for (const pose of targets()) {
                const category = POSE_CATEGORY[pose]!;
                if (Player.PoseMapping?.[category] === pose) {
                    continue;
                }
                // Only correct what the player could correct themselves - a
                // pose held by restraints/items is not theirs to change (or
                // ours). Own pose-block clamps are bypassed for the check.
                const done = withPoseOverride(() => {
                    if (!PoseCanChangeUnaided(Player, pose)) {
                        return false;
                    }
                    // Not forced: legs and arms would undo each other
                    PoseSetActive(Player, pose);
                    return true;
                });
                if (done) {
                    corrected = true;
                }
            }
            if (corrected) {
                if (ServerPlayerIsInChatRoom()) {
                    ChatRoomCharacterUpdate(Player);
                }
                if (held === wanted) {
                    ctx.trigger();
                }
                ctx.notify(held === wanted ? "A rule forces you back into position." : "A rule puts you into position.");
            }
            held = wanted;
        }, POSITION_CHECK_MS);
    },
};

/** Orgasm control: edge, ruin, or no resisting - mirrors BCX's approach. */
export const ControlOrgasms: RuleDefinition = {
    id: "body.controlOrgasms",
    unbreakable: true,
    name: "Control orgasms",
    description: "What happens when the player is about to orgasm. Edged: they stay just below it. Ruined: it "
        + "starts, but they get nothing out of it. Unresistable: they cannot fight it off. Needs the "
        + "game's arousal meter.",
    category: "Body",
    bcxEquivalent: "alt_control_orgasms",
    settings: [{
        type: "option",
        name: "mode",
        label: "Orgasm attempts are:",
        default: "Edged",
        options: ["Edged", "Ruined", "Unresistable"],
    }],
    load(ctx) {
        // Outgoing activity messages claim the matching outcome, so the room
        // sees a coherent story (same normalization BCX applies)
        ctx.hook("ServerSend", 2, (args, next) => {
            const [event, data] = args as unknown as [string, { Type?: string; Content?: string }];
            if (event === "ChatRoomChat" && data?.Type === "Activity" && typeof data.Content === "string" && ctx.isEnforced()) {
                if (data.Content.startsWith("OrgasmFailPassive")) {
                    data.Content = "OrgasmFailPassive0";
                } else if (data.Content.startsWith("OrgasmFailTimeout")) {
                    data.Content = "OrgasmFailTimeout2";
                } else if (data.Content.startsWith("OrgasmFailResist")) {
                    data.Content = "OrgasmFailResist2";
                } else if (data.Content.startsWith("OrgasmFailSurrender")) {
                    data.Content = "OrgasmFailSurrender2";
                }
            }
            return next(args);
        });
        ctx.hook("ActivityOrgasmPrepare", 5, (args, next) => {
            const C = args[0] as Character;
            if (!ctx.isEnforced() || !C.IsPlayer()) {
                return next(args);
            }
            const mode = ctx.setting<string>("mode");
            if (mode === "Edged") {
                if (C.ArousalSettings) {
                    C.ArousalSettings.Progress = 95;
                }
                ctx.explainOnce("A rule keeps you on the edge.");
                return;
            }
            if (mode === "Ruined") {
                const backup = Player.Effect;
                Player.Effect = backup.concat("DenialMode", "RuinOrgasms");
                const result = next(args);
                Player.Effect = backup;
                ctx.explainOnce("A rule ruins your orgasms.");
                return result;
            }
            // Unresistable: the resist minigame becomes unwinnable
            ActivityOrgasmGameResistCount = 496.5;
            ctx.explainOnce("A rule makes this one impossible to resist.");
            return next(args);
        });
    },
};

/** The player cannot see their own arousal meter. */
export const SecretOrgasms: RuleDefinition = {
    id: "body.secretOrgasms",
    unbreakable: true,
    name: "Secret arousal meter",
    description: "The player cannot see their own arousal meter, so an orgasm comes as a surprise. Others see "
        + "it as before.",
    category: "Body",
    bcxEquivalent: "alt_secret_orgasms",
    load(ctx) {
        ctx.hook("DrawArousalMeter", 5, (args, next) => {
            const C = args[0] as Character;
            if (C.ID === 0 && ctx.isEnforced()) {
                return;
            }
            return next(args);
        });
        // Also swallow the click that would zoom the (hidden) own meter
        ctx.hook("ChatRoomCharacterViewClickCharacter", 5, (args, next) => {
            const [C, CharX, CharY, Zoom] = args as unknown as [Character, number, number, number];
            if (C.ID === 0 && ctx.isEnforced()) {
                if (!C.ArousalZoom && MouseIn(CharX + 60 * Zoom, CharY + 400 * Zoom, 80 * Zoom, 100 * Zoom)) {
                    return;
                }
                if (C.ArousalZoom && MouseIn(CharX + 50 * Zoom, CharY + 200 * Zoom, 100 * Zoom, 500 * Zoom)) {
                    return;
                }
            }
            return next(args);
        });
    },
};
