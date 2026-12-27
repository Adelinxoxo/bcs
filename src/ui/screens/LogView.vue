<script setup lang="ts">
import { computed, inject, ref } from "vue";
import { NAV_KEY } from "@/ui/nav";
import { bcsCharacter, useBcsVersion, useNow, useFresh } from "@/ui/composables";
import ModuleSettings from "@/ui/screens/ModuleSettings.vue";
import { formatLogTime } from "@/system/logging/LogTypes";
import { MemberNumberToName, SendBCSMessage } from "@/utils/Messaging";
import type Authority from "@/modules/Authority";
import type Logging from "@/modules/Logging";

const props = defineProps<{ member?: number }>();
const nav = inject(NAV_KEY)!;
const { version, touch, core } = useBcsVersion();
const now = useNow();

const logging = core.ModuleManager.getModule<Logging>("logging")!;
const authority = core.ModuleManager.getModule<Authority>("authority");
const local = props.member === undefined;
const character = bcsCharacter(props.member);
const dead = computed(() => {
    version.value;
    return !local && (character === null || bcsCharacter(props.member) === null);
});

useFresh(character === null ? null : () => logging.requestLog(character.MemberNumber));

/** Remote request state; null while local. */
const remoteState = computed(() => {
    version.value;
    if (local || !character) {
        return null;
    }
    const fetched = logging.getRemoteLog(character.MemberNumber);
    return fetched === undefined ? "pending" : fetched;
});

const canView = computed(() => {
    version.value;
    return local ? logging.canView() : true;
});
const canClear = computed(() => {
    version.value;
    if (local) {
        return logging.canClear();
    }
    return character !== null && (authority?.remoteHasPermission(character, "log.delete") ?? false);
});
const canPraise = computed(() => {
    version.value;
    return character !== null && (authority?.remoteHasPermission(character, "log.praise") ?? false);
});
const canNote = computed(() => {
    version.value;
    return character !== null && (authority?.remoteHasPermission(character, "log.note") ?? false);
});

const entries = computed(() => {
    version.value;
    if (local) {
        return [...logging.Entries].reverse();
    }
    const fetched = remoteState.value;
    return Array.isArray(fetched) ? [...fetched].reverse() : [];
});

/** Two-click confirm for the clear button. */
const clearArmedUntil = ref(0);
function clearLog(): void {
    if (Date.now() < clearArmedUntil.value) {
        if (local) {
            logging.clear();
        } else if (character) {
            logging.requestClear(character.MemberNumber);
        }
        clearArmedUntil.value = 0;
        touch();
    } else {
        clearArmedUntil.value = Date.now() + 5_000;
    }
}

function openConfigure(): void {
    nav.push({ component: ModuleSettings, title: "Log recording", props: { slug: "logging" } });
}

// --- Praise / scold / note on someone else's log ---
const entryKind = ref<"praise" | "scold" | "note" | null>(null);
const entryDraft = ref("");
function startEntry(kind: "praise" | "scold" | "note"): void {
    entryKind.value = entryKind.value === kind ? null : kind;
    entryDraft.value = "";
}
function sendEntry(): void {
    const kind = entryKind.value;
    const text = entryDraft.value.trim();
    if (!kind || !character || (kind === "note" && text.length === 0)) {
        return;
    }
    SendBCSMessage({ message: "LogAdd", kind, text }, character.MemberNumber);
    entryKind.value = null;
    entryDraft.value = "";
    // Their fresh log is pushed after the add; re-request to be sure
    logging.requestLog(character.MemberNumber);
}

/** What a line is about, in the words of the rest of the window; the rest speaks for itself. */
const LABELS: Partial<Record<string, string>> = {
    rule: "Rule", curse: "Curse", bet: "Bet", authority: "Control", role: "Role",
    relationship: "Name", eternal: "Collar", praise: "Praise", scold: "Scold", note: "Note",
};
</script>

<template>
    <p v-if="dead" class="text-fg-dim">They are no longer in this room.</p>
    <div v-else class="flex h-full flex-col gap-3">
        <p v-if="local && !canView" class="px-2 text-fg-dim">You may not see your own log.</p>
        <p v-else-if="remoteState === 'pending'" class="px-2 text-fg-dim">Asking for their log...</p>
        <div v-else-if="remoteState === 'denied' || remoteState === 'timeout'" class="flex flex-wrap items-center gap-3 px-2">
            <p class="text-fg-dim">
                {{ remoteState === 'denied'
                    ? `${character!.Nickname} does not let you see their log.`
                    : "No answer. They may be busy or offline." }}
            </p>
            <button
                class="rounded-lg bg-surface px-3 py-1.5 hover:bg-surface-hover"
                style="border: 1px solid var(--bcs-border);"
                @click="logging.requestLog(character!.MemberNumber); touch()"
            >Try again</button>
        </div>
        <template v-else>
            <p v-if="entries.length === 0" class="px-2 text-fg-dim">The log is empty.</p>
            <div class="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
                <div
                    v-for="(entry, index) in entries"
                    :key="`${entry.time}-${index}`"
                    class="flex items-baseline gap-3 rounded-lg px-3 py-1.5 hover:bg-surface"
                >
                    <span class="shrink-0 font-mono text-sm text-fg-dim">{{ formatLogTime(entry.time) }}</span>
                    <span class="w-16 shrink-0 text-sm text-fg-dim">{{ LABELS[entry.category] ?? "" }}</span>
                    <span class="min-w-0 flex-1">{{ entry.message }}</span>
                </div>
            </div>
        </template>

        <div v-if="!local && entryKind" class="flex items-center gap-2 px-2">
            <span class="capitalize">{{ entryKind }}:</span>
            <input
                v-model="entryDraft"
                type="text" class="flex-1" maxlength="200"
                :placeholder="entryKind === 'note' ? 'Note text...' : 'Optional message...'"
                @keydown.enter.prevent="sendEntry()"
            >
            <button
                class="rounded-lg px-4 py-1.5 font-semibold"
                style="background: var(--bcs-fill); color: var(--bcs-on-accent);"
                @click="sendEntry()"
            >Send</button>
        </div>

        <div class="flex flex-wrap items-center gap-2 border-t pt-3" style="border-color: var(--bcs-border);">
            <template v-if="local">
                <button
                    v-if="canClear && entries.length > 0"
                    class="rounded-lg px-4 py-2"
                    :style="now < clearArmedUntil
                        ? 'background: color-mix(in srgb, var(--bcs-danger) 18%, transparent); border: 1px solid var(--bcs-danger); color: var(--bcs-danger);'
                        : 'background: var(--bcs-surface); border: 1px solid var(--bcs-border);'"
                    title="Removes all entries"
                    @click="clearLog()"
                >{{ now < clearArmedUntil ? "Confirm clear" : "Clear log" }}</button>
                <button
                    class="rounded-lg bg-surface px-4 py-2 hover:bg-surface-hover"
                    style="border: 1px solid var(--bcs-border);"
                                        @click="openConfigure()"
                >What to record</button>
            </template>
            <template v-else>
                <button
                    class="rounded-lg bg-surface px-3 py-2 hover:bg-surface-hover disabled:opacity-50"
                    style="border: 1px solid var(--bcs-border);"
                    :disabled="!canPraise"
                    title="Add a praise entry to their log"
                    @click="startEntry('praise')"
                >Praise</button>
                <button
                    class="rounded-lg bg-surface px-3 py-2 hover:bg-surface-hover disabled:opacity-50"
                    style="border: 1px solid var(--bcs-border);"
                    :disabled="!canPraise"
                    title="Add a scold entry to their log"
                    @click="startEntry('scold')"
                >Scold</button>
                <button
                    class="rounded-lg bg-surface px-3 py-2 hover:bg-surface-hover disabled:opacity-50"
                    style="border: 1px solid var(--bcs-border);"
                    :disabled="!canNote"
                    title="Attach a note to their log"
                    @click="startEntry('note')"
                >Leave note</button>
                <span class="flex-1"></span>
                <button
                    class="rounded-lg px-4 py-2 disabled:opacity-50"
                    :style="now < clearArmedUntil
                        ? 'background: color-mix(in srgb, var(--bcs-danger) 18%, transparent); border: 1px solid var(--bcs-danger); color: var(--bcs-danger);'
                        : 'background: var(--bcs-surface); border: 1px solid var(--bcs-border);'"
                    :disabled="!canClear"
                    :title="`Removes all entries from ${MemberNumberToName(props.member!)}'s log`"
                    @click="clearLog()"
                >{{ now < clearArmedUntil ? "Confirm clear" : "Clear log" }}</button>
            </template>
        </div>
    </div>
</template>
