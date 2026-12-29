<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import { useBcsVersion } from "@/ui/composables";
import { copyText } from "@/utils/ExportImport";
import type Reports from "@/modules/Reports";
import type { PlayerReport } from "@/modules/Reports";

/** Only on the account that gets the reports. Everything in them was written by somebody else: it is shown as plain text. */
const { version, core } = useBcsVersion();
const reports = core.ModuleManager.getModule<Reports>("reports");
const list = computed(() => {
    version.value;
    return reports?.Received ?? [];
});
const note = ref("");

const heading = (report: PlayerReport): string => `${report.name} (${report.from}), ${new Date(report.at).toLocaleString()}`;
async function copy(some: PlayerReport[]): Promise<void> {
    const text = some.map((report) => `=== ${heading(report)} ===\n${report.text}`).join("\n\n\n");
    note.value = await copyText(text) ? "Copied." : "Your browser does not let BCS copy.";
}
/** The one whose "Delete" was clicked once */
const sure = ref("");
function remove(report: PlayerReport): void {
    const key = `${report.from} ${report.id}`;
    if (sure.value !== key) {
        sure.value = key;
        return;
    }
    sure.value = "";
    reports?.remove(report);
}
// What is new stays marked while the page is open
onUnmounted(() => reports?.markAllRead());
</script>

<template>
    <div class="flex max-w-3xl flex-col gap-3">
        <p v-if="list.length === 0" class="text-fg-dim">
            Nothing yet. What players send under "Report a problem" comes as an email. Only when that cannot be reached it arrives here, while this account is in the game with BCS.
        </p>
        <div v-else class="flex flex-wrap items-center gap-2">
            <button
                class="rounded-lg px-4 py-1.5 font-semibold"
                style="background: var(--bcs-fill); color: var(--bcs-on-accent);"
                @click="copy(list)"
            >Copy all {{ list.length }}</button>
            <span v-if="note" role="status">{{ note }}</span>
        </div>
        <section v-for="report in list" :key="`${report.from} ${report.id}`" class="pt-2" style="border-top: 1px solid var(--bcs-border);">
            <div class="flex flex-wrap items-center gap-2 pb-1.5">
                <h3 class="flex-1 font-semibold">
                    {{ heading(report) }}
                    <span v-if="!report.read" style="color: var(--bcs-accent-hover);">New</span>
                </h3>
                <button
                    class="rounded-lg bg-surface px-3 py-1 text-sm hover:bg-surface-hover"
                    style="border: 1px solid var(--bcs-border);" @click="copy([report])"
                >Copy</button>
                <button
                    class="rounded-lg bg-surface px-3 py-1 text-sm hover:bg-surface-hover"
                    style="border: 1px solid var(--bcs-border);" @click="remove(report)"
                >{{ sure === `${report.from} ${report.id}` ? "Really delete?" : "Delete" }}</button>
            </div>
            <pre
                class="select-text rounded-lg bg-surface p-3 text-sm"
                style="border: 1px solid var(--bcs-border); white-space: pre-wrap; overflow-wrap: anywhere; font-family: inherit;"
            >{{ report.text }}</pre>
        </section>
    </div>
</template>
