<script setup lang="ts">
import { computed, ref } from "vue";
import { modalConfirm } from "@/gui/Modal";
import { bcsCharacter, useBcsVersion, useNow } from "@/ui/composables";
import BetTable from "@/ui/screens/BetTable.vue";
import RestraintSets from "@/ui/screens/RestraintSets.vue";
import { timeText } from "@/system/bets/BetTypes";
import { clubTime } from "@/modules/Strict";
import { duration } from "@/utils/Duration";
import type Authority from "@/modules/Authority";
import type Bets from "@/modules/Bets";
import type { DebtInfo } from "@/modules/Bets";
import type { BCSCharacter } from "@/utils/BCSCharacter";
import SwitchBox from "@/ui/components/SwitchBox.vue";

const props = defineProps<{ member?: number }>();
const me = Player.MemberNumber;
const { version, touch, core } = useBcsVersion();
const now = useNow(5_000);
const bets = core.ModuleManager.getModule<Bets>("bets")!;
const authority = core.ModuleManager.getModule<Authority>("authority")!;
const local = props.member === undefined;
const character = bcsCharacter(props.member);

const table = computed(() => {
    version.value;
    return local && bets.Table !== null;
});
/** The table is one lasting object; the key makes a new bet a new page. */
const tableId = computed(() => {
    version.value;
    return bets.Table?.id;
});

const people = computed(() => {
    version.value;
    now.value;
    return bets.candidates().map((c) => ({ member: c.MemberNumber, name: c.Nickname, open: c.BCSData?.["bets"]?.["ask"] === true }));
});
const note = ref("");
function ask(member: number): void {
    const no = bets.ask(member);
    note.value = no === null ? "" : `Not possible: ${no}.`;
    touch();
}

const debts = computed<DebtInfo[]>(() => {
    version.value;
    now.value;
    return character ? bets.remoteDebts(character) : local ? bets.Debts.map((debt) => bets.info(debt)) : [];
});
function until(debt: DebtInfo): string {
    return debt.until === null ? "until they are let off" : `${timeText(debt.until - clubTime())} left`;
}
/** Their winner and their owner can end it any time. */
const mayLetOff = (debt: DebtInfo): boolean => character !== null && (debt.winner === Player.MemberNumber || authority.isOwnerOf(character));
async function letOff(debt: DebtInfo, from: BCSCharacter | null = character): Promise<void> {
    if (from && await modalConfirm(`Let ${from.Nickname} off?\n\n${debt.text[0].toLocaleUpperCase()}${debt.text.slice(1)}`)) {
        bets.letOff(from, debt.id);
    }
}
/** What people in this room owe the player. */
const won = computed(() => {
    version.value;
    now.value;
    return local ? bets.owedToMe() : [];
});
const playing = computed(() => {
    version.value;
    return character && bets.remoteTable(character);
});
/** For the owner: out of the table and out of everything lost, in one go. */
const mayStop = computed(() => {
    version.value;
    return character !== null && authority.isOwnerOf(character) && (debts.value.length > 0 || playing.value !== null);
});
async function stopAll(): Promise<void> {
    if (character && await modalConfirm(`End all of ${character.Nickname}'s bets?\n\nThey leave the table, and everything they lost is over.`)) {
        bets.stopAll(character);
    }
}
/** When the player can end it themselves: null = now. */
function wayOut(debt: DebtInfo): number | null {
    const own = bets.Debts.find((d) => d.id === debt.id);
    return own ? bets.ownWayOut(own) : null;
}
function end(debt: DebtInfo): void {
    bets.endMyself(debt.id);
    touch();
}

const asks = computed(() => {
    version.value;
    return bets.Data.ask !== false;
});
function flipAsk(): void {
    bets.Data.ask = !asks.value;
    touch();
}
</script>

<template>
    <BetTable v-if="table" :key="tableId" />
    <p v-else-if="!local && !character" class="text-fg-dim">They are no longer in this room.</p>
    <div v-else class="flex max-w-4xl flex-col gap-7">
        <section v-if="local" class="flex flex-col gap-3">
            <h2 class="text-lg font-semibold">Make a bet</h2>
            <ol class="flex list-decimal flex-col gap-1 pl-5 text-fg-dim">
                <li>Click who you want to play with. They get a yes or no question.</li>
                <li>You both add what the loser pays: rules, restraints, an outfit, time or freedom.</li>
                <li>When you both agree, a coin or dice decide. The loser pays automatically.</li>
            </ol>
            <div v-if="people.length > 0" class="flex flex-wrap gap-2">
                <button
                    v-for="person in people"
                    :key="person.member"
                    class="rounded-md bg-surface px-3.5 py-1.5 hover:bg-surface-hover disabled:opacity-50"
                    style="border: 1px solid var(--bcs-border);"
                    :disabled="!person.open"
                    :title="person.open ? '' : 'They do not want to bet right now'"
                    @click="ask(person.member)"
                >{{ person.name }}</button>
            </div>
            <p v-else>You see nobody else with BCS in this room.</p>
            <p v-if="note" style="color: var(--bcs-owner);">{{ note }}</p>
            <label class="flex cursor-pointer items-center gap-3">
                <SwitchBox role="switch" :on="asks" @flip="flipAsk()" />
                <span>Others may ask me for a bet</span>
            </label>
        </section>

        <section v-if="local" class="flex flex-col gap-2">
            <h2 class="text-lg font-semibold">What you won</h2>
            <p v-if="won.length === 0" class="text-fg-dim">Nobody you see here owes you anything. People you won from show up here while they are in the room with you.</p>
            <div
                v-for="{ from, debt } in won"
                :key="debt.id"
                class="flex flex-wrap items-center gap-x-4 gap-y-1 py-2"
                style="border-bottom: 1px solid var(--bcs-border);"
            >
                <div class="min-w-0 flex-1">
                    <p class="first-letter:uppercase">{{ debt.text }}</p>
                    <p v-if="debt.left" class="text-sm">Still on: {{ debt.left }}</p>
                    <p class="text-sm text-fg-dim">From {{ from.Nickname }}, {{ until(debt) }}</p>
                </div>
                <button class="rounded-md bg-surface px-3 py-1 hover:bg-surface-hover" style="border: 1px solid var(--bcs-border);" @click="letOff(debt, from)">Let them off</button>
            </div>
            <p v-if="won.length > 0" class="text-sm text-fg-dim">You can also just take a restraint off them in the game. It stays off, and that part of the bet is over.</p>
        </section>

        <section class="flex flex-col gap-2">
            <div v-if="mayStop && character" class="flex flex-wrap items-center gap-4 pb-3">
                <button class="rounded-md bg-surface px-4 py-2 hover:bg-surface-hover" style="border: 1px solid var(--bcs-owner); color: var(--bcs-owner);" @click="stopAll()">End all their bets</button>
                <span v-if="playing">Betting with {{ playing }} right now</span>
            </div>
            <h2 class="text-lg font-semibold">{{ local ? "What you lost" : "What they lost" }}</h2>
            <p v-if="debts.length === 0" class="text-fg-dim">Nothing right now.</p>
            <p v-else-if="local" class="text-sm text-fg-dim">Others can take lost restraints off you, and then they stay off. What you lost to your owner, or to the one person who controls you, only they can take off.</p>
            <div
                v-for="debt in debts"
                :key="debt.id"
                class="flex flex-wrap items-center gap-x-4 gap-y-1 py-2"
                style="border-bottom: 1px solid var(--bcs-border);"
            >
                <div class="min-w-0 flex-1">
                    <p class="first-letter:uppercase">{{ debt.text }}</p>
                    <p v-if="debt.left" class="text-sm">Still on: {{ debt.left }}</p>
                    <p class="text-sm text-fg-dim">To {{ debt.winner === me ? "you" : debt.winnerName }}, {{ until(debt) }}</p>
                </div>
                <button v-if="mayLetOff(debt)" class="rounded-md bg-surface px-3 py-1 hover:bg-surface-hover" style="border: 1px solid var(--bcs-border);" @click="letOff(debt)">Let them off</button>
                <template v-else-if="local && debt.until === null">
                    <button v-if="wayOut(debt) === null" class="rounded-md bg-surface px-3 py-1 hover:bg-surface-hover" style="border: 1px solid var(--bcs-border);" @click="end(debt)">End it</button>
                    <span v-else class="text-sm text-fg-dim">You can end it yourself in {{ duration(wayOut(debt)! - clubTime()) }}</span>
                </template>
            </div>
        </section>

        <RestraintSets v-if="local" />
    </div>
</template>
