<script setup lang="ts">
import { computed, ref } from "vue";
import { modalConfirm, modalPrompt } from "@/gui/Modal";
import { useBcsVersion } from "@/ui/composables";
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
const crafts = computed(() => {
    version.value;
    return bets.crafts();
});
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
function newFromCraft(event: Event): void {
    const item = pick(event);
    if (item) {
        open.value = bets.saveSet(item.name, [item])?.id ?? null;
        touch();
    }
}
function pick(event: Event): SetItem | undefined {
    const select = event.target as HTMLSelectElement;
    const item = crafts.value[Number(select.value)];
    select.value = "";
    return item;
}
function addCraft(set: RestraintSet, event: Event): void {
    const item = pick(event);
    if (item) {
        bets.changeSet(set.id, { items: [...set.items.filter((i) => i.group !== item.group), item] });
        touch();
    }
}
function drop(set: RestraintSet, item: SetItem): void {
    bets.changeSet(set.id, { items: set.items.filter((i) => i.group !== item.group) });
    touch();
}
function curse(set: RestraintSet, event: Event): void {
    bets.changeSet(set.id, { cursed: ((event.target as HTMLSelectElement).value || undefined) as SetItem["group"] | undefined });
    touch();
}
async function remove(set: RestraintSet): Promise<void> {
    if (await modalConfirm(`Delete the set "${set.name}"?`)) {
        bets.changeSet(set.id, null);
        touch();
    }
}
const place = (item: SetItem): string => AssetGroupGet(Player.AssetFamily, item.group)?.Description ?? item.group;

const BUTTON = "rounded-md bg-surface px-3 py-1 hover:bg-surface-hover disabled:opacity-50";
const BORDER = "border: 1px solid var(--bcs-border);";
</script>

<template>
    <section class="flex flex-col gap-3">
        <h2 class="text-lg font-semibold">Your sets of restraints</h2>
        <p class="text-fg-dim">Save restraints here to bet with them, crafted ones too. Make one piece cursed, and it brings all the others along once it is worn.</p>
        <div class="flex flex-wrap items-center gap-2">
            <button :class="BUTTON" :style="BORDER" :disabled="sets.length >= MAX_SETS" @click="save(Player, 'you are wearing')">Save what I am wearing</button>
            <select v-if="people.length > 0" :disabled="sets.length >= MAX_SETS" aria-label="Save what somebody else is wearing" @change="fromSelect($event)">
                <option value="">Save what someone else wears</option>
                <option v-for="(person, i) in people" :key="i" :value="i">{{ person.name }}</option>
            </select>
            <select v-if="crafts.length > 0" :disabled="sets.length >= MAX_SETS" aria-label="Start with a crafted item" @change="newFromCraft($event)">
                <option value="">Start with a crafted item</option>
                <option v-for="(item, i) in crafts" :key="i" :value="i">{{ item.name }}</option>
            </select>
        </div>
        <p v-if="note" style="color: var(--bcs-owner);">{{ note }}</p>

        <div v-for="set in sets" :key="set.id" class="flex flex-col gap-3 py-2" style="border-bottom: 1px solid var(--bcs-border);">
            <button class="flex items-baseline gap-3 text-left" :aria-expanded="open === set.id" @click="open = open === set.id ? null : set.id">
                <span class="min-w-0 flex-1 truncate font-semibold">{{ set.name }}</span>
                <span v-if="set.cursed" class="text-sm text-accent">Cursed</span>
                <span class="text-sm text-fg-dim">{{ set.items.length }} item{{ set.items.length === 1 ? "" : "s" }}</span>
            </button>
            <template v-if="open === set.id">
                <ul class="flex flex-col gap-1 pl-3">
                    <li v-for="item in set.items" :key="item.group" class="flex items-center gap-3">
                        <span class="min-w-0 flex-1 truncate">{{ item.name }} <span class="text-sm text-fg-dim">{{ place(item) }}</span></span>
                        <button class="text-sm text-fg-dim underline underline-offset-2 hover:text-fg" :aria-label="`Remove ${item.name}`" @click="drop(set, item)">Remove</button>
                    </li>
                </ul>
                <div class="flex flex-wrap items-center gap-3 pl-3">
                    <label class="flex items-center gap-2">
                        <span>Cursed piece</span>
                        <select :value="set.cursed ?? ''" @change="curse(set, $event)">
                            <option value="">None, all go on together</option>
                            <option v-for="item in set.items" :key="item.group" :value="item.group">{{ item.name }}</option>
                        </select>
                    </label>
                    <select v-if="crafts.length > 0" aria-label="Add a crafted item" @change="addCraft(set, $event)">
                        <option value="">Add a crafted item</option>
                        <option v-for="(item, i) in crafts" :key="i" :value="i">{{ item.name }}</option>
                    </select>
                    <span class="flex-1"></span>
                    <button class="text-fg-dim underline underline-offset-2 hover:text-fg" @click="remove(set)">Delete this set</button>
                </div>
            </template>
        </div>
    </section>
</template>
