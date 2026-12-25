<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { modalConfirm } from "@/gui/Modal";
import { bcsCharacter, useBcsVersion, useNow } from "@/ui/composables";
import { duration } from "@/utils/Duration";
import { STRICT_MINIMUM, clubTime } from "@/modules/Strict";
import type Authority from "@/modules/Authority";
import type Strict from "@/modules/Strict";
import type { StrictCommand } from "@/modules/Strict";

const props = defineProps<{ member?: number }>();
const { version, touch, core } = useBcsVersion();
const now = useNow(10_000);
const strict = core.ModuleManager.getModule<Strict>("strict")!;
const authority = core.ModuleManager.getModule<Authority>("authority")!;
const local = props.member === undefined;
const character = bcsCharacter(props.member);

const state = computed(() => {
    version.value;
    return character ? strict.remoteState(character) : local ? strict.State : null;
});
const owned = computed(() => {
    version.value;
    return character !== null && authority.isOwnerOf(character);
});
const mayAsk = computed(() => {
    version.value;
    return character !== null && authority.remoteHasPermission(character, "rules.edit");
});
const byOwner = computed(() => state.value !== null
    && state.value.by === (character ? character.Character.Ownership?.MemberNumber : Player.Ownership?.MemberNumber));
const mayEnd = computed(() => owned.value || state.value?.by === Player.MemberNumber);

const facts = computed(() => {
    version.value;
    now.value;
    if (!state.value) {
        return "Strict mode is off.";
    }
    const who = local && state.value.by === Player.MemberNumber ? "you" : state.value.name;
    const left = state.value.since + STRICT_MINIMUM - clubTime();
    return `Strict mode is on, switched on by ${who}. `
        + (local ? strict.endRefusal() ?? "You can end it now."
            : byOwner.value ? (owned.value ? "It lasts until you end it." : "It lasts until their owner ends it.")
            : state.value.permanent ? "It is permanent."
                : left > 0 ? `It lasts at least another ${duration(left)}, unless you end it.` : "The 7 days are over.");
});

const RULES = local
    ? [
        "You can look, but not change anything in your BCS. Others can, as before.",
        "It lasts at least 7 days. If your owner switched it on, only they end it.",
        "A full reset takes 7 days instead of 24 hours.",
        "If your owner is not seen for 30 days, they no longer hold you in it.",
    ]
    : [
        "They can look, but not change anything in their BCS. You and others can, as before.",
        "It lasts at least 7 days for them. If their owner switched it on, only the owner ends it.",
        "A full reset takes them 7 days instead of 24 hours.",
        "Unless you own them, they are asked first. Every time.",
    ];

async function start(): Promise<void> {
    if (await modalConfirm(`Switch strict mode on for yourself?\n\n${strict.question()}`)) {
        strict.startMyself();
        touch();
    }
}
async function forGood(): Promise<void> {
    if (await modalConfirm("Make your strict mode permanent?\n\nYou can never end it yourself then. "
        + "Only your owner, whoever switched it on, or a full reset after 7 days can.", true)) {
        strict.makePermanentMyself();
        touch();
    }
}
function end(): void {
    strict.endMyself();
    touch();
}
function send(action: StrictCommand): void {
    if (character) {
        strict.send(character, action);
    }
}

// --- Reset ---

const status = computed(() => {
    version.value;
    now.value;
    return local ? strict.resetStatus() : null;
});
const theyAsked = computed(() => {
    version.value;
    return typeof character?.BCSData?.["strict"]?.["resetAsked"] === "number";
});
const resetText = computed(() => {
    const s = status.value;
    switch (s?.kind) {
        case "blocked": return s.reason;
        case "free": return "Nobody controls you and no rule or curse is on, so you can reset right away.";
        case "ask": return `You have to ask for it, and can do it ${duration(s.wait)} later. The room is told both times.`;
        case "waiting": return `You asked for a reset. You can do it in ${duration(s.opens - clubTime())}.`;
        case "open": return `You can reset your BCS now, for another ${duration(s.closes - clubTime())}.`;
        default: return theyAsked.value ? "They asked for a full reset." : "They have not asked for a reset.";
    }
});
const answer = ref("");
async function reset(): Promise<void> {
    answer.value = await strict.reset();
    touch();
}
function takeBack(): void {
    strict.cancelReset();
    answer.value = "";
    touch();
}
onMounted(() => strict.tick());

const BUTTON = "rounded-lg bg-surface px-4 py-2 hover:bg-surface-hover disabled:opacity-50";
const BORDER = "border: 1px solid var(--bcs-border);";
const RED = "background: rgba(224,82,82,0.12); border: 1px solid #e05252; color: #e05252;";
</script>

<template>
    <div class="flex max-w-3xl flex-col gap-8">
        <section class="flex flex-col gap-3">
            <h2 class="text-lg font-semibold">Strict mode</h2>
            <p>{{ facts }}</p>
            <ul class="flex list-disc flex-col gap-1 pl-5 text-fg-dim">
                <li v-for="rule in RULES" :key="rule">{{ rule }}</li>
            </ul>
            <div v-if="local" class="flex flex-wrap gap-3">
                <button v-if="!state" :class="BUTTON" :style="BORDER" :disabled="strict.startRefusal() !== null" @click="start()">Switch strict mode on</button>
                <button v-if="state" :class="BUTTON" :style="BORDER" :disabled="strict.endRefusal() !== null" @click="end()">End strict mode</button>
                <button v-if="state && !state.permanent && !byOwner" :class="BUTTON" :style="BORDER" @click="forGood()">Make it permanent</button>
            </div>
            <div v-else class="flex flex-wrap gap-3">
                <button v-if="!state" :class="BUTTON" :style="BORDER" :disabled="!mayAsk" @click="send('on')">{{ owned ? "Switch strict mode on" : "Ask them for strict mode" }}</button>
                <button v-if="state && mayEnd" :class="BUTTON" :style="BORDER" @click="send('off')">End strict mode</button>
                <button v-if="state && !state.permanent && !byOwner && !owned" :class="BUTTON" :style="BORDER" :disabled="!mayAsk" @click="send('permanent')">Ask to make it permanent</button>
            </div>
        </section>

        <section class="flex flex-col gap-3">
            <h2 class="text-lg font-semibold">Full reset</h2>
            <p>{{ resetText }}</p>
            <div v-if="local" class="flex flex-wrap items-center gap-3">
                <button
                    class="rounded-lg px-4 py-2 disabled:opacity-50"
                    :style="RED"
                    :disabled="status?.kind === 'blocked' || status?.kind === 'waiting'"
                    @click="reset()"
                >{{ status?.kind === "ask" ? "Ask for a reset" : "Reset BCS" }}</button>
                <button v-if="status?.kind === 'waiting' || status?.kind === 'open'" :class="BUTTON" :style="BORDER" @click="takeBack()">Take it back</button>
                <span v-if="answer && status?.kind !== 'waiting'" class="text-fg-dim">{{ answer }}</span>
            </div>
            <div v-else-if="owned && theyAsked">
                <button :class="BUTTON" :style="BORDER" @click="send('denyReset')">Refuse their reset</button>
            </div>
        </section>
    </div>
</template>
