<script setup lang="ts">
import { computed, ref } from "vue";
import { modalConfirm, modalPrompt } from "@/gui/Modal";
import { useBcsVersion } from "@/ui/composables";
import ItemsEditor from "@/ui/screens/ItemsEditor.vue";
import { MAX_SETS } from "@/modules/Bets";
import type Bets from "@/modules/Bets";
import type { RestraintSet, SetItem } from "@/system/bets/BetTypes";

/** The player's saved restraints, ready to be put on the table. */
const { version, touch, core } = useBcsVersion();
const bets = core.ModuleManager.getModule<Bets>("bets")!;

const sets = computed(() => {
    version.value;
    return [...bets.Sets];
});
/** Templates only know what is declared here, not what belongs to the game. */
const me = Player;
const open = ref<string | null>(null);
const note = ref("");

const people = computed(() => {
    version.value;
    return ChatRoomCharacter.filter((c) => c.MemberNumber !== Player.MemberNumber)
        .map((c) => ({ character: c, name: c.Nickname || c.Name }));
});

async function save(from: Character, whose: string): Promise<void> {
    const name = await modalPrompt(`Save the restraints ${whose} as a set. What is it called?`, "", 60);
    if (name === null) {
        return;
    }
    const set = bets.saveWorn(from, name);
    note.value = set ? "" : "There are no restraints to save.";
    open.value = set?.id ?? open.value;
    touch();
}
function fromSelect(event: Event): void {
    const select = event.target as HTMLSelectElement;
    const person = people.value[Number(select.value)];
    select.value = "";
    if (person) {
        void save(person.character, `${person.name} is wearing`);
    }
}
/** The set that is being put together and not saved yet. */
const fresh = ref<{ items: SetItem[]; cursed?: SetItem["group"] } | null>(null);
async function saveFresh(): Promise<void> {
    const name = await modalPrompt("What is this set called?", "", 60);
    if (name === null || !fresh.value) {
        return;
    }
    const set = bets.saveSet(name, fresh.value.items);
    if (set) {
        bets.changeSet(set.id, { cursed: fresh.value.cursed });
        fresh.value = null;
    }
    touch();
}
function change(set: RestraintSet, items: SetItem[], cursed?: SetItem["group"]): void {
    bets.changeSet(set.id, { items, cursed });
    touch();
}
async function remove(set: RestraintSet): Promise<void> {
    if (await modalConfirm(`Delete the set "${set.name}"?`)) {
        bets.changeSet(set.id, null);
        touch();
    }
}

const BUTTON = "rounded-md bg-surface px-3 py-1 hover:bg-surface-hover disabled:opacity-50";
const BORDER = "border: 1px solid var(--bcs-border);";
</script>

<template>
    <section class="flex flex-col gap-3">
        <h2 class="text-lg font-semibold">Your sets of restraints</h2>
        <p class="text-fg-dim">Save restraints here to bet with them, or put your own together from your items and crafts. Make one piece cursed, and it brings all the others along once it is worn.</p>
        <div class="flex flex-wrap items-center gap-2">
            <button :class="BUTTON" :style="BORDER" :disabled="sets.length >= MAX_SETS" @click="save(me, 'you are wearing')">Save what I am wearing</button>
            <select v-if="people.length > 0" :disabled="sets.length >= MAX_SETS" aria-label="Save what somebody else is wearing" @change="fromSelect($event)">
                <option value="">Save what someone else wears</option>
                <option v-for="(person, i) in people" :key="i" :value="i">{{ person.name }}</option>
            </select>
            <button :class="BUTTON" :style="BORDER" :disabled="sets.length >= MAX_SETS || fresh !== null" @click="fresh = { items: [] }">Pick items yourself</button>
        </div>
        <p v-if="note" style="color: var(--bcs-owner);">{{ note }}</p>
        <div v-if="fresh" class="flex flex-col gap-3 rounded-lg bg-surface p-3">
            <ItemsEditor :items="fresh.items" :cursed="fresh.cursed" @change="(items, cursed) => fresh = { items, cursed }" />
            <div class="flex gap-3">
                <button class="rounded-md px-4 py-1.5 font-semibold disabled:opacity-50" style="background: var(--bcs-fill); color: var(--bcs-on-accent);" :disabled="fresh.items.length === 0" @click="saveFresh()">Save this set</button>
                <button :class="BUTTON" :style="BORDER" @click="fresh = null">Cancel</button>
            </div>
        </div>

        <div v-for="set in sets" :key="set.id" class="flex flex-col gap-3 py-2" style="border-bottom: 1px solid var(--bcs-border);">
            <button class="flex items-baseline gap-3 text-left" :aria-expanded="open === set.id" @click="open = open === set.id ? null : set.id">
                <span class="min-w-0 flex-1 truncate font-semibold">{{ set.name }}</span>
                <span v-if="set.cursed" class="text-sm text-accent">Cursed</span>
                <span class="text-sm text-fg-dim">{{ set.items.length }} item{{ set.items.length === 1 ? "" : "s" }}</span>
            </button>
            <template v-if="open === set.id">
                <ItemsEditor class="pl-3" :items="set.items" :cursed="set.cursed" @change="(items, cursed) => change(set, items, cursed)" />
                <button class="self-start pl-3 text-fg-dim underline underline-offset-2 hover:text-fg" @click="remove(set)">Delete this set</button>
            </template>
        </div>
    </section>
</template>
