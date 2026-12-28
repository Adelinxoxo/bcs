<script setup lang="ts">
import { computed, ref } from "vue";
import { useBcsVersion } from "@/ui/composables";
import { saveAsFile } from "@/utils/ExportImport";
import { listed } from "@/system/bets/Cover";
import { MAX_FILE_SIZE, outfitsToFile } from "@/system/bets/OutfitFile";
import type Bets from "@/modules/Bets";

/** All saved outfits as a file to keep, and back from one. */
const { version, touch, core } = useBcsVersion();
const bets = core.ModuleManager.getModule<Bets>("bets")!;
const count = computed(() => {
    version.value;
    return bets.Sets.length;
});
const note = ref("");
const picker = ref<HTMLInputElement | null>(null);

function save(): void {
    const day = new Date();
    const date = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
    const name = `BCS outfits ${date}.json`;
    note.value = saveAsFile(name, outfitsToFile(bets.Sets)) ? `Saved as "${name}" where your downloads go. Keep it somewhere safe.` : "Your browser does not let BCS save a file.";
}
async function load(event: Event): Promise<void> {
    const field = event.target as HTMLInputElement;
    const file = field.files?.[0];
    if (!file) {
        return;
    }
    const result = file.size > MAX_FILE_SIZE ? null : bets.addOutfits(await file.text().catch(() => ""));
    // So the same file can be picked again
    field.value = "";
    note.value = !result ? "There are no outfits in that file. BCS reads its own files and backups of BCOM." : [
        `${result.added.length === 0 ? "Nothing new" : result.added.length} added.`,
        result.known > 0 ? `${result.known} ${result.known === 1 ? "was" : "were"} there already.` : "",
        result.broken > 0 ? `${result.broken} could not be read.` : "",
        result.noRoom.length > 0 ? `There was no room for ${listed(result.noRoom)}. Keep the file: you can load it again after deleting some.` : "",
    ].filter((part) => part !== "").join(" ");
    touch();
}
const BUTTON = "rounded-md bg-surface px-3 py-1 hover:bg-surface-hover disabled:opacity-50";
</script>

<template>
    <div class="flex flex-col gap-2">
        <div class="flex flex-wrap items-center gap-2">
            <button :class="BUTTON" style="border: 1px solid var(--bcs-border);" :disabled="count === 0" @click="save()">Save all as a file</button>
            <button :class="BUTTON" style="border: 1px solid var(--bcs-border);" @click="picker?.click()">Load from a file</button>
            <input ref="picker" type="file" accept=".json,.txt,application/json,text/plain" class="hidden" aria-label="File with outfits" @change="load($event)">
        </div>
        <p v-if="note" role="status" class="text-sm">{{ note }}</p>
    </div>
</template>
