<script lang="ts">
import { ref as moduleRef } from "vue";
import SwitchBox from "@/ui/components/SwitchBox.vue";

// Kept outside the component, so coming back from a sub page finds the list as it was
const openRule = moduleRef<string | null>(null);
const showAll = moduleRef(false);
</script>

<script setup lang="ts">
import { computed, inject, ref } from "vue";
import { NAV_KEY } from "@/ui/nav";
import { modalConfirm } from "@/gui/Modal";
import { bcsCharacter, isClosed, isDominant, useBcsVersion } from "@/ui/composables";
import DominantNote from "@/ui/components/DominantNote.vue";
import Conditions from "@/ui/screens/Conditions.vue";
import RuleConfig from "@/ui/screens/RuleConfig.vue";
import RulePresets from "@/ui/screens/RulePresets.vue";
import { LocalRuleAccess, RemoteRuleAccess } from "@/system/rules/RuleAccess";
import { RULE_PRESETS, isBehind, presetChanges, resolvePreset } from "@/system/rules/RulePresets";
import { describeInCharge, describeRule } from "@/system/rules/RuleTypes";
import { unfinished } from "@/system/rules/Unfinished";
import type { RulePreset } from "@/system/rules/RulePresets";
import type { RuleDefinition } from "@/system/rules/RuleTypes";
import type Authority from "@/modules/Authority";
import type Core from "@/modules/Core";
import type Rules from "@/modules/Rules";

const props = defineProps<{ member?: number }>();
const nav = inject(NAV_KEY)!;
const { version, touch, core } = useBcsVersion();

const rules = core.ModuleManager.getModule<Rules>("rules")!;
const local = props.member === undefined;
const character = bcsCharacter(props.member);
// Never fall back to local access for a departed remote target
const dead = computed(() => {
    version.value;
    return !local && (character === null || bcsCharacter(props.member) === null);
});
const access = character
    ? new RemoteRuleAccess(rules, core.ModuleManager.getModule<Authority>("authority"), character)
    : new LocalRuleAccess(rules);

const person = character?.Nickname ?? (Player.Nickname || Player.Name);

const canEdit = computed(() => {
    version.value;
    return access.canEdit();
});
const dominant = computed(() => {
    version.value;
    return isDominant(core, props.member);
});
const closed = computed(() => {
    version.value;
    return isClosed(props.member);
});

// --- Presets ---
const preset = computed(() => {
    version.value;
    return access.preset();
});
const presets = computed<RulePreset[]>(() => {
    version.value;
    const own = (core.ModuleManager.getModule<Core>("core")?.OwnRulePresets ?? [])
        .map((raw) => resolvePreset(raw, (id) => rules.getDefinition(id) !== undefined))
        .filter((p): p is RulePreset => p !== null);
    return [...RULE_PRESETS, ...own];
});
const isCurrent = (p: RulePreset): boolean => preset.value?.id === p.id && preset.value.name === p.name;
/** Their BCS is older and put its own version of the preset on, so there is nothing to compare or to undo. */
const behind = computed(() => {
    version.value;
    return isBehind(preset.value, access.oldPresets());
});
const changed = computed(() => {
    version.value;
    return preset.value && !behind.value ? presetChanges(preset.value, (id) => access.state(id)).length : 0;
});

const old = computed(() => {
    version.value;
    return access.presetIsOld();
});
/** Who the preset leaves a way to, whatever it forbids. */
const reachable = computed(() => {
    version.value;
    const id = Object.keys(preset.value?.rules ?? {}).find((r) => rules.getDefinition(r)?.inCharge && isOn(r));
    return id === undefined ? "" : describeInCharge(access.inCharge(id), local);
});

function usePreset(p: RulePreset | null): void {
    if (canEdit.value) {
        linger.value = new Set();
        access.applyPreset(p);
        touch();
    }
}

function openPresets(): void {
    nav.push({ component: RulePresets, title: "Presets", props: { member: props.member } });
}

// --- The list ---
const CATEGORIES = ["Speech", "Social", "Body", "Items", "Sensory", "Rooms", "Protection", "Pet", "Settings", "Other"] as const;
const search = ref("");
/** Rules just switched off stay in sight, so a slip is one click to undo. */
const linger = ref(new Set<string>());

/** On, or held by BCX - either way it applies to them. */
const isOn = (id: string): boolean => access.state(id).active;
const inUse = (id: string): boolean => isOn(id) || access.bcxStatus(id) !== "none";

const activeCount = computed(() => {
    version.value;
    return access.definitions().filter((d) => isOn(d.id)).length;
});
const total = access.definitions().length;

const groups = computed(() => {
    version.value;
    const term = search.value.trim().toLocaleLowerCase();
    return CATEGORIES.map((category) => {
        const all = access.definitions().filter((d) => d.category === category);
        return {
            category,
            on: all.filter((d) => isOn(d.id)).length,
            total: all.length,
            shown: all.filter((d) => (term.length > 0
                ? d.name.toLocaleLowerCase().includes(term) || d.description.toLocaleLowerCase().includes(term)
                : showAll.value || inUse(d.id) || linger.value.has(d.id))),
        };
    }).filter((group) => group.shown.length > 0);
});

function setView(all: boolean): void {
    showAll.value = all;
    linger.value = new Set();
}

/** Only what is out of the ordinary gets a word; a plain active rule just has its switch on. */
function noteFor(id: string): string {
    const state = access.state(id);
    if (state.active && unfinished(rules.getDefinition(id), state.settings) !== null) {
        return "Not filled in";
    }
    if (access.ownerLocked(id)) {
        return "Owner only";
    }
    if (access.collarLocked(id)) {
        return "Eternal";
    }
    if (local && rules.isRuleBetHeld(id)) {
        return "Lost bet";
    }
    if (access.bcxStatus(id) === "inEffect") {
        return "By BCX";
    }
    if (access.bcxStatus(id) === "both") {
        return "Also in BCX";
    }
    if (state.active && !state.enforce) {
        return "Not enforced";
    }
    return local && state.active && !rules.ruleInEffect(id) ? "Not in effect" : "";
}

/** On in both: the viewer can let BCS have them, as far as the BCX of the other lets them. */
const inBoth = computed(() => {
    version.value;
    return local || !core.SDK.bcxInstalled() ? [] : access.definitions().filter((d) =>
        d.bcxEquivalent && isOn(d.id) && ["inEffect", "both"].includes(access.bcxStatus(d.id)));
});
const bcxAnswer = ref("");
async function takeFromBCX(): Promise<void> {
    const twins = inBoth.value.map((d) => d.bcxEquivalent!);
    const api = core.SDK.bcxAPI();
    if (!api || props.member === undefined) {
        return;
    }
    bcxAnswer.value = "Asking their BCX...";
    try {
        await api.sendQuery("conditionUpdateMultiple", { category: "rules", conditions: twins as BCX_Rule[], data: { active: false } }, props.member);
        const now = await api.sendQuery("conditionsGet", "rules", props.member);
        const left = twins.filter((id) => now.conditions[id as BCX_Rule]?.active === true).length;
        bcxAnswer.value = left === 0 ? "Done. They are off in BCX now." : `Their BCX does not let you change ${left} of them.`;
    } catch {
        bcxAnswer.value = "Their BCX did not answer. Try again in a moment.";
    }
}

function fixed(id: string): boolean {
    return !canEdit.value || (closed.value && !isOn(id)) || access.collarLocked(id) || (access.ownerLocked(id) && !access.isOwner())
        || (local && rules.isRuleBetHeld(id));
}

function flip(definition: RuleDefinition): void {
    const on = !isOn(definition.id);
    if (on) {
        // A rule that is on should do something: "not enforced" is a choice made in its options
        access.setEnforce(definition.id, true);
        if (unfinished(definition, access.state(definition.id).settings) !== null) {
            openRule.value = definition.id;
        }
    } else {
        linger.value = new Set([...linger.value, definition.id]);
    }
    access.setActive(definition.id, on);
    touch();
}

// --- For the owner: keep the rules that are on to themselves ---
const lockable = computed(() => {
    version.value;
    return access.definitions().filter((d) => isOn(d.id) && !access.ownerLocked(d.id));
});
const lockedByMe = computed(() => {
    version.value;
    return access.definitions().filter((d) => access.ownerLocked(d.id));
});
function lockRules(list: RuleDefinition[], locked: boolean): void {
    for (const definition of list) {
        access.setOwnerLock(definition.id, locked);
    }
    touch();
}

// --- Everything off at once ---
const removable = computed(() => {
    version.value;
    return access.definitions().filter((d) => isOn(d.id) && !fixed(d.id));
});
async function allOff(): Promise<void> {
    const ids = removable.value.map((d) => d.id);
    const text = ids.length === 1 ? "Switch the one active rule off? Its settings are kept." : `Switch all ${ids.length} rules off? Their settings are kept.`;
    if (await modalConfirm(text)) {
        const alone = pendingCount.value === 0;
        linger.value = new Set([...linger.value, ...ids]);
        ids.forEach((id) => access.setActive(id, false));
        // They said yes already; only changes they were still working on wait for "Send"
        if (alone) {
            send();
        }
        touch();
    }
}

/** Has conditions or a timer of its own, or follows the shared ones. */
function limited(id: string): boolean {
    const state = access.state(id);
    return state.active && Object.keys((state.useGlobal ? access.globalConditions() : state.conditions) ?? {}).length > 0;
}

const opened = computed(() => (openRule.value === null ? undefined : rules.getDefinition(openRule.value)));

function openGlobalConditions(): void {
    nav.push({
        component: Conditions,
        title: "Global conditions",
        props: {
            removeLabel: "Deactivate",
            hideTimer: true,
            get: () => access.globalConditions(),
            set: (c: unknown) => access.setGlobalConditions(c as never),
            canEdit: () => access.canEdit(),
        },
    });
}

// --- Changes for someone else are sent together ---
const pendingCount = computed(() => {
    version.value;
    return access.pendingCount();
});
function send(): void {
    access.save();
    touch();
}
function discard(): void {
    access.discard();
    touch();
}
</script>

<template>
    <p v-if="dead" class="text-fg-dim">They are no longer in this room.</p>
    <div v-else class="@container flex h-full flex-col gap-3">
        <div class="grid shrink-0 grid-cols-2 gap-2 @2xl:grid-cols-4" role="group" aria-label="Presets">
            <button
                v-for="p in presets"
                :key="`${p.id}:${p.name}`"
                class="bcs-box min-w-0 rounded-md px-3 py-1.5 text-left disabled:opacity-50"
                :style="isCurrent(p)
                    ? 'background: var(--bcs-fill); border: 1px solid transparent; background-origin: border-box; color: var(--bcs-on-accent);'
                    : ''"
                :aria-pressed="isCurrent(p)"
                :title="p.description"
                :disabled="!canEdit || closed"
                @click="isCurrent(p) ? openPresets() : usePreset(p)"
            >
                <span class="block font-semibold break-words">{{ p.name }}</span>
                <small class="block" :class="isCurrent(p) ? '' : 'text-fg-dim'" style="font-size: 13px;">{{ p.tagline }}</small>
            </button>
            <button class="min-w-0 rounded-md px-3 py-1.5 text-left hover:bg-surface-hover" style="border: 1px dashed var(--bcs-border);" @click="openPresets()">
                <span class="block font-semibold break-words">All about presets</span>
                <small class="block text-fg-dim" style="font-size: 13px;">Compare, or save your own</small>
            </button>
        </div>

        <div class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2">
            <h2 class="text-lg font-semibold">{{ preset ? preset.name : "No preset" }}{{ old || behind ? ", from an older version" : changed > 0 ? `, ${changed} change${changed === 1 ? "" : "s"}` : "" }}</h2>
            <span class="text-fg-dim">{{ activeCount }} of {{ total }} rules on</span>
            <button
                v-if="(old || changed > 0) && canEdit"
                class="rounded-md bg-surface px-3 py-1 hover:bg-surface-hover"
                style="border: 1px solid var(--bcs-border);"
                :title="old ? preset?.description : undefined"
                @click="usePreset(preset)"
            >{{ old ? "Put the new version on" : "Undo the changes" }}</button>
            <span class="flex-1"></span>
            <button v-if="removable.length > 0" class="text-fg-dim underline underline-offset-2 hover:text-fg" @click="allOff()">Switch all off</button>
            <button class="text-fg-dim underline underline-offset-2 hover:text-fg" title="Which rooms, with whom, and at what time of day the rules are in effect" @click="openGlobalConditions()">Global conditions</button>
            <input v-model="search" type="text" class="w-40" placeholder="Find a rule" aria-label="Find a rule">
            <span class="inline-flex overflow-hidden rounded-md" style="border: 1px solid var(--bcs-border);" role="group" aria-label="Which rules to show">
                <button class="px-3 py-1" :class="showAll ? 'text-fg-dim' : 'bg-surface-hover font-semibold'" :aria-pressed="!showAll" @click="setView(false)">Active</button>
                <button class="px-3 py-1" :class="showAll ? 'bg-surface-hover font-semibold' : 'text-fg-dim'" :aria-pressed="showAll" @click="setView(true)">All rules</button>
            </span>
        </div>

        <p v-if="behind" class="shrink-0 text-fg-dim">Their BCS is not up to date ({{ access.oldPresets() }}), so this is the old, milder version of the preset.</p>
        <p v-if="reachable" class="shrink-0 text-fg-dim" :title="`The rules never cut ${local ? 'you' : 'them'} off from whoever is in charge`">In charge: {{ reachable }}</p>

        <div v-if="access.isOwner() && (lockable.length > 0 || lockedByMe.length > 0)" class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1" style="color: var(--bcs-owner);">
            <span>{{ lockedByMe.length === 0 ? "Others with permission can change these rules too" : `${lockedByMe.length} rule${lockedByMe.length === 1 ? "" : "s"} only you can change` }}</span>
            <button v-if="lockable.length > 0" class="underline underline-offset-2" title="Nobody but you can change the rules that are on now" @click="lockRules(lockable, true)">Lock all active rules, so only I can change them</button>
            <button v-if="lockedByMe.length > 0" class="underline underline-offset-2" @click="lockRules(lockedByMe, false)">Unlock all</button>
        </div>

        <div v-if="canEdit && (inBoth.length > 0 || bcxAnswer)" class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 text-fg-dim">
            <span v-if="inBoth.length > 0">{{ inBoth.length === 1 ? "One of these rules is" : `${inBoth.length} of these rules are` }} on in their BCX too.</span>
            <button v-if="inBoth.length > 0" class="underline underline-offset-2 hover:text-fg" title="Switches these rules off in their BCX, so only BCS handles them" @click="takeFromBCX()">Switch off in BCX</button>
            <span v-if="bcxAnswer" role="status">{{ bcxAnswer }}</span>
        </div>

        <div v-if="pendingCount > 0" class="flex shrink-0 items-center gap-3 rounded-md bg-surface px-3 py-2">
            <span class="min-w-0 flex-1">{{ pendingCount }} change{{ pendingCount === 1 ? "" : "s" }} not sent yet</span>
            <button class="rounded-md px-4 py-1.5 font-semibold" style="background: var(--bcs-fill); color: var(--bcs-on-accent);" @click="send()">Send</button>
            <button class="rounded-md px-3 py-1.5 hover:bg-surface-hover" style="border: 1px solid var(--bcs-border);" @click="discard()">Undo</button>
        </div>

        <div class="flex min-h-80 flex-1 gap-6">
            <div class="min-w-0 flex-1 overflow-y-auto pr-2" :class="{ 'hidden @3xl:block': opened }">
                <DominantNote v-if="dominant" class="pb-3" what="Rules" :local="local" :closed="closed" />
                <p v-if="groups.length === 0" class="text-fg-dim">
                    {{ search.trim() ? "No rule with that name." : `No rules are on.${canEdit && !closed ? " Pick a preset above, or open All rules." : ""}` }}
                </p>
                <p v-if="groups.length === 0 && !search.trim() && local" class="pt-2 text-fg-dim">
                    New here? The Help button at the top answers the most common questions.
                </p>
                <div style="columns: 270px; column-gap: 30px;">
                    <section v-for="group in groups" :key="group.category" class="mb-5" style="break-inside: avoid;">
                        <h3 class="flex items-baseline justify-between pb-1 text-base font-semibold" style="border-bottom: 1px solid; border-image: linear-gradient(90deg, var(--bcs-accent-hover), var(--bcs-border) 45%) 1;">
                            {{ group.category }}
                            <small class="text-fg-dim" style="font: 13px system-ui, sans-serif;">{{ group.on }} of {{ group.total }}</small>
                        </h3>
                        <div
                            v-for="definition in group.shown"
                            :key="definition.id"
                            class="flex min-h-9 items-center gap-2.5 rounded px-1 hover:bg-surface"
                            :style="openRule === definition.id ? 'background: var(--bcs-surface);' : ''"
                        >
                            <button
                                class="min-w-0 flex-1 py-1 text-left"
                                :class="{ 'text-fg-dim': !inUse(definition.id) }"
                                :title="`${describeRule(definition, person)}\n\nClick for the options`"
                                @click="openRule = openRule === definition.id ? null : definition.id"
                            >{{ definition.name }}</button>
                            <small v-if="noteFor(definition.id)" class="shrink-0 text-accent" :style="`font-size: 12px;${noteFor(definition.id) === 'Owner only' ? ' color: var(--bcs-owner);' : ''}`">{{ noteFor(definition.id) }}</small>
                            <small v-if="limited(definition.id)" class="shrink-0 text-fg-dim" title="Has conditions or a timer. Click the rule to see them.">&#9201;</small>
                            <SwitchBox
                                role="switch"
                                :aria-label="definition.name"
                                :on="isOn(definition.id)"
                                :disabled="fixed(definition.id)"
                                @flip="flip(definition)"
                            />
                        </div>
                    </section>
                </div>
            </div>

            <aside v-if="opened" class="flex w-full min-w-0 flex-col gap-3 overflow-y-auto @3xl:w-96 @3xl:shrink-0 @3xl:border-l @3xl:pl-5" style="border-color: var(--bcs-border); border-left-style: solid;">
                <div class="flex items-start gap-3">
                    <h2 class="min-w-0 flex-1 text-lg font-semibold">{{ opened.name }}</h2>
                    <button class="rounded-md bg-surface px-3 py-1 hover:bg-surface-hover" style="border: 1px solid var(--bcs-border);" @click="openRule = null">Close</button>
                </div>
                <RuleConfig :key="opened.id" :rule-id="opened.id" :member="member" beside @changed="touch()" />
            </aside>
        </div>
    </div>
</template>
