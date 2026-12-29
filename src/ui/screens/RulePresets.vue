<script setup lang="ts">
import { computed, ref } from "vue";
import { bcsCharacter, isClosed, isDominant, useBcsVersion } from "@/ui/composables";
import DominantNote from "@/ui/components/DominantNote.vue";
import { LocalRuleAccess, RemoteRuleAccess } from "@/system/rules/RuleAccess";
import { MAX_OWN_PRESETS, RULE_PRESETS, isBehind, presetChanges, resolvePreset, snapshotPreset } from "@/system/rules/RulePresets";
import { codeKind, copyExportCode, decodeExport, encodeExport } from "@/utils/ExportImport";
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
const dominant = computed(() => {
    version.value;
    return isDominant(core, props.member);
});
const closed = computed(() => {
    version.value;
    return isClosed(props.member);
});
const active = computed(() => {
    version.value;
    return access.preset();
});
const old = computed(() => {
    version.value;
    return access.presetIsOld();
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

/** What their BCS is too old for */
const theirs = computed(() => {
    version.value;
    return access.oldPresets();
});

function changes(preset: RulePreset): number {
    version.value;
    return isBehind(preset, access.oldPresets()) ? 0 : presetChanges(preset, (id) => access.state(id)).length;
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

const copied = ref<string | null>(null);
function copyCode(preset: RulePreset): void {
    copyExportCode(encodeExport("presets", coreModule.sharedRulePresets(preset.name)));
    copied.value = preset.name;
}

const code = ref("");
const said = ref("");
function add(): void {
    if (code.value.trim() === "") {
        return;
    }
    const kind = codeKind(code.value);
    const { added, known, leftOut, noRoom } = coreModule.addSharedPresets(decodeExport(code.value, "presets"));
    said.value = [
        ...(added.length > 0 ? [`Added ${added.map((p) => `"${p.name}"`).join(", ")}. Nothing is switched on yet.`] : []),
        ...(leftOut > 0 ? [`${leftOut} rule${leftOut === 1 ? " is" : "s are"} left out: they come from a newer BCS than yours.`] : []),
        ...(known.length > 0 ? [`You have ${known.map((p) => `"${p.name}"`).join(", ")} already.`] : []),
        ...(noRoom > 0 ? [`You can keep ${MAX_OWN_PRESETS} presets of your own. Delete one first.`] : []),
    ].join(" ") || (kind !== null && kind !== "presets"
        ? `This is a code for ${kind}. It goes in on Home, under Export and import.`
        : "That code could not be read. Copy all of it, from BCS1 to the end.");
    if (added.length + known.length > 0) {
        code.value = "";
        open.value = (added[0] ?? known[0])!.name;
    }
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
            Every rule can still be changed afterwards. Whoever puts a preset on somebody else can always reach them, for as long as it is on. A new preset replaces the old one, and rules that were on before come back when it ends. The first ones are mild, the last ones are harsh.
        </p>
        <p v-if="!canEdit" class="text-fg-dim">You may look, but not change anything here.</p>
        <DominantNote v-if="dominant" what="Rules" :local="props.member === undefined" :closed="closed" />
        <p v-if="theirs !== null">Their BCS is not up to date ({{ theirs }}). Until it is, they get the older and milder versions of these presets.</p>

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
                    {{ old || isBehind(preset, theirs) ? "On, from an older version" : changes(preset) === 0 ? "On" : `On, ${changes(preset)} change${changes(preset) === 1 ? "" : "s"}` }}
                </span>
                <button
                    v-if="!isActive(preset) || old || changes(preset) > 0"
                    class="rounded-lg px-4 py-1.5 font-semibold disabled:opacity-50"
                    style="background: var(--bcs-fill); color: var(--bcs-on-accent);"
                    :disabled="!canEdit || closed"
                    @click="apply(preset)"
                >{{ !isActive(preset) ? "Use" : old ? "Put the new version on" : "Undo the changes" }}</button>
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
                <button
                    v-if="preset.id === 'own'" class="text-accent"
                    title="Copies a code that puts this preset into somebody else's BCS. Lists of people in it stay out."
                    @click="copyCode(preset)"
                >{{ copied === preset.name ? "Copied!" : "Copy as a code" }}</button>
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
        <div class="flex flex-col gap-2 rounded-lg p-4" style="border: 1px dashed var(--bcs-border);">
            <div class="flex flex-wrap items-center gap-2">
                <input
                    v-model="code" class="min-w-0 flex-1" maxlength="30000" placeholder="Got a preset from somebody? Paste the code here"
                    aria-label="Code of a preset" @keydown.enter.prevent="add()"
                >
                <button
                    class="rounded-lg bg-surface px-4 py-1.5 hover:bg-surface-hover disabled:opacity-50"
                    style="border: 1px solid var(--bcs-border);"
                    :disabled="code.trim() === ''"
                    @click="add()"
                >Add to your presets</button>
            </div>
            <p v-if="said" class="text-sm" role="status">{{ said }}</p>
        </div>
    </div>
</template>
