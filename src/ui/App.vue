<script setup lang="ts">
import { computed, inject, onMounted, provide, ref } from "vue";
import { NAV_KEY, WINDOW_KEY } from "@/ui/nav";
import { useBcsVersion } from "@/ui/composables";
import RulesPage from "@/ui/screens/RulesPage.vue";
import CursesList from "@/ui/screens/CursesList.vue";
import LogView from "@/ui/screens/LogView.vue";
import SettingsPage from "@/ui/screens/SettingsPage.vue";
import Setup from "@/ui/screens/Setup.vue";
import MemberPickerModal from "@/ui/components/MemberPickerModal.vue";
import { PICKER_KEY, PickerService } from "@/ui/picker";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import { MemberNumberToName } from "@/utils/Messaging";
import type { Component } from "vue";
import type Authority from "@/modules/Authority";
import type Core from "@/modules/Core";

/**
 * The window frame: whose BCS this is, and its pages as tabs. Sub pages open on top of a tab and carry a back button.
 */

const nav = inject(NAV_KEY)!;
const win = inject(WINDOW_KEY)!;
const { version, core } = useBcsVersion();

/** One member-picker modal serves every screen in this window. */
const picker = new PickerService();
provide(PICKER_KEY, picker);

const coreModule = core.ModuleManager.getModule<Core>("core");
const authority = core.ModuleManager.getModule<Authority>("authority");

type Tab = "rules" | "curses" | "record" | "settings";
const TABS: { id: Tab; label: string; module?: string; component: Component }[] = [
    { id: "rules", label: "Rules", module: "rules", component: RulesPage },
    { id: "curses", label: "Curses", module: "curses", component: CursesList },
    { id: "record", label: "Record", module: "logging", component: LogView },
    { id: "settings", label: "Settings", component: SettingsPage },
];

const tab = ref<Tab>("rules");
const member = computed(() => win.Viewing);

/** The first start is a page of its own: nothing else makes sense before it. */
const welcome = ref(false);

/** A module the player switched off has no page (someone else's we cannot know). */
const tabs = computed(() => {
    version.value;
    return TABS.filter((t) => member.value !== null || t.module === undefined
        || core.ModuleManager.getModule(t.module)?.Config.Active === true);
});

function show(id: Tab): void {
    const entry = tabs.value.find((t) => t.id === id) ?? tabs.value[tabs.value.length - 1]!;
    tab.value = entry.id;
    nav.reset({
        component: entry.component,
        title: entry.label,
        props: member.value === null ? undefined : { member: member.value },
    });
}

function home(): void {
    welcome.value = member.value === null && coreModule?.isFirstRun() === true;
    if (welcome.value) {
        nav.reset({ component: Setup, title: "Welcome" });
    } else {
        show(tab.value);
    }
}

nav.onHome = home;
onMounted(() => {
    if (nav.stack.length === 0) {
        home();
    }
});

const name = computed(() => {
    version.value;
    return member.value === null
        ? Player.Nickname || Player.Name
        : getChatroomCharacter(member.value)?.Nickname ?? MemberNumberToName(member.value);
});

/** The player owns the person on screen. */
const owned = computed(() => {
    version.value;
    const character = member.value === null ? null : getChatroomCharacter(member.value);
    return character !== null && authority?.isOwnerOf(character) === true;
});

// Yours to pick even while someone else controls your BCS: it only changes how it looks to you
const light = win.light;
function switchTheme(): void {
    coreModule?.setSetting("uiTheme", light.value ? "Dark" : "Light");
    win.applyTheme();
}

const status = computed(() => {
    version.value;
    if (member.value === null) {
        const setup = coreModule?.getPreset() ?? "Switch";
        return `${Player.Ownership ? `Owned by ${Player.Ownership.Name}. ` : ""}`
            + `Your setup: ${setup === "Custom" ? "your own" : setup}. `
            + (coreModule?.isLockedOut() ? "You can look, but not change anything." : "You can change things yourself.");
    }
    const character = getChatroomCharacter(member.value);
    if (!character) {
        return "Not in this room any more.";
    }
    if (authority?.isOwnerOf(character)) {
        return "You own them. You can change anything.";
    }
    return authority?.remoteHasPermission(character, "rules.edit")
        ? "They let you change their rules."
        : "You can look, but not change their rules.";
});

const current = computed(() => nav.stack[nav.stack.length - 1]);
</script>

<template>
    <div
        class="@container relative flex h-full flex-col overflow-hidden text-fg"
        style="background: var(--bcs-page); border: 1px solid var(--bcs-border); border-radius: 10px;"
    >
        <div class="flex min-h-0 flex-1">
            <div class="flex min-w-0 flex-1 flex-col">
                <header class="flex shrink-0 select-none items-start gap-1 pl-6 pr-3 pt-2.5">
                    <div class="min-w-0 flex-1 cursor-move self-stretch pb-2" @pointerdown="win.startDrag($event)">
                        <h1 class="truncate text-2xl font-semibold leading-tight">{{ welcome ? "BCS" : name }}</h1>
                        <p v-if="!welcome && !win.minimized.value" :class="owned ? '' : 'text-fg-dim'" :style="owned ? 'color: var(--bcs-owner);' : ''">{{ status }}</p>
                    </div>
                    <span class="px-1 pt-1 text-sm text-fg-dim">BCS</span>
                    <button
                        class="rounded px-2 py-0.5 text-fg-dim hover:bg-surface-hover hover:text-fg"
                        :title="light ? 'Switch to dark' : 'Switch to light'"
                        :aria-label="light ? 'Switch to dark' : 'Switch to light'"
                        @click="switchTheme()"
                    >{{ light ? "\u263E" : "\u2600" }}</button>
                    <button
                        class="rounded px-2 py-0.5 text-fg-dim hover:bg-surface-hover hover:text-fg"
                        :title="win.minimized.value ? 'Restore' : 'Minimize'"
                        @click="win.toggleMinimize()"
                    >&#8211;</button>
                    <button
                        class="rounded px-2 py-0.5 text-fg-dim hover:bg-surface-hover hover:text-fg"
                        :title="win.maximized.value ? 'Restore size' : 'Maximize'"
                        @click="win.toggleMaximize()"
                    >&#9633;</button>
                    <button
                        class="rounded px-2 py-0.5 text-fg-dim hover:bg-surface-hover hover:text-fg"
                        title="Close"
                        @click="win.requestClose()"
                    >&#10005;</button>
                </header>

                <template v-if="!win.minimized.value">
                    <div v-if="!welcome" class="mx-6 flex shrink-0 gap-6" style="border-bottom: 1px solid var(--bcs-border);" role="tablist">
                        <button
                            v-for="entry in tabs"
                            :key="entry.id"
                            role="tab"
                            :aria-selected="entry.id === tab"
                            class="pb-2 pt-1 hover:text-fg"
                            :class="entry.id === tab ? '' : 'text-fg-dim'"
                            :style="`margin-bottom: -1px; border-bottom: 3px solid ${entry.id === tab ? 'var(--bcs-accent-hover)' : 'transparent'};`"
                            @click="show(entry.id)"
                        >{{ entry.label }}</button>
                    </div>
                    <div v-if="nav.depth > 1" class="flex shrink-0 items-center gap-3 px-6 pt-4">
                        <button
                            class="rounded-md bg-surface px-3 py-1 hover:bg-surface-hover"
                            style="border: 1px solid var(--bcs-border);"
                            title="Back (Esc)"
                            @click="nav.pop()"
                        >Back</button>
                        <h2 class="min-w-0 truncate text-lg font-semibold">{{ current?.title }}</h2>
                    </div>
                </template>
                <main v-show="!win.minimized.value" class="min-h-0 flex-1 overflow-y-auto px-6 pb-5 pt-4">
                    <component :is="current.component" v-bind="current.props" v-if="current" :key="`${member}:${tab}:${nav.depth}`" />
                </main>
            </div>
        </div>

        <!-- v-show for the minimized case: unmounting rebuilt the picker
             from scratch on restore, discarding in-progress selections -->
        <MemberPickerModal
            v-if="picker.state.request"
            v-show="!win.minimized.value"
            :key="picker.state.request.title + picker.state.request.multi"
            :request="picker.state.request"
            @finish="picker.finish($event)"
        />
    </div>
</template>
