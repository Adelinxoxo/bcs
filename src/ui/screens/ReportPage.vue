<script setup lang="ts">
import { computed, ref } from "vue";
import { useBcsVersion } from "@/ui/composables";
import { REPORT_PAGE, writeReport } from "@/system/Report";
import { copyText } from "@/utils/ExportImport";

/** The player sees every line before it leaves: BCS sends nothing itself. */
const { version, core } = useBcsVersion();
const story = ref("");
const report = computed(() => {
    version.value;
    return writeReport(core, story.value);
});

const note = ref("");
async function copy(): Promise<void> {
    note.value = await copyText(report.value)
        ? "Copied. Now paste it to adelinxoxo on Discord, or on the project page."
        : "Your browser does not let BCS copy. Select the text below and copy it yourself.";
}
function openPage(): void {
    window.open(REPORT_PAGE, "_blank", "noopener");
}
</script>

<template>
    <div class="flex max-w-3xl flex-col gap-3">
        <p class="text-fg-dim">
            Something broken or odd? Write down what you did and what happened, then copy the report and send it. That helps a lot.
        </p>
        <textarea
            v-model="story" rows="4" maxlength="2000" class="w-full"
            placeholder="Like: I put the preset Pet on somebody, and nothing happened." aria-label="What happened"
        ></textarea>
        <div class="flex flex-wrap items-center gap-2">
            <button
                class="rounded-lg px-4 py-1.5 font-semibold"
                style="background: var(--bcs-fill); color: var(--bcs-on-accent);"
                @click="copy()"
            >Copy the report</button>
            <button
                v-if="REPORT_PAGE"
                class="rounded-lg bg-surface px-4 py-1.5 hover:bg-surface-hover"
                style="border: 1px solid var(--bcs-border);"
                title="On GitHub. You need an account there, and everybody can read it."
                @click="openPage()"
            >Open the project page</button>
        </div>
        <p v-if="note" role="status">{{ note }}</p>
        <section>
            <h3 class="pb-1.5 font-semibold">This is all that is in it</h3>
            <pre
                class="select-text rounded-lg bg-surface p-3 text-sm text-fg-dim"
                style="border: 1px solid var(--bcs-border); white-space: pre-wrap; overflow-wrap: anywhere; font-family: inherit;"
            >{{ report }}</pre>
            <p class="pt-1.5 text-sm text-fg-dim">
                BCS takes your name out, and those of your friends and of everybody in the room. The project page is public, so read it through once.
            </p>
        </section>
    </div>
</template>
