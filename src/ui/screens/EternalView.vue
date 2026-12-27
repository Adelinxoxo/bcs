<script setup lang="ts">
import { computed, inject, ref, watch } from "vue";
import { PICKER_KEY } from "@/ui/picker";
import { bcsCharacter, useBcsVersion, useNow } from "@/ui/composables";
import { lasted } from "@/utils/Duration";
import { MemberNumberToName } from "@/utils/Messaging";
import { STOPPED } from "@/modules/Eternal";
import type Eternal from "@/modules/Eternal";
import { clubTime } from "@/modules/Strict";
import SwitchBox from "@/ui/components/SwitchBox.vue";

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
    now.value;
    return character?.Character.Ownership?.MemberNumber === Player.MemberNumber;
});
const full = computed(() => {
    version.value;
    now.value;
    return character?.Character.Ownership?.Stage === 1;
});

/** What stands in the way. */
const missing = computed(() => {
    version.value;
    now.value;
    return local ? eternal.refusal()
        : full.value ? eternal.witnessRefusal(wanted.value ? witness.value : null, props.member, Player.MemberNumber)
            : "they are still on trial, and it takes a full collar";
});

const picker = inject(PICKER_KEY)!;
/** With a witness, and who */
const wanted = ref(false);
const witness = ref<number | null>(null);
async function pick(): Promise<void> {
    const owner = local ? Player.Ownership?.MemberNumber : props.member;
    witness.value = await picker.pickPerson({
        title: "Who is the witness?", excluded: [Player.MemberNumber!, ...(owner === undefined ? [] : [owner])],
    }) ?? witness.value;
}

const sent = ref("");
watch(() => collar.value !== null, () => { sent.value = ""; });
/** Its warnings are on screen */
const busy = ref(false);
async function start(): Promise<void> {
    const who = wanted.value ? witness.value : null;
    busy.value = true;
    try {
        const no = await (local ? eternal.wish(who) : eternal.offer(character!, who));
        const asked = local ? "Your owner" : character!.Nickname;
        sent.value = no === STOPPED ? "" : no !== null ? `That did not work: ${no}.`
            : `${asked} has been asked. If they say yes${who === null ? "" : `, and then ${MemberNumberToName(who)} as the witness`}, it locks right away.`;
    } finally {
        busy.value = false;
        touch();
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
                {{ local ? "You wear" : `${character?.Nickname} wears` }} {{ owned ? "your" : `${collar.ownerName}'s` }} eternal collar.
            </p>
            <dl class="grid gap-x-6 gap-y-1" style="grid-template-columns: max-content 1fr;">
                <dt class="text-fg-dim">Owner</dt><dd>{{ owned ? "You" : collar.ownerName }}</dd>
                <dt class="text-fg-dim">Worn for</dt><dd>{{ worn }}, since {{ since }}</dd>
                <template v-if="collar.witness"><dt class="text-fg-dim">Witness</dt><dd>{{ collar.witness }}</dd></template>
            </dl>
        </template>
        <template v-else>
            <p>{{ local ? "A promise between you and your owner that you belong to them forever." : "A promise between owner and submissive that they belong to their owner forever." }}</p>
        </template>

        <ul class="flex list-disc flex-col gap-1 pl-5 text-fg-dim">
            <li class="font-semibold text-fg">{{ collar ? "Nobody" : "Once it is on, nobody" }} can take it off, not even {{ owned ? "you" : "the owner" }}.</li>
            <li v-if="!collar">It takes full ownership in the game. A trial is not enough.</li>
            <li>It only ends if {{ owned ? "you release" : "the owner releases" }} {{ local ? "you" : "them" }} in the game and no longer {{ owned ? "own" : "owns" }} {{ local ? "you" : "them" }}.</li>
            <li>{{ local ? "You" : "They" }} cannot leave {{ local ? "your" : "their" }} owner, and the rule for that cannot be changed by anyone.</li>
            <li>There is no time limit. If {{ owned ? "you stop" : "the owner stops" }} playing and never {{ owned ? "come" : "comes" }} back, it stays on.</li>
            <li>{{ local ? "You" : "They" }} cannot reset {{ local ? "your" : "their" }} BCS.</li>
            <li>Everyone with BCS sees a gold mark on {{ local ? "your" : "their" }} BCS icon.</li>
            <li>It is a promise, not an item: what {{ local ? "you wear" : "they wear" }} around {{ local ? "your" : "their" }} neck is never locked or changed by it.</li>
        </ul>

        <template v-if="(local || owned) && !collar">
            <div class="flex flex-col gap-2">
                <label class="flex cursor-pointer items-center gap-3">
                    <input v-model="wanted" type="checkbox" role="switch">
                    <span>With a witness</span>
                </label>
                <div v-if="wanted" class="flex flex-wrap items-center gap-3">
                    <span v-if="witness !== null">{{ MemberNumberToName(witness) }} (#{{ witness }})</span>
                    <button class="rounded-lg bg-surface px-3 py-1.5 hover:bg-surface-hover" style="border: 1px solid var(--bcs-border);" @click="pick()">
                        {{ witness === null ? "Pick the witness" : "Pick somebody else" }}
                    </button>
                </div>
                <p class="text-sm text-fg-dim">Someone in this room who says yes at the end. Their name stays next to the collar. They do not need BCS.</p>
            </div>
            <button :class="BUTTON" :style="FILL" :disabled="busy || missing !== null || (wanted && witness === null)" @click="start()">
                {{ local ? "Ask my owner for it" : "Lock it around their neck" }}
            </button>
            <p v-if="missing" class="text-fg-dim">Not possible right now: {{ missing }}.</p>
            <p v-else class="text-sm text-fg-dim">You get two warnings first, and so does {{ local ? "your owner" : character?.Nickname }}.</p>
            <p v-if="sent" class="text-fg-dim">{{ sent }}</p>
        </template>

        <div v-if="local && collar" class="flex flex-col gap-3">
            <label class="flex cursor-pointer items-center gap-3">
                <SwitchBox role="switch" :on="isOn('onProfile')" @flip="flip('onProfile')" />
                <span>Show it on my profile</span>
            </label>
            <label class="flex cursor-pointer items-center gap-3">
                <SwitchBox role="switch" :on="isOn('tellYears')" @flip="flip('tellYears')" />
                <span>Tell the room about every full year</span>
            </label>
        </div>
    </div>
</template>
