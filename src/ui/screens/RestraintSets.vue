<script setup lang="ts">
import { computed, ref } from "vue";
import { modalConfirm, modalPrompt } from "@/gui/Modal";
import { useBcsVersion } from "@/ui/composables";
import ClothesList from "@/ui/components/ClothesList.vue";
import OutfitFiles from "@/ui/components/OutfitFiles.vue";
import OutfitPicture from "@/ui/components/OutfitPicture.vue";
import SaveWorn from "@/ui/components/SaveWorn.vue";
import ItemsEditor from "@/ui/screens/ItemsEditor.vue";
import { MAX_SETS } from "@/modules/Bets";
import { piecesText } from "@/system/bets/BetTypes";
import { outfitFromCode } from "@/system/bets/Outfit";
import { outfitToCode } from "@/system/bets/OutfitFile";
import { copyText } from "@/utils/ExportImport";
import type Bets from "@/modules/Bets";
import type { ClothItem } from "@/system/bets/Outfit";
import type { RestraintSet, SetItem } from "@/system/bets/BetTypes";

/** The player's saved outfits and restraints, ready to be put on the table. */
const { version, touch, core } = useBcsVersion();
const bets = core.ModuleManager.getModule<Bets>("bets")!;

const sets = computed(() => {
    version.value;
    return [...bets.Sets];
});
/** Templates only know what is declared here, not what belongs to the game. */
const me = Player.MemberNumber!;
const open = ref<string | null>(null);
/** With many of them there is a field to find one. */
const search = ref("");
const searchable = computed(() => sets.value.length > 8);
const note = ref("");

/** Clicking one of the two ways to add something closes the other. */
const pasting = ref(false);
const code = ref("");
async function savePasted(): Promise<void> {
    const worn = outfitFromCode(code.value);
    if (!worn) {
        note.value = "That is not the code of an outfit. BCS reads the ones that BCX, WCE and BCOM make.";
        return;
    }
    note.value = "";
    const name = await modalPrompt("What is this outfit called?", "", 60);
    if (name !== null && kept(bets.saveWorn(worn, name, true))) {
        pasting.value = false;
        code.value = "";
    }
}
/** Shows the new set, or why there is none. */
function kept(set: RestraintSet | string): boolean {
    note.value = typeof set === "string" ? set : "";
    if (typeof set !== "string") {
        open.value = set.id;
        search.value = "";
    }
    touch();
    return typeof set !== "string";
}
/** The set that is being put together and not saved yet. */
const fresh = ref<{ items: SetItem[]; cursed?: SetItem["group"] } | null>(null);
async function saveFresh(): Promise<void> {
    const name = await modalPrompt("What is this set called?", "", 60);
    if (name === null || !fresh.value) {
        return;
    }
    const { items, cursed } = fresh.value;
    const set = bets.saveSet(name, items);
    if (kept(set) && typeof set !== "string") {
        bets.changeSet(set.id, { cursed });
        fresh.value = null;
    }
}
function change(set: RestraintSet, items: SetItem[], cursed?: SetItem["group"]): void {
    note.value = bets.changeSet(set.id, { items, cursed }) ? "" : "There is no room for that. Delete a set first.";
    touch();
}
function takeOut(set: RestraintSet, piece: ClothItem): void {
    bets.changeSet(set.id, { clothes: set.clothes!.filter((other) => other !== piece) });
    touch();
}
const contents = (set: RestraintSet): string => [
    ...(set.clothes ? [piecesText(set.clothes.length)] : []),
    ...(set.items.length > 0 ? [`${set.items.length} restraint${set.items.length === 1 ? "" : "s"}`] : []),
].join(", ");
/** Which one was copied last. */
const copied = ref<string | null>(null);
async function copy(set: RestraintSet): Promise<void> {
    const text = outfitToCode(set);
    if (await copyText(text)) {
        copied.value = set.id;
    } else {
        await modalPrompt("Copy the code:", text, 200_000);
    }
}
const shown = computed(() => (searchable.value ? sets.value.filter((set) => set.name.toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase())) : sets.value));
async function remove(set: RestraintSet): Promise<void> {
    if (await modalConfirm(`Delete "${set.name}"?`)) {
        bets.changeSet(set.id, null);
        touch();
    }
}

const BUTTON = "rounded-md bg-surface px-3 py-1 hover:bg-surface-hover disabled:opacity-50";
const BORDER = "border: 1px solid var(--bcs-border);";
</script>

<template>
    <section class="flex flex-col gap-3">
        <h2 class="text-lg font-semibold">Your outfits and restraints</h2>
        <p class="text-fg-dim">Save what somebody here is wearing, or put restraints together yourself, and bet with it. Whoever loses an outfit wears it until the bet is over, and then gets their own clothes back.</p>
        <SaveWorn v-if="sets.length < MAX_SETS" @saved="kept($event)" />
        <div class="flex flex-wrap items-center gap-2">
            <button :class="BUTTON" :style="BORDER" :disabled="sets.length >= MAX_SETS || fresh !== null" @click="fresh = { items: [] }; pasting = false">Pick restraints yourself</button>
            <button :class="BUTTON" :style="BORDER" :disabled="sets.length >= MAX_SETS || pasting" @click="pasting = true; fresh = null">Paste an outfit code</button>
        </div>
        <p v-if="sets.length >= MAX_SETS" class="text-sm text-fg-dim">{{ MAX_SETS }} is the most there can be. Delete one to save another.</p>
        <p v-if="note" role="status" style="color: var(--bcs-owner);">{{ note }}</p>
        <div v-if="pasting" class="flex flex-col gap-3 rounded-lg bg-surface p-3">
            <p class="text-sm text-fg-dim">BCX, WCE and BCOM can copy an outfit as a code. Paste it here to bet with it.</p>
            <textarea v-model="code" rows="3" placeholder="Paste the code here" aria-label="Outfit code" />
            <div class="flex gap-3">
                <button class="rounded-md px-4 py-1.5 font-semibold disabled:opacity-50" style="background: var(--bcs-fill); color: var(--bcs-on-accent);" :disabled="code.trim() === ''" @click="savePasted()">Save this outfit</button>
                <button :class="BUTTON" :style="BORDER" @click="pasting = false; code = ''; note = ''">Cancel</button>
            </div>
        </div>
        <div v-if="fresh" class="flex flex-col gap-3 rounded-lg bg-surface p-3">
            <ItemsEditor :items="fresh.items" :cursed="fresh.cursed" @change="(items, cursed) => fresh = { items, cursed }" />
            <div class="flex gap-3">
                <button class="rounded-md px-4 py-1.5 font-semibold disabled:opacity-50" style="background: var(--bcs-fill); color: var(--bcs-on-accent);" :disabled="fresh.items.length === 0" @click="saveFresh()">Save this set</button>
                <button :class="BUTTON" :style="BORDER" @click="fresh = null">Cancel</button>
            </div>
        </div>

        <input v-if="searchable" v-model="search" type="text" class="w-full max-w-sm" placeholder="Find an outfit" aria-label="Find an outfit">
        <div v-for="set in shown" :key="set.id" class="flex flex-col gap-3 py-2" style="border-bottom: 1px solid var(--bcs-border);">
            <button class="flex items-baseline gap-3 text-left" :aria-expanded="open === set.id" @click="open = open === set.id ? null : set.id">
                <span class="min-w-0 flex-1 truncate font-semibold">{{ set.name }}</span>
                <span v-if="set.cursed" class="text-sm text-accent">Cursed</span>
                <span class="text-sm text-fg-dim">{{ contents(set) }}</span>
                <span class="text-fg-dim" aria-hidden="true">{{ open === set.id ? "&#8722;" : "+" }}</span>
            </button>
            <template v-if="open === set.id">
                <div v-if="set.clothes" class="flex flex-wrap gap-4 pl-3">
                    <OutfitPicture :who="me" :items="set.items" :clothes="set.clothes" :name="set.name" />
                    <ClothesList class="min-w-60 flex-1" :clothes="set.clothes" @remove="takeOut(set, $event)" />
                </div>
                <span v-if="set.clothes" class="pl-3">Restraints</span>
                <ItemsEditor class="pl-3" :items="set.items" :cursed="set.cursed" :outfit="set.clothes !== undefined" @change="(items, cursed) => change(set, items, cursed)" />
                <div class="flex flex-wrap gap-x-5 gap-y-1 pl-3">
                    <button class="text-fg-dim underline underline-offset-2 hover:text-fg" title="BCX, WCE and BCOM can read it too" @click="copy(set)">{{ copied === set.id ? "Copied" : "Copy as a code" }}</button>
                    <button class="text-fg-dim underline underline-offset-2 hover:text-fg" @click="remove(set)">Delete {{ set.clothes ? "this outfit" : "this set" }}</button>
                </div>
            </template>
        </div>
        <div class="flex flex-col gap-2 pt-2">
            <h3 class="font-semibold">Keep a copy</h3>
            <p class="text-sm text-fg-dim">Your outfits are saved with your account in the game, so they are there on every computer. A file is one more copy, just for you. BCS also loads backups of BCOM.</p>
            <OutfitFiles />
        </div>
    </section>
</template>
