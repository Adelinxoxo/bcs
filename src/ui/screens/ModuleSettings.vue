<script setup lang="ts">
import { computed, inject, onMounted } from "vue";
import { PICKER_KEY } from "@/ui/picker";
import { bcsCharacter, useBcsVersion } from "@/ui/composables";
import SettingRow from "@/ui/components/SettingRow.vue";
import { membersValue } from "@/system/gui/Settings";
import { SendBCSMessage } from "@/utils/Messaging";
import type { AnySetting } from "@/system/gui/Settings";
import type Authority from "@/modules/Authority";
import type DataSync from "@/modules/DataSync";
import type Pet from "@/modules/Pet";

const props = defineProps<{ slug: string; member?: number }>();
const picker = inject(PICKER_KEY)!;
const { version, touch, core } = useBcsVersion();
const module = core.ModuleManager.getModule(props.slug);
const character = bcsCharacter(props.member);
const remote = props.member !== undefined;

const settings = computed(() => module?.Settings ?? []);

/**
 * Settings grouped by their declared category (first-appearance order,
 * untagged settings leading). A module without categories renders the
 * classic single list.
 */
const groups = computed(() => {
    const byTitle = new Map<string, AnySetting[]>();
    for (const setting of settings.value) {
        const title = setting.category ?? "";
        const list = byTitle.get(title);
        if (list) {
            list.push(setting);
        } else {
            byTitle.set(title, [setting]);
        }
    }
    const result = [...byTitle.entries()].map(([title, items]) => ({ title, items }));
    result.sort((a, b) => (a.title === "" ? -1 : b.title === "" ? 1 : 0));
    return result;
});
const grouped = computed(() => groups.value.some((g) => g.title !== ""));

onMounted(() => {
    // Private modules' settings are not in the public mirror - ask the
    // target for a fresh view (the response bumps the version)
    if (character && module && !module.Config.PublicData) {
        core.ModuleManager.getModule<DataSync>("data-sync")
            ?.requestModuleSettings(module.Slug, character.MemberNumber);
    }
});

const canEdit = computed(() => {
    version.value;
    const permission = module?.EditPermission;
    const authority = core.ModuleManager.getModule<Authority>("authority");
    if (remote) {
        if (!module || !permission || !character) {
            return false;
        }
        return authority?.remoteHasPermission(character, permission) ?? false;
    }
    if (!module || !permission) {
        return true;
    }
    return authority?.hasPermission(Player.MemberNumber ?? -1, permission) ?? true;
});

function value(setting: AnySetting): unknown {
    version.value;
    if (remote) {
        return character?.BCSData?.[props.slug]?.[setting.name] ?? setting.default;
    }
    return module?.getSetting(setting.name);
}

function isActive(setting: AnySetting): boolean {
    version.value;
    // active() reads OUR data and is meaningless on a remote view
    return canEdit.value && (remote || (setting.active?.() ?? true));
}

function set(setting: AnySetting, newValue: unknown): void {
    if (!module || !isActive(setting)) {
        return;
    }
    if (remote) {
        // No optimistic write; the target's fresh view/broadcast updates us
        SendBCSMessage({
            message: "SettingCommand",
            module: props.slug,
            name: setting.name,
            value: newValue,
        }, props.member!);
        return;
    }
    const previous = module.getSetting(setting.name);
    module.setSetting(setting.name, newValue);
    (setting as { onSet?: (v: unknown, p: unknown) => void }).onSet?.(newValue, previous);
    touch();
}

function pickMembers(setting: AnySetting): void {
    void picker.pickMembers({
        title: setting.label,
        initial: membersValue(value(setting)),
    }).then((members) => {
        if (members !== null) {
            set(setting, members);
        }
    });
}

const isPetModule = computed(() => props.slug === "pet" && !remote);
function refillPet(): void {
    if (canEdit.value) {
        core.ModuleManager.getModule<Pet>("pet")?.refill();
        touch();
    }
}
</script>

<template>
    <div v-if="module" :class="grouped ? '@container flex flex-col gap-1' : 'flex max-w-3xl flex-col gap-1'">
        <div v-if="grouped" class="gap-x-11 @3xl:columns-2">
            <section
                v-for="group in groups"
                :key="group.title"
                class="mb-6 break-inside-avoid"
            >
                <h2 v-if="group.title" class="pb-1.5 text-lg font-semibold">{{ group.title }}</h2>
                <SettingRow
                    v-for="setting in group.items"
                    :key="setting.name"
                    class="rounded-none!"
                    style="border-top: 1px solid var(--bcs-border);"
                    :setting="setting"
                    :value="value(setting)"
                    :disabled="!isActive(setting)"
                    @update="set(setting, $event)"
                    @pick-members="pickMembers(setting)"
                />
            </section>
        </div>
        <template v-else>
            <SettingRow
                v-for="setting in settings"
                :key="setting.name"
                :setting="setting"
                :value="value(setting)"
                :disabled="!isActive(setting)"
                @update="set(setting, $event)"
                @pick-members="pickMembers(setting)"
            />
        </template>

        <div v-if="isPetModule" class="mt-3 flex justify-start px-3">
            <button
                class="rounded-lg bg-surface px-4 py-2 hover:bg-surface-hover disabled:opacity-50"
                style="border: 1px solid var(--bcs-border);"
                :disabled="!canEdit"
                title="Top every need back up to 100% (/bcs pet refill works too)"
                @click="refillPet()"
            >Refill all stats</button>
        </div>
        <p v-if="remote && !canEdit" class="mt-3 px-3 text-sm text-fg-dim">
            {{ module.Config.PublicData
                ? "You may look, but not change anything here."
                : "Only people who may change this see how it is set. What you see here is how it is at the start." }}
        </p>
    </div>
</template>
