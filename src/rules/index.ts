import { PET_PART } from "@/system/Constants";
import { RuleDefinition } from "@/system/rules/RuleTypes";
import { ForbidWhisper } from "@/rules/ForbidWhisper";
import { ForbidOOC } from "@/rules/ForbidOOC";
import { ForbidBeepMessages } from "@/rules/ForbidBeepMessages";
import { ForbiddenWords } from "@/rules/ForbiddenWords";
import { ForbidEmotes } from "@/rules/ForbidEmotes";
import { ForbidShouting } from "@/rules/ForbidShouting";
import { ForbidLeaving } from "@/rules/ForbidLeaving";
import { DollTalk } from "@/rules/DollTalk";
import { WordReplace } from "@/rules/WordReplace";
import { MandatoryWords } from "@/rules/MandatoryWords";
import { MinimumWords } from "@/rules/MinimumWords";
import { RestrainedSpeech } from "@/rules/RestrainedSpeech";
import { FalteringSpeech } from "@/rules/FalteringSpeech";
import { GaggedOOC } from "@/rules/GaggedOOC";
import { GreetRoom } from "@/rules/GreetRoom";
import { FarewellOnLeave } from "@/rules/FarewellOnLeave";
import { ListenToMyVoice } from "@/rules/ListenToMyVoice";
import { ReadyToBeSummoned } from "@/rules/ReadyToBeSummoned";
import {
    ForbidBreakingUp,
    ForbidDisowning,
    ForbidNewLovers,
    ForbidNewSubmissives,
    ForbidOwnerChanges,
    HardcoreMode,
    PreventBlacklisting,
    PreventWhitelisting,
} from "@/rules/ProtectionRules";
import {
    ForbidFreeingOthers,
    ForbidFreeingSelf,
    ForbidTyingOthers,
    ForbidTyingSelf,
    ForbidWardrobeOthers,
    ForbidWardrobeSelf,
} from "@/rules/BondageRules";
import {
    ForbidKeysOthers,
    ForbidKeysSelf,
    ForbidLockOthers,
    ForbidLockSelf,
    ForbidPickOthers,
    ForbidPickSelf,
    ForbidRemotesOthers,
    ForbidRemotesSelf,
} from "@/rules/LocksRules";
import {
    ForbidAdminPowers,
    ForbidCreatingRooms,
    ForbidRoomAdminUI,
    RestrictRoomEntry,
} from "@/rules/RoomRules";
import {
    FullyBlindfolded,
    FullyClosedEyes,
    HearingWhitelist,
    SeeingWhitelist,
    SensoryDepSight,
    SensoryDepSound,
} from "@/rules/SensoryRules";
import {
    ControlOrgasms,
    ForbidPoseChanges,
    ForbiddenPoses,
    ForceKneeling,
    ForcedPosition,
    SecretOrgasms,
} from "@/rules/BodyRules";
import {
    ControlNickname,
    ForbidActivities,
    ForbidCommands,
    ForbidDifficultyChange,
    ForbidEmoticonChange,
    LockProfileDescription,
    RestrictLeashing,
} from "@/rules/ControlRules";
import {
    ForbidClubSlaveWork,
    ForbidMaidRescue,
    Unheard,
    ForbidMapMovement,
    ForbidRoomButtons,
    ForbidTalking,
    ForbidTouchingOthers,
    ForbidViewingProfiles,
    ForbidWardrobeRestrained,
    FrozenFace,
} from "@/rules/HelplessRules";
import { ForbidBeeps, ForbidFriendListChanges } from "@/rules/SocialRules";
import { CutOff, ForbidAntiblind, RestrictBeepsReceived, RestrictWhispersReceived } from "@/rules/ReachRules";
import { ForcedAfkBehavior } from "@/rules/ForcedAfk";
import { PetHearing, PetSpeech } from "@/rules/PetRules";
import { SETTING_RULES } from "@/rules/SettingRules";

/** Every rule BCS ships, in display order. */
export const RULE_DEFINITIONS: readonly RuleDefinition[] = [
    ForbidTalking,
    ForbidWhisper,
    RestrictWhispersReceived,
    ForbidOOC,
    GaggedOOC,
    ForbiddenWords,
    MandatoryWords,
    MinimumWords,
    RestrainedSpeech,
    DollTalk,
    WordReplace,
    FalteringSpeech,
    ForbidShouting,
    ForbidEmotes,
    ForbidBeepMessages,
    ForbidBeeps,
    RestrictBeepsReceived,
    ForbidFriendListChanges,
    ForbidLeaving,
    ForbidCreatingRooms,
    RestrictRoomEntry,
    ForbidRoomAdminUI,
    ForbidAdminPowers,
    ForbidMapMovement,
    Unheard,
    ForbidMaidRescue,
    ForbidClubSlaveWork,
    GreetRoom,
    FarewellOnLeave,
    ListenToMyVoice,
    ReadyToBeSummoned,
    ForbidOwnerChanges,
    ForbidNewLovers,
    ForbidBreakingUp,
    ForbidNewSubmissives,
    ForbidDisowning,
    PreventBlacklisting,
    PreventWhitelisting,
    HardcoreMode,
    ForbidTyingSelf,
    ForbidTyingOthers,
    ForbidFreeingSelf,
    ForbidFreeingOthers,
    ForbidWardrobeSelf,
    ForbidWardrobeRestrained,
    ForbidWardrobeOthers,
    ForbidRemotesSelf,
    ForbidRemotesOthers,
    ForbidKeysSelf,
    ForbidKeysOthers,
    ForbidPickSelf,
    ForbidPickOthers,
    ForbidLockSelf,
    ForbidLockOthers,
    SensoryDepSound,
    HearingWhitelist,
    SensoryDepSight,
    SeeingWhitelist,
    FullyBlindfolded,
    FullyClosedEyes,
    CutOff,
    ForbidAntiblind,
    ForbidPoseChanges,
    ForbiddenPoses,
    FrozenFace,
    ForceKneeling,
    ForcedPosition,
    ForcedAfkBehavior,
    ...(PET_PART ? [PetSpeech, PetHearing] : []),
    ControlOrgasms,
    SecretOrgasms,
    ForbidDifficultyChange,
    ForbidActivities,
    ForbidTouchingOthers,
    ForbidRoomButtons,
    ForbidCommands,
    ForbidViewingProfiles,
    ForbidEmoticonChange,
    RestrictLeashing,
    ControlNickname,
    LockProfileDescription,
    ...SETTING_RULES,
];
