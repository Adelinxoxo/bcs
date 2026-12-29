<script setup lang="ts">
import { placeName } from "@/utils/Places";
import { computed, inject } from "vue";
import { NAV_KEY } from "@/ui/nav";
import { useBcsVersion } from "@/ui/composables";
import AssetPicker from "@/ui/screens/AssetPicker.vue";
import Conditions from "@/ui/screens/Conditions.vue";
import { LocalCurseAccess, RemoteCurseAccess } from "@/system/curses/CurseAccess";
import { CURSE_LOCKS, lockApplicableFor } from "@/system/curses/CurseTypes";
import { describeConditions } from "@/system/conditions/Conditions";
import { bcsCharacter } from "@/ui/composables";
import { isBodyGroup } from "@/modules/Curses";
import type Authority from "@/modules/Authority";
import type Curses from "@/modules/Curses";
import SwitchBox from "@/ui/components/SwitchBox.vue";

const props = defineProps<{ group: string; member?: number }>();
const nav = inject(NAV_KEY)!;
const { version, touch, core } = useBcsVersion();

const curses = core.ModuleManager.getModule<Curses>("curses")!;
const character = bcsCharacter(props.member);
// A departed remote target must NEVER fall back to local access - group
// names are universal, so the editor would open the viewer's own curse.
const dead = computed(() => {
    version.value;
    return props.member !== undefined && (character === null || bcsCharacter(props.member) === null);
});
const access = character
    ? new RemoteCurseAccess(curses, core.ModuleManager.getModule<Authority>("authority"), character)
    : new LocalCurseAccess(curses);

const slot = computed(() => {
    version.value;
    return access.slot(props.group);
});
const canEdit = computed(() => {
    version.value;
    return access.canEdit();
});

const groupLabel = computed(() =>
    placeName(props.group));

const groupDef = computed(() => AssetGroup.find((g) => g.Name === props.group));
/** Body slots: no padlocks, no catalog picks, and mandatory ones can never be empty. */
const isBody = computed(() => {
    const def = groupDef.value;
    return def !== undefined && isBodyGroup(def);
});
const mayBeEmpty = computed(() => groupDef.value?.AllowNone !== false);

/** Owner/Lover locks only offer when applicable - a stored one stays clearable. */
const lockOptions = computed(() => {
    version.value;
    return CURSE_LOCKS.filter((l) =>
        l.asset === "" || l.asset === slot.value?.lock || lockApplicableFor(access.subject(), l.asset));
});

function set(action: () => void): void {
    if (canEdit.value) {
        action();
        touch();
    }
}

function openConditions(): void {
    nav.push({
        component: Conditions,
        title: `Conditions - ${groupLabel.value}`,
        props: {
            removeLabel: "Lift curse",
            get: () => access.slot(props.group)?.conditions ?? {},
            set: (c: unknown) => access.setConditions(props.group, c as never),
            canEdit: () => access.canEdit(),
        },
    });
}

function addFromCatalog(): void {
    nav.push({
        component: AssetPicker,
        title: `Add item - ${groupLabel.value}`,
        props: {
            group: props.group as AssetGroupName,
            note: "Click an item to allow it here, in any colour and setting. If it has to be exactly one "
                + "version, put it on them first and use \"Allow what is worn now\".",
            pick: (asset: string) => {
                access.addCatalogItem(props.group, asset);
                touch();
            },
        },
    });
}

function removeCurse(): void {
    access.removeCurse(props.group);
    touch();
    nav.pop();
}
</script>

<template>
    <p v-if="dead" class="text-fg-dim">They are no longer in this room.</p>
    <div v-else-if="slot" class="flex max-w-3xl flex-col gap-4">
        <section class="flex flex-col gap-1">
            <label class="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 hover:bg-surface" :class="{ 'opacity-50': !canEdit }">
                <SwitchBox
                    role="switch"
                    :on="access.isOn(slot)" :disabled="!canEdit"
                    @flip="set(() => access.setActive(props.group, !access.isOn(slot!)))"
                />
                <span>The curse is on</span>
            </label>
            <label v-if="mayBeEmpty" class="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 hover:bg-surface" :class="{ 'opacity-50': !canEdit }">
                <SwitchBox
                    role="switch"
                    :on="slot.allowEmpty" :disabled="!canEdit"
                    @flip="set(() => access.setAllowEmpty(props.group, !slot!.allowEmpty))"
                />
                <span>May also be empty</span>
            </label>
            <div v-if="!isBody" class="flex items-center gap-3 rounded-lg px-3 py-2">
                <span>Lock</span>
                <select
                    :disabled="!canEdit"
                    :value="slot.lock ?? ''"
                    @change="set(() => access.setLock(props.group, ($event.target as HTMLSelectElement).value))"
                >
                    <option v-for="lock in lockOptions" :key="lock.asset" :value="lock.asset">{{ lock.label }}</option>
                </select>
            </div>
            <p v-if="slot.addedBy" class="px-3 text-sm text-fg-dim">
                Cursed by {{ slot.addedBy.name }} (#{{ slot.addedBy.member }})
            </p>
        </section>

        <section class="flex items-center gap-3 rounded-lg bg-surface p-3" style="border: 1px solid var(--bcs-border);">
            <button
                class="rounded-lg bg-bg px-3 py-1.5 hover:bg-surface-hover"
                style="border: 1px solid var(--bcs-border);"
                title="When the curse is in effect: place, time and company"
                @click="openConditions()"
            >Conditions</button>
            <span class="min-w-0 flex-1 truncate text-sm text-fg-dim">{{ describeConditions(slot.conditions) }}</span>
        </section>

        <section class="flex flex-col gap-1">
            <h3 class="px-3 text-lg font-semibold">What may be worn here</h3>
            <p v-if="slot.items.length === 0" class="px-3 text-fg-dim">
                {{ mayBeEmpty ? "Nothing. It has to stay empty." : "Nothing chosen yet, so nothing happens." }}
            </p>
            <div
                v-for="(spec, index) in slot.items"
                :key="`${spec.asset}-${index}`"
                class="flex items-center gap-3 rounded-lg px-3 py-2 hover:bg-surface"
            >
                <span class="min-w-0 flex-1 truncate">{{ spec.name }}</span>
                <label class="flex cursor-pointer items-center gap-2 text-sm" :class="{ 'opacity-50': !canEdit }">
                    <SwitchBox
                        role="switch"
                        :on="spec.strict" :disabled="!canEdit"
                        @flip="set(() => access.setStrict(props.group, index, !spec.strict))"
                    />
                    <span title="Color and settings have to stay exactly the same too">Only in this color and setting</span>
                </label>
                <button
                    v-if="canEdit"
                    class="rounded px-2 py-1 text-fg-dim hover:text-accent"
                    title="No longer allowed here"
                    @click="set(() => access.removeItem(props.group, index))"
                >&#10005;</button>
            </div>
        </section>

        <section v-if="canEdit" class="flex flex-wrap gap-2">
            <button
                class="rounded-lg bg-surface px-4 py-2 hover:bg-surface-hover"
                style="border: 1px solid var(--bcs-border);"
                                @click="set(() => access.addCurrentItem(props.group))"
            >Allow what is worn now</button>
            <button
                v-if="!isBody"
                class="rounded-lg bg-surface px-4 py-2 hover:bg-surface-hover"
                style="border: 1px solid var(--bcs-border);"
                                @click="addFromCatalog()"
            >Choose from all items</button>
            <span class="flex-1"></span>
            <button
                class="rounded-lg px-4 py-2"
                style="background: color-mix(in srgb, var(--bcs-danger) 15%, transparent); border: 1px solid var(--bcs-danger); color: var(--bcs-danger);"
                                @click="removeCurse()"
            >Remove this curse</button>
        </section>
    </div>
    <p v-else class="text-fg-dim">One moment...</p>
</template>
