<script setup lang="ts">
import { computed } from "vue";
import { bcsCharacter, isDominant, useBcsVersion } from "@/ui/composables";
import { RoleNames } from "@/system/Roles";
import { SendBCSMessage } from "@/utils/Messaging";
import type Authority from "@/modules/Authority";
import SwitchBox from "@/ui/components/SwitchBox.vue";

const props = defineProps<{ member?: number }>();
const { version, touch, core } = useBcsVersion();

const authority = core.ModuleManager.getModule<Authority>("authority")!;
const character = bcsCharacter(props.member);
const remote = props.member !== undefined;

const canEdit = computed(() => {
    version.value;
    const permission = authority.EditPermission;
    if (remote) {
        return permission !== null && character !== null
            && (authority.remoteHasPermission(character, permission) ?? false);
    }
    return !permission || (authority.hasPermission(Player.MemberNumber ?? -1, permission) ?? true);
});

const defs = computed(() => {
    version.value;
    return authority.PermissionDefs;
});

/** The permissions are worded for the wearer; on somebody else's page they are about them. */
function labelOf(label: string): string {
    return remote ? label.replace(/\bmy\b/g, "their").replace(/\bme\b/g, "them").replace(/\bI use\b/g, "they use") : label;
}
const WHO = props.member === undefined ? "me" : "them";
/** By what a permission is about, told by the part of BCS it belongs to; whatever is new lands in the last one. */
const TOPICS: { title: string; parts: string[] }[] = [
    { title: `Playing with ${WHO}`, parts: ["rules", "curses", "commands", "bets"] },
    { title: "Who is in control", parts: ["authority", "roles", "core"] },
    { title: `Looking at ${WHO}`, parts: [] },
];
const groups = computed(() => {
    const topicOf = (id: string) => TOPICS.find((t) => t.parts.includes(id.split(".")[0]!)) ?? TOPICS[TOPICS.length - 1]!;
    return TOPICS.map((topic) => ({ title: topic.title, items: defs.value.filter((def) => topicOf(def.id) === topic) }))
        .filter((group) => group.items.length > 0);
});

/** With the Dominant setup the owner has no control either, so "BC Owner" is nobody at all. Looking they always may. */
const dominant = computed(() => {
    version.value;
    return isDominant(core, props.member);
});
function roleLabel(role: string, id: string): string {
    return dominant.value && role === "BC Owner" && !id.endsWith(".view") ? "Nobody" : role;
}

function get(name: string): unknown {
    version.value;
    if (remote) {
        return character?.BCSData?.["authority"]?.[name]
            ?? authority.Settings.find((s) => s.name === name)?.default;
    }
    return authority.getSetting(name);
}

function set(name: string, value: unknown): void {
    if (!canEdit.value) {
        return;
    }
    if (remote) {
        // No optimistic write; the target's change-broadcast updates the mirror
        SendBCSMessage({ message: "SettingCommand", module: "authority", name, value }, props.member!);
        return;
    }
    authority.setSetting(name, value);
    touch();
}

function roleOf(id: string): string {
    return String(get(`${id}.role`) ?? "Public");
}

function selfOf(id: string): boolean {
    return get(`${id}.self`) === true;
}

function setRole(id: string, event: Event): void {
    set(`${id}.role`, (event.target as HTMLSelectElement).value);
}

function toggleSelf(id: string): void {
    set(`${id}.self`, !selfOf(id));
}
</script>

<template>
    <div class="@container flex flex-col gap-4">
        <p class="max-w-3xl text-fg-dim">
            The menu on the right says who may do it: people with that role, and everyone above it. Public means everyone. The switch says whether {{ remote ? "they" : "you" }} may do it {{ remote ? "themselves" : "yourself" }}. Whoever may change {{ remote ? "their" : "your" }} rules or curses can look into {{ remote ? "their" : "your" }} BCS too. {{ !dominant ? "The owner always may."
                : remote ? "Their setup is Dominant, so most of it says Nobody until they allow more." : `Your setup is Dominant, so most of it says Nobody until you allow more.${authority.OwnerLeftOut ? " For your owner, there is a button at the top of your BCS." : ""}` }}
        </p>
        <div class="gap-x-11 @3xl:columns-2">
            <section
                v-for="group in groups"
                :key="group.title"
                class="mb-6 break-inside-avoid"
            >
                <div class="flex items-baseline gap-4 px-1 pb-1.5">
                    <h2 class="min-w-0 flex-1 text-lg font-semibold">{{ group.title }}</h2>
                    <span class="w-40 text-sm text-fg-dim">From this role up</span>
                    <span class="w-12 text-center text-sm text-fg-dim">{{ remote ? "Them" : "Me" }}</span>
                </div>
                <div
                    v-for="def in group.items"
                    :key="def.id"
                    class="flex items-center gap-4 px-1 py-2 hover:bg-surface"
                    :class="{ 'opacity-60': !canEdit }"
                    style="border-top: 1px solid var(--bcs-border);"
                >
                    <span class="min-w-0 flex-1">{{ labelOf(def.label) }}</span>
                    <select class="w-40" :aria-label="labelOf(def.label)" :disabled="!canEdit" :value="roleOf(def.id)" @change="setRole(def.id, $event)">
                        <option v-for="name in RoleNames" :key="name" :value="name">{{ roleLabel(name, def.id) }}</option>
                    </select>
                    <span class="flex w-12 justify-center">
                        <SwitchBox role="switch" :aria-label="`${labelOf(def.label)}, ${remote ? 'themselves' : 'myself'}`"
                            :on="selfOf(def.id)" :disabled="!canEdit"
                            @flip="toggleSelf(def.id)"
                        />
                    </span>
                </div>
            </section>
        </div>
        <p v-if="!canEdit" class="px-3 text-sm text-fg-dim">
            You may look, but not change anything here.
        </p>
    </div>
</template>
