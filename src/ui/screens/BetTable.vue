<script setup lang="ts">
import { computed, ref } from "vue";
import { modalConfirm } from "@/gui/Modal";
import { useBcsVersion, useNow } from "@/ui/composables";
import OutfitPicture from "@/ui/components/OutfitPicture.vue";
import AddStake from "@/ui/screens/AddStake.vue";
import RestraintSets from "@/ui/screens/RestraintSets.vue";
import { SHOW_MS } from "@/modules/Bets";
import { GAMES, countedRules, stakeText } from "@/system/bets/BetTypes";
import type { Game, SetItem, Stake } from "@/system/bets/BetTypes";
import type { ClothItem } from "@/system/bets/Outfit";
import type Bets from "@/modules/Bets";
import SwitchBox from "@/ui/components/SwitchBox.vue";

/** The bet itself: what each of the two pays when they lose, and the toss. */
const { version, touch, core } = useBcsVersion();
const now = useNow(200);
const bets = core.ModuleManager.getModule<Bets>("bets")!;
const me = Player.MemberNumber!;
const other = bets.Other!;

const phase = computed(() => {
    version.value;
    return bets.Phase;
});
const table = computed(() => {
    version.value;
    return bets.Table ? { ...bets.Table } : null;
});
const mine = computed(() => {
    version.value;
    return bets.IAgreed;
});
const theirs = computed(() => {
    version.value;
    return bets.TheyAgreed;
});
const notYet = computed(() => {
    version.value;
    return bets.NotYet;
});
const note = computed(() => {
    version.value;
    return bets.Note;
});
/** What to do about it later on, said while they are still looking. */
const hint = computed(() => {
    const stakes = bets.Table?.stakes ?? [];
    if (!result.value || result.value.lost.length === 0) {
        return "";
    }
    const lost = stakes.filter((stake) => (stake.who === me) !== result.value!.won).map((stake) => stake.kind);
    const sets = stakes.filter((stake) => stake.kind === "set" && (stake.who === me) !== result.value!.won);
    const [set, rules, outfit] = [sets.some((stake) => stake.kind === "set" && stake.items.length > 0), lost.includes("rules"), sets.some((stake) => stake.kind === "set" && stake.clothes)];
    if (result.value.won) {
        const ways = [set ? "take the restraints off them in the game" : "", sets.length > 0 || rules ? "open Bets in your BCS and click \"Let them off\"" : ""].filter((way) => way !== "");
        return ways.length > 0 ? `Want to let them go earlier? You can ${ways.join(", or ")}.` : "";
    }
    return [sets.length > 0 || rules ? "How long it lasts is listed under Bets in your BCS." : "", set ? "Others can take the restraints off you." : "",
        outfit ? "Your own clothes come back when it is over." : ""].filter((line) => line !== "").join(" ");
});
/** An outfit both may see before they agree; a mystery only shows for whoever suggested it. */
const lookOf = (stake: Stake): { items: SetItem[]; clothes: ClothItem[]; name: string } | null =>
    (stake.kind === "set" && stake.clothes && (!stake.hidden || stake.by === me) ? { items: stake.items, clothes: stake.clothes, name: stake.name } : null);
const sides = computed(() => [
    { member: me, title: "If you lose" },
    { member: other.member, title: `If ${other.name} loses` },
].map((side) => ({
    ...side,
    stakes: (table.value?.stakes ?? []).filter((stake) => stake.who === side.member)
        .map((stake) => ({ id: stake.id, kind: stake.kind, text: stakeText(stake, stake.by === me, stake.who === me), outlook: stake.kind === "time" ? bets.timeOutlook(stake) : "", rules: countedRules(stake), look: lookOf(stake), by: stake.by === me ? "you" : other.name })),
})));

/** The stake whose rules are listed right now. */
const open = ref<string | null>(null);
const adding = ref<number | null>(null);
function add(stake: unknown): void {
    bets.edit({ add: stake });
    adding.value = null;
    touch();
}

async function agree(): Promise<void> {
    const freedom = table.value?.stakes.some((stake) => stake.kind === "freedom" && stake.who === me);
    if (freedom && !await modalConfirm(`${bets.freedomWarning()}\n\nDo you really want that?`, true)) {
        return;
    }
    await bets.agree();
    touch();
}

// --- The toss ---
const result = computed(() => {
    version.value;
    return bets.Result;
});
const showing = computed(() => phase.value === "rolling" || (result.value !== null && now.value - result.value.at < SHOW_MS));
const faces = computed(() => {
    const rolls = result.value?.rolls;
    if (showing.value || !rolls) {
        // Tumbling
        const t = Math.floor(now.value / 200);
        return [[1 + (t % 6), 1 + ((t * 5 + 2) % 6)], [1 + ((t * 5 + 4) % 6), 1 + ((t + 3) % 6)]];
    }
    return rolls;
});
const DICE = ["\u2680", "\u2681", "\u2682", "\u2683", "\u2684", "\u2685"];
const heads = computed(() => (showing.value || !result.value ? Math.floor(now.value / 200) % 2 === 0 : result.value.heads));

const BUTTON = "rounded-md bg-surface px-4 py-2 hover:bg-surface-hover disabled:opacity-50";
const BORDER = "border: 1px solid var(--bcs-border);";
const FILL = "background: var(--bcs-fill); color: var(--bcs-on-accent);";
</script>

<template>
    <div v-if="table" class="@container flex max-w-5xl flex-col gap-5">
        <div class="flex flex-wrap items-center gap-3">
            <h2 class="min-w-0 flex-1 truncate text-lg font-semibold">You and {{ other.name }}</h2>
            <button class="text-fg-dim underline underline-offset-2 hover:text-fg" :disabled="phase === 'rolling'" @click="bets.leave()">Leave the table</button>
        </div>

        <p v-if="phase === 'asking'">{{ other.name }} has been asked to sit down. Waiting for their answer.</p>

        <div v-else-if="phase === 'rolling' || result" class="flex flex-col items-center gap-5 py-6">
            <div v-if="table.game === 'dice'" class="flex flex-wrap items-center justify-center gap-10">
                <div v-for="(seat, i) in table.seats" :key="seat.member" class="flex flex-col items-center">
                    <span aria-hidden="true" style="font-size: 84px; line-height: 1; color: var(--bcs-accent-fg);">{{ DICE[faces[i]![0]! - 1] }}{{ DICE[faces[i]![1]! - 1] }}</span>
                    <span>{{ seat.name }}{{ showing ? "" : `: ${faces[i]![0]! + faces[i]![1]!}` }}</span>
                </div>
            </div>
            <template v-else>
                <div
                    class="flex h-28 w-28 items-center justify-center rounded-full text-lg font-semibold"
                    :class="{ 'bcs-coin': showing }"
                    style="background: radial-gradient(circle at 35% 30%, #ffe9b0, #e0a93e 70%); border: 4px solid #a8741c; color: #4a2f05;"
                >{{ heads ? "Heads" : "Tails" }}</div>
                <p class="text-fg-dim">Heads is {{ table.seats[0].name }}, tails is {{ table.seats[1].name }}</p>
            </template>
            <template v-if="!showing && result">
                <p class="text-2xl font-semibold" style="font-family: var(--bcs-font-display, inherit);" role="status">{{ result.won ? "You win" : "You lose" }}</p>
                <div class="max-w-xl text-center">
                    <p v-for="(text, i) in result.gained" :key="`g${i}`">{{ text }}</p>
                    <p v-if="result.lost.length === 0 && result.gained.length === 0">{{ result.won ? `${result.loserName} had nothing to lose.` : "You had nothing to lose." }}</p>
                    <template v-else-if="result.lost.length > 0">
                        <p class="text-fg-dim">{{ result.won ? `${result.loserName} pays with:` : "You pay with:" }}</p>
                        <p v-for="(text, i) in result.lost" :key="i" class="first-letter:uppercase">{{ text }}</p>
                    </template>
                </div>
                <p v-if="hint" class="max-w-xl text-center text-sm text-fg-dim">{{ hint }}</p>
                <button class="rounded-md px-5 py-2 font-semibold" :style="FILL" @click="bets.edit({ again: true }); touch()">Another round</button>
            </template>
        </div>

        <template v-else>
            <div class="flex flex-wrap items-center gap-x-6 gap-y-2">
                <span class="inline-flex overflow-hidden rounded-md" style="border: 1px solid var(--bcs-border);" role="group" aria-label="How it is decided">
                    <button
                        v-for="game in GAMES"
                        :key="game.id"
                        class="px-3.5 py-1.5"
                        :class="table.game === game.id ? 'bg-surface-hover font-semibold' : 'text-fg-dim hover:text-fg'"
                        :aria-pressed="table.game === game.id"
                        @click="bets.edit({ game: game.id as Game }); touch()"
                    >{{ game.label }}</button>
                </span>
                <label class="flex cursor-pointer items-center gap-3" title="The room is told what was at stake and who lost">
                    <SwitchBox role="switch" :on="table.aloud" @flip="bets.edit({ aloud: !table.aloud }); touch()" />
                    <span>Tell the room what was at stake and who lost</span>
                </label>
            </div>

            <div class="grid gap-x-10 gap-y-6 @2xl:grid-cols-2">
                <section v-for="side in sides" :key="side.member" class="flex min-w-0 flex-col gap-2">
                    <h3 class="pb-1 font-semibold" style="border-bottom: 1px solid; border-image: linear-gradient(90deg, var(--bcs-accent-hover), var(--bcs-border) 45%) 1;">{{ side.title }}</h3>
                    <p v-if="side.stakes.length === 0" class="text-fg-dim">Nothing yet.</p>
                    <div v-for="stake in side.stakes" :key="stake.id" class="flex items-start gap-3">
                        <div class="min-w-0 flex-1">
                            <p class="first-letter:uppercase" :style="stake.kind === 'freedom' ? 'color: var(--bcs-owner); font-weight: 600;' : ''">{{ stake.text }}</p>
                            <p v-if="stake.outlook">{{ stake.outlook }}</p>
                            <button v-if="stake.rules.length > 0" class="text-sm text-accent" @click="open = open === stake.id ? null : stake.id">
                                {{ open === stake.id ? "Hide the rules" : `Show the ${stake.rules.length} rules` }}
                            </button>
                            <p v-if="open === stake.id" class="text-sm">{{ stake.rules.join(" \u00b7 ") }}</p>
                            <OutfitPicture v-if="stake.look" class="my-2" :who="side.member" v-bind="stake.look" />
                            <p class="text-sm text-fg-dim">Suggested by {{ stake.by }}</p>
                        </div>
                        <button class="shrink-0 text-sm text-fg-dim underline underline-offset-2 hover:text-fg" @click="bets.edit({ remove: stake.id }); touch()">Remove</button>
                    </div>
                    <AddStake v-if="adding === side.member" :who="side.member" @add="add($event)" @cancel="adding = null" />
                    <button v-else :class="BUTTON" class="self-start" :style="BORDER" @click="adding = side.member">Add something</button>
                </section>
            </div>

            <p v-if="note" style="color: var(--bcs-owner);" role="status">{{ note }}</p>
            <div class="flex flex-wrap items-center gap-4 pt-1">
                <button v-if="!mine" class="rounded-md px-5 py-2 font-semibold disabled:opacity-50" :style="FILL" :disabled="table.stakes.length === 0" @click="agree()">I agree to all of this</button>
                <button v-else :class="BUTTON" :style="BORDER" @click="bets.think()">Wait, not yet</button>
                <p :class="theirs ? 'font-semibold' : 'text-fg-dim'" role="status">
                    {{ theirs ? `${other.name} is ready. It starts as soon as you agree.` : mine ? (notYet ? `${other.name} is not ready yet. Give them a moment, or talk it over.` : `${other.name} has been asked to start. Waiting for their answer.`) : table.stakes.length === 0 ? "First add what the loser pays." : "Any change asks you both again." }}
                </p>
            </div>
            <RestraintSets class="pt-4" />
        </template>
    </div>
</template>
