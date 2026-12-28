<script setup lang="ts">
import { computed, inject } from "vue";
import { NAV_KEY } from "@/ui/nav";
import { isDominant, useBcsVersion, useNow } from "@/ui/composables";
import SettingRow from "@/ui/components/SettingRow.vue";
import Conditions from "@/ui/screens/Conditions.vue";
import { PICKER_KEY } from "@/ui/picker";
import { describeInCharge, describeRule } from "@/system/rules/RuleTypes";
import { unfinished } from "@/system/rules/Unfinished";
import { LocalRuleAccess, RemoteRuleAccess } from "@/system/rules/RuleAccess";
import { bcsCharacter } from "@/ui/composables";
import type Authority from "@/modules/Authority";
import { describeConditions, formatDuration } from "@/system/conditions/Conditions";
import { membersValue } from "@/system/gui/Settings";
import type { AnySetting } from "@/system/gui/Settings";
import type Rules from "@/modules/Rules";
import SwitchBox from "@/ui/components/SwitchBox.vue";

const props = defineProps<{
    ruleId: string;
    /** Viewing/editing another character's rule. */
    member?: number;
    /** Shown beside the rules list, which has the send bar already. */
    beside?: boolean;
}>();
const emit = defineEmits<{ changed: [] }>();
const nav = inject(NAV_KEY)!;
const picker = inject(PICKER_KEY)!;
const { version, touch: refresh, core } = useBcsVersion();
function touch(): void {
    refresh();
    emit("changed");
}

const rules = core.ModuleManager.getModule<Rules>("rules")!;
const character = bcsCharacter(props.member);
// A remote target that no longer resolves must NEVER fall back to local
// access - rule ids are identical on every client, so the edits would
// silently apply to the viewer's own rules.
const dead = computed(() => {
    version.value;
    return props.member !== undefined && (character === null || bcsCharacter(props.member) === null);
});
const access = character
    ? new RemoteRuleAccess(rules, core.ModuleManager.getModule<Authority>("authority"), character)
    : new LocalRuleAccess(rules);
const local = props.member === undefined;
const definition = rules.getDefinition(props.ruleId);

const state = computed(() => {
    version.value;
    return access.state(props.ruleId);
});
const missing = computed(() => unfinished(definition, state.value.settings));
const isOwner = access.isOwner();
const ownerLocked = computed(() => {
    version.value;
    return access.ownerLocked(props.ruleId);
});
const canEdit = computed(() => {
    version.value;
    return access.canEdit() && (isOwner || !ownerLocked.value) && (state.value.active || !isDominant(core, props.member));
});
const collarLocked = computed(() => {
    version.value;
    return access.collarLocked(props.ruleId);
});
/** Lost in a bet; only the player's own is known here. */
const betHeld = computed(() => {
    version.value;
    return local && rules.isRuleBetHeld(props.ruleId);
});
const bcxStatus = computed(() => {
    version.value;
    return access.bcxStatus(props.ruleId);
});
const locked = computed(() => collarLocked.value || betHeld.value);

interface Toggle {
    label: string;
    note: string;
    value: boolean;
    lockable: boolean;
    set: (v: boolean) => void;
}

const person = character?.Nickname ?? (Player.Nickname || Player.Name);
const you = local ? "you" : "them";
const they = local ? "you" : "they";
/** Who the rule makes an exception for, and which. */
const exception = computed(() => {
    version.value;
    if (!definition?.inCharge || access.oldPresets() !== null) {
        return null;
    }
    const people = access.inCharge(props.ruleId);
    return people.length > 0 ? `${describeInCharge(people, local)}. ${definition.inCharge}.`
        : `Nobody right now. That would be ${local ? "your" : "their"} owner, whoever has ${local ? "your" : "their"} keys, or whoever puts a preset with this rule on ${you}.`;
});
const announced = definition?.announceAttempt !== undefined || definition?.announceViolation !== undefined;

/** The words BCX and BC+ use as well, each with what it does. A rule that works by itself only has the first one. */
const toggles = computed<Toggle[]>(() => {
    const { active, enforce, log, announce } = state.value;
    const result: Toggle[] = [{
        label: "Active",
        note: active ? "The rule is on" : "The rule is off",
        value: active,
        lockable: true,
        set: (v) => {
            if (v && definition?.unbreakable) {
                access.setEnforce(props.ruleId, true);
            }
            access.setActive(props.ruleId, v);
        },
    }];
    if (!definition?.unbreakable || !enforce) {
        result.push({
            label: "Enforced",
            note: definition?.unbreakable ? "Off, this rule does nothing"
                : enforce ? `It really stops ${you}` : `Not enforced: ${they} can still break it`,
            value: enforce,
            lockable: true,
            set: (v) => access.setEnforce(props.ruleId, v),
        });
    }
    if (!definition?.unbreakable) {
        result.push({
            label: "Logged",
            note: `Breaking it, or trying to, goes in ${local ? "your" : "their"} log`,
            value: log,
            lockable: false,
            set: (v) => access.setLog(props.ruleId, v),
        });
    }
    if (!definition?.unbreakable && announced) {
        result.push({
            label: "Announced",
            note: `The room is told when ${they} break it or try to`,
            value: announce,
            lockable: false,
            set: (v) => access.setAnnounce(props.ruleId, v),
        });
    }
    return result;
});

function flipOwnerLock(): void {
    access.setOwnerLock(props.ruleId, !ownerLocked.value);
    touch();
}

function flip(toggle: Toggle): void {
    if (canEdit.value && !(toggle.lockable && locked.value)) {
        toggle.set(!toggle.value);
        touch();
    }
}

// --- Remote batching ---
const pendingCount = computed(() => {
    version.value;
    return access.pendingCount();
});
function saveEdits(): void {
    access.save();
    touch();
}

// --- Conditions ---
const usesGlobal = computed(() => state.value.useGlobal === true);
const conditionsSummary = computed(() => {
    version.value;
    if (usesGlobal.value) {
        return describeConditions(access.globalConditions());
    }
    return describeConditions(state.value.conditions);
});

// --- Timer ---
const HOUR = 3_600_000;
const TIMES: { label: string; ms: number }[] = [
    { label: "15 minutes", ms: HOUR / 4 }, { label: "1 hour", ms: HOUR }, { label: "3 hours", ms: 3 * HOUR },
    { label: "12 hours", ms: 12 * HOUR }, { label: "1 day", ms: 24 * HOUR }, { label: "3 days", ms: 72 * HOUR },
    { label: "1 week", ms: 168 * HOUR }, { label: "30 days", ms: 720 * HOUR },
];
const now = useNow();
const timerLeft = computed(() => {
    version.value; // the rule is changed in place, so its state alone does not tell
    const end = state.value.conditions?.timerEnd;
    return typeof end === "number" ? Math.max(0, end - now.value) : null;
});

function setTimer(event: Event): void {
    const select = event.target as HTMLSelectElement;
    const ms = Number(select.value);
    const next = { ...(state.value.conditions ?? {}) };
    delete next.timerEnd;
    delete next.timerAction;
    if (ms > 0) {
        next.timerEnd = Date.now() + ms;
        next.timerAction = "deactivate";
    }
    access.setConditions(props.ruleId, next);
    // Back to the line that says how it stands
    select.value = "";
    touch();
}

function toggleUseGlobal(): void {
    if (canEdit.value && !locked.value) {
        access.setUseGlobal(props.ruleId, !usesGlobal.value);
        touch();
    }
}

function openConditions(): void {
    if (usesGlobal.value) {
        nav.push({
            component: Conditions,
            title: "Global conditions",
            props: {
                removeLabel: "Switch off",
                hideTimer: true,
                get: () => access.globalConditions(),
                set: (c: unknown) => access.setGlobalConditions(c as never),
                canEdit: () => access.canEdit(),
            },
        });
    } else {
        nav.push({
            component: Conditions,
            title: `Conditions - ${definition?.name ?? ""}`,
            props: {
                removeLabel: "Switch off and clear",
                hideTimer: true,
                get: () => access.state(props.ruleId).conditions ?? {},
                set: (c: unknown) => access.setConditions(props.ruleId, c as never),
                canEdit: () => canEdit.value,
            },
        });
    }
}

// --- Custom settings ---
function settingValue(setting: AnySetting): unknown {
    return state.value.settings[setting.name] ?? setting.default;
}

function settingActive(setting: AnySetting): boolean {
    version.value;
    return canEdit.value && (setting.active?.() ?? true);
}

function setSetting(setting: AnySetting, value: unknown): void {
    access.setSetting(props.ruleId, setting.name, value);
    touch();
}

function pickMembers(setting: AnySetting): void {
    void picker.pickMembers({
        title: setting.label,
        initial: membersValue(settingValue(setting)),
    }).then((members) => {
        if (members !== null) {
            setSetting(setting, members);
        }
    });
}
</script>

<template>
    <p v-if="dead" class="text-fg-dim">They are no longer in this room.</p>
    <div v-else-if="definition" class="flex max-w-3xl flex-col gap-4">
        <p class="text-sm text-fg-dim">{{ describeRule(definition, person) }}</p>

        <div v-if="pendingCount > 0 && !beside" class="flex items-center gap-3 rounded-lg bg-surface px-3 py-2" style="border: 1px solid var(--bcs-border);">
            <span class="min-w-0 flex-1 text-sm font-semibold" style="color: var(--bcs-notice);">{{ pendingCount }} unsaved change{{ pendingCount === 1 ? "" : "s" }}</span>
            <button
                class="rounded-lg px-4 py-1.5 font-semibold"
                style="background: var(--bcs-fill); color: var(--bcs-on-accent);"
                title="Send every pending change in one batch - discard from the rules list"
                @click="saveEdits()"
            >Save</button>
        </div>

        <p v-if="missing" class="rounded-lg px-3 py-2 text-sm" style="background: color-mix(in srgb, var(--bcs-notice) 12%, transparent); color: var(--bcs-notice);">
            This rule does nothing yet. {{ missing }}
        </p>

        <!-- Status banners -->
        <p v-if="collarLocked" class="rounded-lg px-3 py-2 text-sm" style="background: color-mix(in srgb, var(--bcs-danger) 12%, transparent); color: var(--bcs-danger);">
            Held by an eternal collar. It is always on until the owner releases them in the game.
        </p>
        <p v-else-if="betHeld" class="rounded-lg px-3 py-2 text-sm" style="background: color-mix(in srgb, var(--bcs-accent) 14%, transparent); color: var(--bcs-accent-fg);">
            You lost this rule in a bet. It is always in effect until that is over.
        </p>
        <p v-else-if="bcxStatus === 'inEffect'" class="rounded-lg px-3 py-2 text-sm" style="background: color-mix(in srgb, var(--bcs-notice) 12%, transparent); color: var(--bcs-notice);">
            {{ state.active
                ? "BCX handles this one, so it waits here. Switch it off in BCX to use this one."
                : "BCX has this rule on already." }}
        </p>
        <p v-else-if="bcxStatus === 'active'" class="rounded-lg px-3 py-2 text-sm" style="background: color-mix(in srgb, var(--bcs-notice) 12%, transparent); color: var(--bcs-notice);">
            BCX has this rule on, but it is not in effect there right now.
        </p>
        <p v-else-if="bcxStatus === 'both'" class="rounded-lg px-3 py-2 text-sm" style="background: color-mix(in srgb, var(--bcs-notice) 12%, transparent); color: var(--bcs-notice);">
            BCX has this rule on too. Both are in effect.
        </p>

        <p v-if="ownerLocked && !isOwner" class="rounded-lg px-3 py-2 text-sm" style="background: color-mix(in srgb, var(--bcs-notice) 12%, transparent); color: var(--bcs-notice);">
            Owner only: nobody but {{ local ? "your" : "their" }} owner can change this rule.
        </p>

        <!-- Active, enforced, logged, announced -->
        <section class="grid grid-cols-2 gap-2">
            <label
                v-for="toggle in toggles"
                :key="toggle.label"
                class="bcs-box flex cursor-pointer flex-col gap-0.5 rounded-lg px-2.5 py-2"
                :class="[toggle.value && toggle.label === 'Active' ? 'bcs-lit-on' : '', { 'opacity-50': !canEdit || (toggle.lockable && locked), 'col-span-2': toggles.length === 1 }]"
            >
                <span class="flex items-center justify-between gap-2">
                    <span class="font-semibold">{{ toggle.label }}</span>
                    <SwitchBox
                        role="switch"
                        :on="toggle.value"
                        :disabled="!canEdit || (toggle.lockable && locked)"
                        @flip="flip(toggle)"
                    />
                </span>
                <small class="text-fg-dim" style="font-size: 13px; line-height: 1.35;">{{ toggle.note }}</small>
            </label>
        </section>
        <label v-if="isOwner" class="-mt-2 flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2" style="border: 1px solid var(--bcs-owner);">
            <span class="min-w-0 flex-1">
                <span class="block font-semibold" style="color: var(--bcs-owner);">Owner only</span>
                <small class="block text-fg-dim" style="font-size: 13px;">Nobody but you can change this rule</small>
            </span>
            <SwitchBox role="switch" :on="ownerLocked" @flip="flipOwnerLock()" />
        </label>
        <p v-if="state.active && state.addedBy" class="-mt-2 px-1 text-sm text-fg-dim">
            Set by {{ state.addedBy.name }} (#{{ state.addedBy.member }})
        </p>

        <!-- The rule's own options -->
        <section v-if="definition.settings && definition.settings.length > 0" class="flex flex-col gap-1">
            <h3 class="text-base font-semibold">Options</h3>
            <SettingRow
                v-for="setting in definition.settings"
                :key="setting.name"
                class="px-1!"
                :setting="setting"
                :value="settingValue(setting)"
                :disabled="!settingActive(setting)"
                @update="setSetting(setting, $event)"
                @pick-members="pickMembers(setting)"
            />
        </section>

        <section v-if="exception" class="flex flex-col gap-1">
            <h3 class="text-base font-semibold">In charge of {{ you }}</h3>
            <p class="px-1 text-fg-dim">{{ exception }}</p>
        </section>

        <!-- When it counts -->
        <section class="flex flex-col gap-3" :class="{ 'opacity-50': !canEdit || locked }">
            <h3 class="text-base font-semibold">When it is in effect</h3>
            <label v-if="state.active" class="flex flex-wrap items-center gap-3 px-1">
                <span class="min-w-0 flex-1">
                    <span class="block">Timer</span>
                    <small class="block text-fg-dim" style="font-size: 13px;">Switches the rule off by itself</small>
                </span>
                <select :disabled="!canEdit || locked" @change="setTimer($event)">
                    <option value="">{{ timerLeft === null ? "No timer" : `${formatDuration(timerLeft)} left` }}</option>
                    <option v-if="timerLeft !== null" value="0">No timer</option>
                    <option v-for="time in TIMES" :key="time.ms" :value="time.ms">{{ time.label }}</option>
                </select>
            </label>
            <label class="flex cursor-pointer items-center gap-3 px-1">
                <span class="min-w-0 flex-1">
                    <span class="block">Use global conditions</span>
                    <small class="block text-fg-dim" style="font-size: 13px;">One set of conditions for all rules. Off, this rule has its own.</small>
                </span>
                <SwitchBox
                    role="switch"
                    :on="usesGlobal"
                    :disabled="!canEdit || locked"
                    @flip="toggleUseGlobal()"
                />
            </label>
            <div class="flex items-center gap-3 px-1">
                <span class="min-w-0 flex-1 text-sm text-fg-dim">{{ conditionsSummary }}</span>
                <button
                    class="shrink-0 rounded-lg bg-surface px-3 py-1.5 hover:bg-surface-hover disabled:opacity-50"
                    style="border: 1px solid var(--bcs-border);"
                    :disabled="locked"
                    title="Which rooms, with whom, and at what time of day"
                    @click="openConditions()"
                >{{ usesGlobal ? "Global conditions" : "Conditions" }}</button>
            </div>
        </section>
    </div>
    <p v-else class="text-fg-dim">Unknown rule.</p>
</template>
