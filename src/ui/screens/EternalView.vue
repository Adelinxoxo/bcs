<script setup lang="ts">
import { computed, ref } from "vue";
import { modalConfirm } from "@/gui/Modal";
import { bcsCharacter, useBcsVersion, useNow } from "@/ui/composables";
import { lasted } from "@/utils/Duration";
import Eternal from "@/modules/Eternal";
import { clubTime } from "@/modules/Strict";

const props = defineProps<{ member?: number }>();
const { version, touch, core } = useBcsVersion();
const now = useNow(5_000);
const eternal = core.ModuleManager.getModule<Eternal>("eternal")!;
const local = props.member === undefined;
const character = bcsCharacter(props.member);
const dead = computed(() => {
    version.value;
    return !local && (character === null || bcsCharacter(props.member) === null);
});

const collar = computed(() => {
    version.value;
    return character ? eternal.remoteCollar(character) : local ? eternal.Collar : null;
});
const since = computed(() => (collar.value ? new Date(collar.value.since).toLocaleDateString() : ""));
const worn = computed(() => {
    now.value;
    return collar.value ? lasted(collar.value.since, clubTime()) : "";
});

/** The viewer owns them in the game, and whether fully. */
const owned = computed(() => {
    version.value;
    return character?.Character.Ownership?.MemberNumber === Player.MemberNumber;
});
const full = computed(() => {
    version.value;
    return character?.Character.Ownership?.Stage === 1;
});

/** What stands in the way of the player's own wish. */
const missing = computed(() => {
    version.value;
    now.value;
    return local ? eternal.refusal() : null;
});
const sent = ref("");

async function wish(): Promise<void> {
    if (await modalConfirm(`Ask ${Player.Ownership?.Name} for their eternal collar?\n\n${Eternal.MEANING}\n\n${Eternal.WISH_MEANING}`)) {
        const no = eternal.wish();
        sent.value = no === null ? "Your owner has been asked. If they say yes, it locks right away." : `That did not work: ${no}.`;
        touch();
    }
}
function putOn(): void {
    if (character) {
        eternal.send(character.MemberNumber, "on");
        sent.value = `${character.Nickname} has been asked. If they say yes, it locks right away.`;
    }
}
async function takeOff(): Promise<void> {
    if (character && await modalConfirm(`Take the eternal collar off ${character.Nickname}?`)) {
        eternal.send(character.MemberNumber, "off");
        sent.value = "";
    }
}
function flip(name: "onProfile" | "tellYears"): void {
    eternal.Data[name] = eternal.Data[name] === false;
    touch();
}
const isOn = (name: "onProfile" | "tellYears"): boolean => {
    version.value;
    return eternal.Data[name] !== false;
};

const BUTTON = "self-start rounded-lg px-4 py-2 font-semibold disabled:opacity-50";
const FILL = "background: var(--bcs-fill); color: var(--bcs-on-accent);";
</script>

<template>
    <p v-if="dead" class="text-fg-dim">They are no longer in this room.</p>
    <div v-else class="flex max-w-3xl flex-col gap-4">
        <template v-if="collar">
            <p class="text-lg font-semibold" style="color: var(--bcs-owner);">
                {{ local ? "You wear" : `${character?.Nickname} wears` }} {{ owned ? "your" : `${collar.ownerName}'s` }} eternal collar for {{ worn }}, since {{ since }}.
            </p>
            <p>{{ owned ? "Only you can take it off." : `Only ${collar.ownerName} can take it off.` }}</p>
        </template>
        <template v-else>
            <p>{{ local ? "A promise between you and your owner that you belong to them for good." : "A promise between owner and submissive that they belong to their owner for good." }}</p>
        </template>

        <ul class="flex list-disc flex-col gap-1 pl-5 text-fg-dim">
            <li>{{ local ? "You" : "They" }} cannot leave {{ local ? "your" : "their" }} owner, and the rule for that cannot be changed by anyone.</li>
            <li>{{ local ? "You" : "They" }} cannot reset {{ local ? "your" : "their" }} BCS, unless the owner has been gone for 30 days.</li>
            <li>Everyone with BCS sees a gold mark on {{ local ? "your" : "their" }} BCS icon.</li>
            <li>It is a promise, not an item: what {{ local ? "you wear" : "they wear" }} around {{ local ? "your" : "their" }} neck is never locked or changed by it.</li>
            <li>It ends when the owner takes it off, or releases {{ local ? "you" : "them" }} in the game.</li>
        </ul>

        <template v-if="local && !collar">
            <button :class="BUTTON" :style="FILL" :disabled="missing !== null" @click="wish()">Ask my owner for it</button>
            <p v-if="missing" class="text-fg-dim">Not possible right now: {{ missing }}.</p>
        </template>
        <template v-else-if="!local && owned">
            <button v-if="collar" :class="BUTTON" style="border: 1px solid var(--bcs-border);" @click="takeOff()">Take it off</button>
            <template v-else>
                <button :class="BUTTON" :style="FILL" :disabled="!full" @click="putOn()">Lock it around their neck</button>
                <p v-if="!full" class="text-fg-dim">Not possible yet: they are still on trial. It takes a full collar.</p>
            </template>
        </template>
        <p v-if="sent && !collar" class="text-fg-dim">{{ sent }}</p>

        <div v-if="local && collar" class="flex flex-col gap-3">
            <label class="flex cursor-pointer items-center gap-3">
                <input type="checkbox" role="switch" :checked="isOn('onProfile')" @change="flip('onProfile')">
                <span>Show it on my profile</span>
            </label>
            <label class="flex cursor-pointer items-center gap-3">
                <input type="checkbox" role="switch" :checked="isOn('tellYears')" @change="flip('tellYears')">
                <span>Tell the room about every full year</span>
            </label>
        </div>
    </div>
</template>
