<script setup lang="ts">
import { placeName } from "@/utils/Places";
import { computed, ref } from "vue";
import { useBcsVersion } from "@/ui/composables";
import type Bets from "@/modules/Bets";
import type { SetItem } from "@/system/bets/BetTypes";

/** A few items, picked one by one from the player's own things: one per body part. */
const props = defineProps<{
    items: SetItem[];
    cursed?: SetItem["group"];
    /** There are clothes with it, so even one piece can bring something along */
    outfit?: boolean;
    /** What is in a place already, or null when something can go there */
    taken?: (group: SetItem["group"]) => string | null;
}>();
const emit = defineEmits<{ change: [items: SetItem[], cursed: SetItem["group"] | undefined] }>();
const { core } = useBcsVersion();
const bets = core.ModuleManager.getModule<Bets>("bets")!;

const byName = (a: SetItem, b: SetItem): number => a.name.localeCompare(b.name);
const crafts = bets.crafts().sort(byName);
const own = bets.inventory().sort(byName);
const places = [...new Set([...crafts, ...own].map((item) => item.group))]
    .map((group) => ({ group, name: placeName(group) }))
    .sort((a, b) => a.name.localeCompare(b.name));

const place = ref<string>("");
const search = ref("");
const fits = (item: SetItem): boolean => (place.value === "" || item.group === place.value)
    && item.name.toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase());
/** Nothing before there is something to go by: the whole inventory is thousands of items. */
const found = computed(() => {
    const all = place.value === "" && search.value.trim() === "";
    return [...crafts.filter(fits).map((item) => ({ item, crafted: true })), ...(all ? [] : own.filter(fits)).map((item) => ({ item, crafted: false }))].slice(0, 80)
        .map((entry) => ({ ...entry, there: props.taken?.(entry.item.group) ?? null }));
});

function change(items: SetItem[], cursed = props.cursed): void {
    emit("change", items, items.some((item) => item.group === cursed) ? cursed : undefined);
}
function add(item: SetItem): void {
    change([...props.items.filter((i) => i.group !== item.group), item]);
}
function curse(event: Event): void {
    const group = (event.target as HTMLSelectElement).value;
    emit("change", props.items, props.items.find((item) => item.group === group)?.group);
}
</script>

<template>
    <div class="flex flex-col gap-3">
        <ul v-if="items.length > 0" class="flex flex-col gap-1">
            <li v-for="item in items" :key="item.group" class="flex items-center gap-3">
                <span class="min-w-0 flex-1 truncate">{{ item.name }} <span class="text-sm text-fg-dim">{{ placeName(item.group) }}</span></span>
                <button class="text-sm text-fg-dim underline underline-offset-2 hover:text-fg" :aria-label="`Remove ${item.name}`" @click="change(items.filter((i) => i !== item))">Remove</button>
            </li>
        </ul>
        <label v-if="items.length > (outfit ? 0 : 1)" class="flex flex-wrap items-center gap-2" title="It goes on alone. A moment later it brings all the rest.">
            <span>Cursed piece</span>
            <select :value="cursed ?? ''" @change="curse($event)">
                <option value="">None, everything goes on together</option>
                <option v-for="item in items" :key="item.group" :value="item.group">{{ item.name }}</option>
            </select>
        </label>
        <div class="flex flex-wrap gap-2">
            <select v-model="place" aria-label="Body part">
                <option value="">Body part</option>
                <option v-for="p in places" :key="p.group" :value="p.group">{{ p.name }}</option>
            </select>
            <input v-model="search" class="min-w-0 flex-1" type="text" placeholder="Find an item" aria-label="Find an item">
        </div>
        <p v-if="!place && !search" class="text-sm text-fg-dim">Pick a body part or type a name to see everything you own.{{ crafts.length > 0 ? " Your crafted items are listed already." : "" }}</p>
        <div v-if="found.length > 0" class="flex max-h-52 flex-col overflow-y-auto">
            <button
                v-for="{ item, crafted, there } in found"
                :key="`${crafted}${item.group}${item.asset}${item.name}`"
                class="flex items-baseline gap-3 rounded px-2 py-1 text-left enabled:hover:bg-surface-hover disabled:opacity-50"
                :disabled="there !== null"
                :title="there === null ? undefined : `Not possible: ${there} is there already`"
                @click="add(item)"
            >
                <span class="min-w-0 flex-1 truncate">{{ item.name }}</span>
                <span class="text-sm text-fg-dim">{{ there !== null ? "Taken, " : item.once ? "LSCG curse, " : crafted ? "Crafted, " : "" }}{{ placeName(item.group) }}</span>
            </button>
        </div>
        <p v-else-if="place || search" class="text-fg-dim">You own nothing like that.</p>
    </div>
</template>
