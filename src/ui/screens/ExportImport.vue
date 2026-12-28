<script setup lang="ts">
import { computed, inject, ref } from "vue";
import { NAV_KEY } from "@/ui/nav";
import { useBcsVersion } from "@/ui/composables";
import OutfitFiles from "@/ui/components/OutfitFiles.vue";
import Migration from "@/ui/screens/Migration.vue";
import { copyExportCode, decodeExport, encodeExport } from "@/utils/ExportImport";
import { jsonClone } from "@/utils/BCUtils";
import type Core from "@/modules/Core";
import type Curses from "@/modules/Curses";
import type Relationships from "@/modules/Relationships";
import type Rules from "@/modules/Rules";

const nav = inject(NAV_KEY)!;
const { version, touch, core } = useBcsVersion();

const coreModule = core.ModuleManager.getModule<Core>("core")!;
const rules = core.ModuleManager.getModule<Rules>("rules");
const curses = core.ModuleManager.getModule<Curses>("curses");
const relationships = core.ModuleManager.getModule<Relationships>("relationships");

interface Section {
    key: string;
    label: string;
    unit: string;
    info: string;
    canExport: boolean;
    canImport: boolean;
    doExport: () => void;
    doImport: (code: string) => number;
}

function importAll(code: string): number {
    const payload = decodeExport(code, "all");
    if (typeof payload !== "object" || payload === null) {
        return 0;
    }
    const parts = payload as { rules?: unknown; curses?: unknown; relationships?: unknown; presets?: unknown };
    let applied = 0;
    if (parts.rules !== undefined && rules?.canEdit()) {
        applied += rules.importCode(encodeExport("rules", parts.rules));
    }
    if (parts.curses !== undefined && curses?.canEdit()) {
        applied += curses.importCode(encodeExport("curses", parts.curses));
    }
    if (parts.relationships !== undefined && relationships) {
        applied += relationships.importCode(encodeExport("relationships", parts.relationships));
    }
    return applied + importPresets(parts.presets);
}

/** How many of the presets are there afterwards. */
function importPresets(raw: unknown): number {
    const result = coreModule.addSharedPresets(raw);
    return result.added.length + result.known.length;
}

const sections = computed<Section[]>(() => {
    version.value;
    return [
        {
            key: "rules",
            label: "Rules",
            unit: "rule",
            info: `${rules?.Definitions.length ?? 0} rules`,
            canExport: rules !== undefined,
            canImport: rules?.canEdit() ?? false,
            doExport: () => copyExportCode(rules!.exportCode()),
            doImport: (code) => rules!.importCode(code),
        },
        {
            key: "curses",
            label: "Curses",
            unit: "curse",
            info: `${Object.keys(curses?.Slots ?? {}).length} curses`,
            canExport: curses !== undefined,
            canImport: curses?.canEdit() ?? false,
            doExport: () => copyExportCode(curses!.exportCode()),
            doImport: (code) => curses!.importCode(code),
        },
        {
            key: "presets",
            label: "Saved presets",
            unit: "preset",
            info: `${coreModule.sharedRulePresets().length} of your own. To share a single one: Rules, then All about presets`,
            canExport: coreModule.sharedRulePresets().length > 0,
            canImport: true,
            doExport: () => copyExportCode(encodeExport("presets", coreModule.sharedRulePresets())),
            doImport: (code) => importPresets(decodeExport(code, "presets")),
        },
        {
            key: "relationships",
            label: "Names",
            unit: "custom name",
            info: `${Object.keys(relationships?.Entries ?? {}).length} custom names`,
            canExport: relationships !== undefined,
            canImport: relationships?.canEdit() ?? false,
            doExport: () => copyExportCode(relationships!.exportCode()),
            doImport: (code) => relationships!.importCode(code),
        },
        {
            key: "all",
            label: "Everything",
            unit: "item",
            info: "All of the above in one code",
            canExport: rules !== undefined && curses !== undefined && relationships !== undefined,
            canImport: (rules?.canEdit() ?? false) && (curses?.canEdit() ?? false) && (relationships?.canEdit() ?? false),
            doExport: () => copyExportCode(encodeExport("all", {
                rules: rules!.exportPayload(),
                curses: jsonClone(curses!.Data.slots),
                relationships: jsonClone(relationships!.Data.entries),
                presets: coreModule.sharedRulePresets(),
            })),
            doImport: (code) => importAll(code),
        },
    ];
});

/** Which section's import field is open, its draft and the last result. */
const importOpen = ref<string | null>(null);
const importDraft = ref("");
const importResult = ref<string | null>(null);

function toggleImport(key: string): void {
    importOpen.value = importOpen.value === key ? null : key;
    importDraft.value = "";
    importResult.value = null;
}

function applyImport(section: Section): void {
    const code = importDraft.value.trim();
    if (code.length === 0) {
        return;
    }
    const applied = section.doImport(code);
    importResult.value = applied > 0
        ? `Imported ${applied} ${section.unit}${applied === 1 ? "" : "s"}.`
        : "That code could not be read.";
    importDraft.value = "";
    touch();
}

const exported = ref<string | null>(null);
function runExport(section: Section): void {
    section.doExport();
    exported.value = section.key;
}

const bcxInstalled = computed(() => core.SDK.bcxInstalled());
function openMigration(): void {
    nav.push({ component: Migration, title: "Bring over from BCX" });
}
</script>

<template>
    <div class="flex max-w-3xl flex-col">
        <p class="pb-3 text-fg-dim">
            Export copies a code you can keep or give to someone. Import takes such a code.
        </p>
        <div
            v-for="section in sections"
            :key="section.key"
            class="px-1 py-3"
            style="border-top: 1px solid var(--bcs-border);"
        >
            <div class="flex items-center gap-3">
                <span class="min-w-0 flex-1">
                    <span class="block font-semibold">{{ section.label }}</span>
                    <span class="block text-sm text-fg-dim">{{ section.info }}</span>
                </span>
                <button
                    class="rounded-lg bg-bg px-4 py-1.5 hover:bg-surface-hover disabled:opacity-50"
                    style="border: 1px solid var(--bcs-border);"
                    :disabled="!section.canExport"
                    :title="`Copy your ${section.label.toLocaleLowerCase()} as a shareable code`"
                    @click="runExport(section)"
                >{{ exported === section.key ? "Copied!" : "Export" }}</button>
                <button
                    class="rounded-lg bg-bg px-4 py-1.5 hover:bg-surface-hover disabled:opacity-50"
                    style="border: 1px solid var(--bcs-border);"
                    :disabled="!section.canImport"
                    :title="section.canImport ? 'Apply a pasted code' : 'You may not change these'"
                    @click="toggleImport(section.key)"
                >Import</button>
            </div>
            <div v-if="importOpen === section.key" class="flex items-center gap-2 pt-2">
                <input
                    v-model="importDraft"
                    type="text" class="flex-1"
                    placeholder="Paste a code from BCS"
                    @keydown.enter.prevent="applyImport(section)"
                >
                <button
                    class="rounded-lg px-4 py-1.5 font-semibold"
                    style="background: var(--bcs-fill); color: var(--bcs-on-accent);"
                    @click="applyImport(section)"
                >Apply</button>
            </div>
            <p v-if="importOpen === section.key && importResult" class="pt-1 text-sm text-fg-dim">{{ importResult }}</p>
        </div>

        <div class="flex flex-col gap-2 px-1 py-3" style="border-top: 1px solid var(--bcs-border);">
            <span>
                <span class="block font-semibold">Outfits and restraints</span>
                <span class="block text-sm text-fg-dim">What you saved under Bets. Too big for a code, so it is a file. Backups of BCOM can be loaded as well.</span>
            </span>
            <OutfitFiles />
        </div>

        <div v-if="bcxInstalled" class="flex items-center gap-3 px-1 py-3" style="border-top: 1px solid var(--bcs-border);">
            <span class="min-w-0 flex-1">
                <span class="block font-semibold">Bring over from BCX</span>
                <span class="block text-sm text-fg-dim">Copies your rules and curses. BCX keeps its own.</span>
            </span>
            <button
                class="rounded-lg bg-bg px-4 py-1.5 hover:bg-surface-hover"
                style="border: 1px solid var(--bcs-border);"
                @click="openMigration()"
            >Choose</button>
        </div>
    </div>
</template>
