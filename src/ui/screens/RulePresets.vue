<script setup lang="ts">
import { computed, ref } from "vue";
import { bcsCharacter, useBcsVersion } from "@/ui/composables";
import { LocalRuleAccess, RemoteRuleAccess } from "@/system/rules/RuleAccess";
import { MAX_OWN_PRESETS, RULE_PRESETS, presetChanges, resolvePreset, snapshotPreset } from "@/system/rules/RulePresets";
import { MemberNumberToName } from "@/utils/Messaging";
import type { RulePreset } from "@/system/rules/RulePresets";
import type Authority from "@/modules/Authority";
import type Core from "@/modules/Core";
import type Rules from "@/modules/Rules";

const props = defineProps<{ member?: number }>();
const { version, touch, core } = useBcsVersion();

const rules = core.ModuleManager.getModule<Rules>("rules")!;
const coreModule = core.ModuleManager.getModule<Core>("core")!;
const character = bcsCharacter(props.member);
// Never fall back to local access for a departed remote target
const dead = computed(() => {
    version.value;
    return props.member !== undefined && (character === null || bcsCharacter(props.member) === null);
});
const access = character
    ? new RemoteRuleAccess(rules, core.ModuleManager.getModule<Authority>("authority"), character)
    : new LocalRuleAccess(rules);

const canEdit = computed(() => {
    version.value;
    return access.canEdit();
});
const active = computed(() => {
    version.value;
    return access.preset();
});
const activeRules = computed(() => {
    version.value;
    return access.definitions().filter((d) => access.state(d.id).active).length;
});

/** Saved presets live in the saver's own BCS, so they work on everyone they control. */
const own = computed<RulePreset[]>(() => {
    version.value;
    return coreModule.OwnRulePresets
        .map((raw) => resolvePreset(raw, (id) => rules.getDefinition(id) !== undefined))
        .filter((preset): preset is RulePreset => preset !== null);
});
const cards = computed(() => [...RULE_PRESETS, ...own.value]);

function isActive(preset: RulePreset): boolean {
    return active.value?.id === preset.id && active.value.name === preset.name;
}

function changes(preset: RulePreset): number {
    version.value;
    return presetChanges(preset, (id) => access.state(id)).length;
}

function ruleNames(preset: RulePreset): string[] {
    return Object.keys(preset.rules).map((id) => rules.getDefinition(id)?.name ?? id);
}

const open = ref<string | null>(null);
const name = ref("");

function apply(preset: RulePreset | null): void {
    if (canEdit.value) {
        access.applyPreset(preset);
        touch();
    }
}

function save(): void {
    coreModule.saveOwnRulePreset(snapshotPreset(name.value, access.definitions(), (id) => access.state(id)));
    name.value = "";
    touch();
}

function remove(preset: RulePreset): void {
    coreModule.deleteOwnRulePreset(preset.name);
    touch();
}
</script>

<template>
    <p v-if="dead" class="text-fg-dim">They are no longer in this room.</p>
    <div v-else class="@container flex flex-col gap-3">
        <p class="max-w-3xl text-fg-dim">
            One click switches a whole set of rules on{{ props.member === undefined ? "" : ` for ${MemberNumberToName(props.member)}` }}.
            Every rule can still be changed afterwards. A new preset replaces the old one, and rules that were on before come back when it ends. The first ones are mild, the last ones are harsh.
        </p>
        <p v-if="!canEdit" class="text-fg-dim">You may look, but not change anything here.</p>

        <div class="grid items-start gap-3 @2xl:grid-cols-2">
        <div
            v-for="preset in cards"
            :key="`${preset.id}:${preset.name}`"
            class="bcs-box flex flex-col gap-2 rounded-lg p-4"
            :class="{ 'bcs-lit-on': isActive(preset) }"
        >
            <div class="flex items-center gap-3">
                <span class="min-w-0 flex-1 truncate font-semibold">{{ preset.name }}</span>
                <span v-if="isActive(preset)" class="text-sm text-fg-dim">
                    {{ changes(preset) === 0 ? "On" : `On, ${changes(preset)} change${changes(preset) === 1 ? "" : "s"}` }}
                </span>
                <button
                    v-if="!isActive(preset) || changes(preset) > 0"
                    class="rounded-lg px-4 py-1.5 font-semibold disabled:opacity-50"
                    style="background: var(--bcs-fill); color: var(--bcs-on-accent);"
                    :disabled="!canEdit"
                    @click="apply(preset)"
                >{{ isActive(preset) ? "Undo the changes" : "Use" }}</button>
                <button
                    v-if="isActive(preset)"
                    class="rounded-lg bg-bg px-4 py-1.5 hover:bg-surface-hover disabled:opacity-50"
                    style="border: 1px solid var(--bcs-border);"
                    :disabled="!canEdit"
                    @click="apply(null)"
                >Switch off</button>
            </div>
            <p v-if="preset.description" class="text-sm text-fg-dim">{{ preset.description }}</p>
            <div class="flex flex-wrap gap-x-4 text-sm">
                <button class="text-accent" @click="open = open === preset.name ? null : preset.name">
                    {{ open === preset.name ? "Hide the rules" : `Show the ${ruleNames(preset).length} rules` }}
                </button>
                <span
                    v-if="preset.id !== 'own' || member === undefined" class="text-fg-dim"
                    title="Works without BCS too, for everyone who may change the rules. !bcs off ends it."
                >Whisper: !bcs {{ preset.id === "own" ? preset.name.toLocaleLowerCase() : preset.id }}</span>
                <button v-if="preset.id === 'own'" class="text-fg-dim" @click="remove(preset)">Delete</button>
            </div>
            <p v-if="open === preset.name" class="text-sm">{{ ruleNames(preset).join(" · ") }}</p>
        </div>
        </div>

        <div class="flex flex-wrap items-center gap-2 rounded-lg p-4" style="border: 1px dashed var(--bcs-border);">
            <input v-model="name" class="min-w-0 flex-1" maxlength="40" placeholder="Name of your own preset">
            <button
                class="rounded-lg bg-surface px-4 py-1.5 hover:bg-surface-hover disabled:opacity-50"
                style="border: 1px solid var(--bcs-border);"
                :disabled="name.trim() === '' || activeRules === 0 || own.length >= MAX_OWN_PRESETS"
                @click="save()"
            >Save the {{ activeRules }} active rules</button>
        </div>
    </div>
</template>
