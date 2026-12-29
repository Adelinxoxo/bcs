<script setup lang="ts">
import { placeName } from "@/utils/Places";
import { computed, inject } from "vue";
import { NAV_KEY } from "@/ui/nav";
import { isClosed, isDominant, useBcsVersion } from "@/ui/composables";
import DominantNote from "@/ui/components/DominantNote.vue";
import CurseSlot from "@/ui/screens/CurseSlot.vue";
import SlotGrid from "@/ui/screens/SlotGrid.vue";
import { LocalCurseAccess, RemoteCurseAccess } from "@/system/curses/CurseAccess";
import { CURSE_LOCKS } from "@/system/curses/CurseTypes";
import { bcsCharacter } from "@/ui/composables";
import type Authority from "@/modules/Authority";
import type Curses from "@/modules/Curses";
import SwitchBox from "@/ui/components/SwitchBox.vue";

const props = defineProps<{ member?: number }>();
const nav = inject(NAV_KEY)!;
const { version, touch, core } = useBcsVersion();

const curses = core.ModuleManager.getModule<Curses>("curses")!;
const local = props.member === undefined;
const character = bcsCharacter(props.member);
const dead = computed(() => {
    version.value;
    return !local && (character === null || bcsCharacter(props.member) === null);
});
const access = character
    ? new RemoteCurseAccess(curses, core.ModuleManager.getModule<Authority>("authority"), character)
    : new LocalCurseAccess(curses);

const canEdit = computed(() => {
    version.value;
    return access.canEdit();
});

const dominant = computed(() => {
    version.value;
    return isDominant(core, props.member);
});
const closed = computed(() => {
    version.value;
    return isClosed(props.member);
});
const slots = computed(() => {
    version.value;
    return Object.values(access.slots());
});

function groupLabel(group: string): string {
    return placeName(group);
}

function summary(slot: (typeof slots.value)[number]): string {
    const lockLabel = CURSE_LOCKS.find((l) => l.asset !== "" && l.asset === slot.lock)?.label;
    if (slot.items.length === 0) {
        return slot.allowEmpty ? "Cursed empty" : "Nothing chosen yet";
    }
    return `${slot.items.length} allowed item${slot.items.length === 1 ? "" : "s"}${slot.allowEmpty ? ", may be empty" : ""}`
        + (lockLabel ? `, ${lockLabel.toLocaleLowerCase()}` : "");
}

function openSlot(group: string): void {
    nav.push({ component: CurseSlot, title: `Curse - ${groupLabel(group)}`, props: { group, member: props.member } });
}

function addCurse(): void {
    nav.push({
        component: SlotGrid,
        title: "Curse a body part",
        props: {
            note: "Click a place to curse it. What is worn there now has to stay, exactly as it is. "
                + "A place with nothing on it has to stay empty. Purple is cursed already, green has something on.",
            slotState: (group: AssetGroup) => {
                const cursed = access.slot(group.Name) !== undefined;
                if (cursed) {
                    return { disabled: true, hover: "Already cursed", tint: "cursed" as const };
                }
                const worn = InventoryGet(access.subject(), group.Name);
                return {
                    disabled: false,
                    hover: `Currently: ${worn ? (worn.Craft?.Name || worn.Asset.Description) : "empty"}`,
                    tint: worn ? "worn" as const : "empty" as const,
                };
            },
            pick: (group: AssetGroupName) => {
                access.addCurse(group);
                touch();
                nav.pop();
                openSlot(group);
            },
        },
    });
}

const announce = computed(() => {
    version.value;
    return curses.Data.announce !== false;
});

function toggleAnnounce(): void {
    if (canEdit.value) {
        curses.Data.announce = !announce.value;
        touch();
    }
}
</script>

<template>
    <p v-if="dead" class="text-fg-dim">They are no longer in this room.</p>
    <div v-else class="flex h-full flex-col gap-3">
        <div class="flex flex-wrap items-center gap-4">
            <button
                v-if="canEdit && !closed"
                class="rounded-lg px-4 py-2 font-semibold"
                style="background: var(--bcs-fill); color: var(--bcs-on-accent);"
                @click="addCurse()"
            >Curse a body part</button>
            <label v-if="local" class="flex cursor-pointer items-center gap-2" :class="{ 'opacity-50': !canEdit }">
                <SwitchBox
                    class="h-5 w-5"
                    style="accent-color: var(--bcs-accent);"
                    :on="announce"
                    :disabled="!canEdit"
                    @flip="toggleAnnounce()"
                />
                <span>Tell the room when a curse puts something back</span>
            </label>
            <span v-if="!canEdit && !dominant" class="text-sm text-fg-dim">You can look, but not change anything here.</span>
        </div>
        <DominantNote v-if="dominant" what="Curses" :local="local" :closed="closed" />
        <p v-if="slots.length === 0" class="max-w-3xl pt-1 text-fg-dim">
            Nothing is cursed yet.
            <template v-if="canEdit && !closed">Pick a body part, and what is worn there now has to stay. After that you can allow other items too, add a lock, or set conditions for when it is in effect.</template>
        </p>

        <div class="@container min-h-0 flex-1 overflow-y-auto">
            <div class="grid grid-cols-1 content-start gap-x-8 gap-y-0.5 @3xl:grid-cols-2 @6xl:grid-cols-3">
                <button
                    v-for="slot in slots"
                    :key="slot.group"
                    class="flex min-w-0 cursor-pointer items-center text-left gap-3 rounded-lg px-3 py-2.5 hover:bg-surface"
                    @click="openSlot(slot.group)"
                >
                    <span class="min-w-0 flex-1 truncate font-semibold">{{ groupLabel(slot.group) }}</span>
                    <span
                        class="shrink-0 text-sm font-semibold"
                        :style="{ color: access.isOn(slot) ? 'var(--bcs-good)' : 'var(--bcs-text-dim)' }"
                    >{{ access.isOn(slot) ? "On" : "Off" }}</span>
                    <span class="max-w-56 truncate text-sm text-fg-dim">{{ summary(slot) }}</span>
                </button>
            </div>
        </div>
    </div>
</template>
