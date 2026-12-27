<script setup lang="ts">
import { computed, inject } from "vue";
import { NAV_KEY } from "@/ui/nav";
import { PICKER_KEY } from "@/ui/picker";
import { modalConfirm, modalInfo } from "@/gui/Modal";
import { useBcsVersion } from "@/ui/composables";
import CommandsView from "@/ui/screens/CommandsView.vue";
import ExportImport from "@/ui/screens/ExportImport.vue";
import ModuleSettings from "@/ui/screens/ModuleSettings.vue";
import Relationships from "@/ui/screens/Relationships.vue";
import RolesView from "@/ui/screens/RolesView.vue";
import RoomsView from "@/ui/screens/RoomsView.vue";
import Setup from "@/ui/screens/Setup.vue";
import StrictView from "@/ui/screens/StrictView.vue";
import EternalView from "@/ui/screens/EternalView.vue";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import type AuthorityModule from "@/modules/Authority";
import type { Component } from "vue";

const props = defineProps<{ member?: number }>();
const nav = inject(NAV_KEY)!;
const { version, touch, core } = useBcsVersion();
const picker = inject(PICKER_KEY)!;
const local = props.member === undefined;

interface Row {
    label: string;
    note: string;
    /** Module behind the row; without one it only exists for the player's own BCS */
    module?: string;
    /** Its own page; without one the module's plain settings open */
    component?: Component;
    /** Does something right away instead of opening a page */
    action?: () => Promise<void>;
}

async function giveKeys(): Promise<void> {
    const authority = core.ModuleManager.getModule<AuthorityModule>("authority");
    if (!authority) {
        return;
    }
    if (authority.keysRefusal() !== null) {
        await modalInfo(authority.KeyHolder ? `${authority.KeyHolder.name} already has your keys.`
            : authority.OwnerOnly ? "Your owner alone controls your BCS right now, so you have no keys to give."
                : "With the Dominant setup nobody controls you, so your keys would do nothing. Pick another setup first, under Settings.");
        return;
    }
    const member = await picker.pickPerson({ title: "Who gets your keys?" });
    const person = member === null ? null : getChatroomCharacter(member);
    if (member === null) {
        return;
    }
    if (!person || person.isPlayer() || person.BCSVersion === null || authority.isOwner(member)) {
        await modalInfo(member === Player.Ownership?.MemberNumber
            ? "Your owner doesn't need your keys: they can always change everything."
            : "They have to be in this room and use BCS.");
        return;
    }
    if (await modalConfirm(`Give ${person.Nickname} the keys of your BCS?\n\n${authority.keysQuestion()}`)) {
        authority.giveKeys(member, person.Nickname);
        touch();
    }
}

const GROUPS: { title: string; rows: Row[] }[] = [
    {
        title: "Who is in control",
        rows: [
            { label: "Setup", note: "Pick who controls you, or let a few questions decide", component: Setup },
            { label: "Give someone your keys", note: "They control your BCS until they give them back", action: giveKeys },
            { label: "Roles", note: "Co-owners, mistresses and roles of your own", module: "roles", component: RolesView },
            { label: "Strict mode and reset", note: local ? "Lock yourself out for a week or more, or delete everything" : "They cannot change anything themselves for a week or more", module: "strict", component: StrictView },
            { label: "Eternal collar", note: "Belong to an owner forever. Once it is on, nobody can take it off", module: "eternal", component: EternalView },
        ],
    },
    {
        title: "More",
        rows: [
            { label: "General", note: "Being asked first, alerts, colors and the window", module: "core" },
            { label: "Names", note: "Call someone Mistress instead of their name, for example", module: "relationships", component: Relationships },
            // On someone else's BCS this is a tab
            ...(local ? [{ label: "Commands", note: "What others may whisper you to do", module: "commands", component: CommandsView }] : []),
            { label: "Rooms", note: "Save a room and open it again", module: "rooms", component: RoomsView },
            { label: "Export and import", note: "Copy rules and curses, or bring them over from BCX", component: ExportImport },
            { label: "Pet", note: "Food, water and training", module: "pet" },
            { label: "Typing indicator", note: "Show when someone is typing", module: "typing" },
        ],
    },
];

const groups = computed(() => {
    version.value;
    return GROUPS.map((group) => ({
        title: group.title,
        rows: group.rows.filter((row) => {
            if (row.module === undefined) {
                return local;
            }
            const module = core.ModuleManager.getModule(row.module);
            return module !== undefined && (local ? module.HasGUI && module.Config.Active : module.SupportsRemote);
        }),
    })).filter((group) => group.rows.length > 0);
});

function open(row: Row): void {
    if (row.action) {
        void row.action();
        return;
    }
    if (!local && !getChatroomCharacter(props.member!)) {
        return;
    }
    nav.push(row.component
        ? { component: row.component, title: row.label, props: local ? undefined : { member: props.member } }
        : { component: ModuleSettings, title: row.label, props: { slug: row.module, member: props.member } });
}

/** Someone else's version; your own is on the About page. */
const theirVersion = local ? null : getChatroomCharacter(props.member!)?.BCSVersion ?? null;
</script>

<template>
    <div class="@container">
        <div class="grid grid-cols-1 items-start gap-x-11 gap-y-6 @2xl:grid-cols-2">
            <section v-for="group in groups" :key="group.title">
                <h2 class="pb-1.5 text-lg font-semibold">{{ group.title }}</h2>
                <button
                    v-for="row in group.rows"
                    :key="row.label"
                    class="flex w-full items-center gap-3 px-1 py-2.5 text-left hover:bg-surface"
                    style="border-top: 1px solid var(--bcs-border);"
                    @click="open(row)"
                >
                    <span class="min-w-0 flex-1">
                        <span class="block">{{ row.label }}</span>
                        <small class="block text-fg-dim" style="font-size: 13px;">{{ row.note }}</small>
                    </span>
                    <span class="text-fg-dim" aria-hidden="true">&#8250;</span>
                </button>
            </section>
        </div>
        <p v-if="theirVersion" class="pt-6 text-sm text-fg-dim">They use BCS {{ theirVersion }}.</p>
    </div>
</template>
