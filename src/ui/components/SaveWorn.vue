<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { modalPrompt } from "@/gui/Modal";
import { useBcsVersion } from "@/ui/composables";
import { peopleInSight } from "@/utils/MemberSelect";
import type Bets from "@/modules/Bets";
import type { RestraintSet } from "@/system/bets/BetTypes";

/** Saves what somebody here is wearing. At the table it is always the complete outfit. */
const props = defineProps<{ outfitOnly?: boolean }>();
const emit = defineEmits<{ saved: [set: RestraintSet] }>();
const { version, touch, core } = useBcsVersion();
const bets = core.ModuleManager.getModule<Bets>("bets")!;

const others = computed(() => {
    version.value;
    return peopleInSight().filter((c) => !c.isPlayer()).map((c) => ({ member: c.MemberNumber, name: c.Nickname }));
});
const complete = ref(true);
const me = Player.MemberNumber!;
/** Mostly it is somebody else who got dressed up; 0 = not chosen yet. */
const likely = (): number => (others.value.length === 0 ? me : others.value.length === 1 ? others.value[0]!.member : 0);
const from = ref(likely());
watch(others, (people) => {
    // Whoever was chosen left, or cannot be seen any more
    if (from.value !== me && !people.some((person) => person.member === from.value)) {
        from.value = likely();
    }
});
const note = ref("");

async function save(): Promise<void> {
    const who = Number(from.value);
    const name = await modalPrompt(`${props.outfitOnly || complete.value ? "What is this outfit called?" : "What is this set of restraints called?"}`, "", 60);
    if (name === null) {
        return;
    }
    const wearer = peopleInSight().find((c) => c.MemberNumber === who)?.Character;
    const set = wearer ? bets.saveWorn(wearer.Appearance, name, props.outfitOnly || complete.value) : "You don't see them here any more.";
    note.value = typeof set === "string" ? set : "";
    if (typeof set !== "string") {
        emit("saved", set);
    }
    touch();
}
</script>

<template>
    <div class="flex flex-col gap-2">
        <div class="flex flex-wrap items-center gap-2">
            <span>Save</span>
            <select v-if="!outfitOnly" v-model="complete" aria-label="What to save">
                <option :value="true">the complete outfit</option>
                <option :value="false">only the restraints</option>
            </select>
            <span v-else>the outfit</span>
            <span>of</span>
            <select v-model="from" aria-label="Whose">
                <option v-if="from === 0" :value="0">Choose somebody</option>
                <option v-for="person in others" :key="person.member" :value="person.member">{{ person.name }}</option>
                <option :value="me">myself</option>
            </select>
            <button class="rounded-md bg-surface px-3 py-1 hover:bg-surface-hover disabled:opacity-50" style="border: 1px solid var(--bcs-border);" :disabled="from === 0" @click="save()">Save</button>
        </div>
        <p v-if="note" role="status" style="color: var(--bcs-owner);">{{ note }}</p>
    </div>
</template>
