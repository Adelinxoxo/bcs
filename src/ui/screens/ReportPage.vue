<script setup lang="ts">
import { computed, ref } from "vue";
import { useBcsVersion, useNow } from "@/ui/composables";
import { REPORT_PAGE, writeReport } from "@/system/Report";
import { copyText } from "@/utils/ExportImport";
import { MAIL_TIMEOUT } from "@/modules/Reports";
import type Reports from "@/modules/Reports";
import type { WaitingReport } from "@/modules/Reports";

/** The player sees every line before it leaves, and nothing leaves before they click. */
const { version, core } = useBcsVersion();
const now = useNow();
const reports = core.ModuleManager.getModule<Reports>("reports");
const story = ref("");
const report = computed(() => {
    version.value;
    return writeReport(core, story.value);
});

const note = ref("");
/** What was just sent, until the next click */
const sent = ref<{ id: string; at: number } | null>(null);
/** After this long no answer comes any more. */
const PATIENCE = MAIL_TIMEOUT + 4000;

const waiting = computed(() => {
    version.value;
    return [...reports?.Waiting ?? []];
});
const status = computed(() => {
    if (sent.value === null) {
        return note.value;
    }
    if (!waiting.value.some(({ id }) => id === sent.value!.id)) {
        return "It has arrived. Thank you for helping!";
    }
    return now.value - sent.value.at < PATIENCE ? "Sending..." : "It could not be sent right now, so your BCS keeps it for you.";
});

function send(): void {
    const answer = reports?.send(report.value);
    if (answer === undefined) {
        return;
    }
    if ("refused" in answer) {
        sent.value = null;
        note.value = answer.refused;
        return;
    }
    now.value = Date.now();
    sent.value = { id: answer.id, at: now.value };
    story.value = "";
}
async function copy(text: string): Promise<void> {
    const copied = await copyText(text);
    sent.value = null;
    note.value = copied
        ? "Copied. Now paste it to adelinxoxo on Discord, or on the project page."
        : "Your browser does not let BCS copy. Select the text below and copy it yourself.";
}
function remove(waitingReport: WaitingReport): void {
    sent.value = null;
    note.value = "Deleted. It will not be sent.";
    reports?.withdraw(waitingReport.id);
}
function openPage(): void {
    window.open(REPORT_PAGE, "_blank", "noopener");
}
</script>

<template>
    <div class="flex max-w-3xl flex-col gap-3">
        <p class="text-fg-dim">
            Something broken or odd? Write down what you did and what happened, then send it. That helps a lot.
        </p>
        <textarea
            v-model="story" rows="4" maxlength="2000" class="w-full"
            placeholder="Like: I put the preset Pet on somebody, and nothing happened." aria-label="What happened"
        ></textarea>
        <div class="flex flex-wrap items-center gap-2">
            <button
                v-if="reports"
                class="rounded-lg px-4 py-1.5 font-semibold disabled:opacity-50"
                style="background: var(--bcs-fill); color: var(--bcs-on-accent);"
                :disabled="story.trim() === ''"
                :title="story.trim() === '' ? 'Write down first what happened' : ''"
                @click="send()"
            >Send it</button>
            <button
                class="rounded-lg bg-surface px-4 py-1.5 hover:bg-surface-hover"
                style="border: 1px solid var(--bcs-border);"
                title="To send it on Discord, to adelinxoxo"
                @click="copy(report)"
            >Copy it</button>
            <button
                v-if="REPORT_PAGE"
                class="rounded-lg bg-surface px-4 py-1.5 hover:bg-surface-hover"
                style="border: 1px solid var(--bcs-border);"
                title="On GitHub. You need an account there, and everybody can read it."
                @click="openPage()"
            >Open the project page</button>
        </div>
        <p v-if="status" role="status">{{ status }}</p>
        <p v-if="reports" class="text-sm text-fg-dim">
            "Send it" makes an email of it for whoever works on BCS, by way of Google. The name and number of your character go with it, so
            that you can be asked something. Other players do not see it.
        </p>
        <section v-if="waiting.length > 0">
            <h3 class="font-semibold">Still waiting</h3>
            <p class="pb-1.5 text-sm text-fg-dim">
                Your BCS tries again every few minutes while you play, also the next time. You are told when it has arrived.
            </p>
            <div
                v-for="entry in waiting" :key="entry.id"
                class="flex flex-wrap items-center gap-2 py-2" style="border-top: 1px solid var(--bcs-border);"
            >
                <span class="flex-1">Written {{ new Date(entry.at).toLocaleString() }}</span>
                <button
                    class="rounded-lg bg-surface px-3 py-1 text-sm hover:bg-surface-hover"
                    style="border: 1px solid var(--bcs-border);" @click="copy(entry.text)"
                >Copy</button>
                <button
                    class="rounded-lg bg-surface px-3 py-1 text-sm hover:bg-surface-hover"
                    style="border: 1px solid var(--bcs-border);" @click="remove(entry)"
                >Delete</button>
            </div>
        </section>
        <section>
            <h3 class="pb-1.5 font-semibold">This is all that is in it</h3>
            <pre
                class="select-text rounded-lg bg-surface p-3 text-sm text-fg-dim"
                style="border: 1px solid var(--bcs-border); white-space: pre-wrap; overflow-wrap: anywhere; font-family: inherit;"
            >{{ report }}</pre>
            <p class="pt-1.5 text-sm text-fg-dim">
                BCS takes your name out of the text, and those of your friends and of everybody in the room. The project page is public, so
                read it through once before you put it there.
            </p>
        </section>
    </div>
</template>
