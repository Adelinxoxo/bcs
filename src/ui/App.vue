<script setup lang="ts">
import { computed, inject, nextTick, onMounted, provide, ref, watch } from "vue";
import { NAV_KEY, WINDOW_KEY } from "@/ui/nav";
import { useBcsVersion } from "@/ui/composables";
import HelpPage from "@/ui/screens/HelpPage.vue";
import HomePage from "@/ui/screens/HomePage.vue";
import type { TabId } from "@/ui/Shell";
import AuthorityPage from "@/ui/screens/Authority.vue";
import CommandsView from "@/ui/screens/CommandsView.vue";
import RulesPage from "@/ui/screens/RulesPage.vue";
import BetsPage from "@/ui/screens/BetsPage.vue";
import CursesList from "@/ui/screens/CursesList.vue";
import LogView from "@/ui/screens/LogView.vue";
import StatsView from "@/ui/screens/StatsView.vue";
import Setup from "@/ui/screens/Setup.vue";
import MemberPickerModal from "@/ui/components/MemberPickerModal.vue";
import { PICKER_KEY, PickerService } from "@/ui/picker";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import { MemberNumberToName } from "@/utils/Messaging";
import type { Component } from "vue";
import { modalConfirm } from "@/gui/Modal";
import Authority from "@/modules/Authority";
import type Bets from "@/modules/Bets";
import { HARDCORE_RULE } from "@/modules/Core";
import type Core from "@/modules/Core";
import { RemoteRuleAccess } from "@/system/rules/RuleAccess";
import type Rules from "@/modules/Rules";
import type Strict from "@/modules/Strict";
import SwitchBox from "@/ui/components/SwitchBox.vue";

/**
 * The window frame: whose BCS this is, and its pages as tabs. Sub pages open on top of a tab and carry a back button.
 */

const nav = inject(NAV_KEY)!;
const win = inject(WINDOW_KEY)!;
const { version, touch, core } = useBcsVersion();

/** One member-picker modal serves every screen in this window. */
const picker = new PickerService();
provide(PICKER_KEY, picker);

const coreModule = core.ModuleManager.getModule<Core>("core");
const authority = core.ModuleManager.getModule<Authority>("authority");
const strict = core.ModuleManager.getModule<Strict>("strict");

type Tab = TabId;
/** What is used every day; everything else is a box on the first page. */
const TABS: { id: Tab; label: string; module?: string; component: Component; only?: "own" | "others" }[] = [
    { id: "home", label: "Home", component: HomePage },
    { id: "rules", label: "Rules", module: "rules", component: RulesPage },
    { id: "curses", label: "Curses", module: "curses", component: CursesList },
    { id: "commands", label: "Commands", module: "commands", component: CommandsView, only: "others" },
    { id: "bets", label: "Bets", module: "bets", component: BetsPage },
    { id: "permissions", label: "Permissions", module: "authority", component: AuthorityPage },
    { id: "statistics", label: "Statistics", module: "statistics", component: StatsView },
    { id: "logs", label: "Logs", module: "logging", component: LogView },
];

const tab = ref<Tab>("home");
/** What each page is for, on the player's own BCS and on somebody else's. */
const intro = computed(() => {
    const who = name.value;
    const own: Partial<Record<Tab, string>> = {
        home: "This is your own BCS. To control somebody else, open their profile in the game and click the heart lock on the left.",
        rules: "What you must do or cannot do. These rules are on you.",
        curses: "A cursed place on your body keeps what belongs there: when it is taken off, it comes back.",
        bets: "Play for rules, restraints, outfits or time. What you won and what you lost is listed here too.",
        statistics: "How long you were tied, gagged and more, and which rules you broke.",
        logs: "What happened to you: broken rules, changes, bets and more.",
    };
    const others: Partial<Record<Tab, string>> = {
        rules: `What ${who} must do or cannot do. Pick a preset, or switch single rules on and off.`,
        curses: `A cursed place on ${who}'s body keeps what belongs there: when it is taken off, it comes back.`,
        commands: `Click a command, and ${who} does it right away.`,
        bets: `What ${who} lost in bets. What you won yourself is also in your own BCS, under Bets.`,
        statistics: `How long ${who} was tied, gagged and more, and which rules they broke.`,
        logs: `What happened to ${who}: broken rules, changes, bets and more.`,
    };
    // Once rules are on, the page speaks for itself and the list needs the room
    return tab.value === "rules" && anyRule.value ? null : (member.value === null ? own : others)[tab.value] ?? null;
});
function help(): void {
    if (current.value?.title !== "Help") {
        nav.push({ component: HelpPage, title: "Help", props: member.value === null ? undefined : { member: member.value } });
    }
}
const member = computed(() => win.Viewing);

/** The first start is a page of its own: nothing else makes sense before it. */
const welcome = ref(false);

/** A module the player switched off has no page (someone else's we cannot know). */
const tabs = computed(() => {
    version.value;
    return TABS.filter((t) => !win.betsOnly.value || t.id === "bets").filter((t) => t.only !== (member.value === null ? "others" : "own")).filter((t) => member.value !== null || t.module === undefined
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

win.goTo = (id) => {
    if (!welcome.value) {
        show(id);
    }
};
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

const character = computed(() => {
    version.value;
    return member.value === null ? null : getChatroomCharacter(member.value);
});
/** Who has the keys of the person on screen. */
const keys = computed(() => {
    version.value;
    return (character.value ? authority?.remoteKeyHolder(character.value) : authority?.KeyHolder) ?? null;
});
/** Dominant, and no owner has control: nobody controls them, so there are no keys to ask for. */
const uncontrolled = computed(() => character.value?.BCSData?.["bets"]?.["dominant"] === true);
/** The viewer owns them in the game, but they are Dominant and did not give them control. */
const leftOut = computed(() => {
    version.value;
    return character.value !== null && authority?.leftOutBy(character.value) === true;
});
/** The player is that Dominant themselves. */
const ownerLeftOut = computed(() => {
    version.value;
    return member.value === null && !welcome.value && !win.betsOnly.value && authority?.OwnerLeftOut === true;
});
async function giveControl(): Promise<void> {
    const owner = Player.Ownership?.Name ?? "your owner";
    if (await modalConfirm(`Give ${owner} control of your BCS?\n\n${Authority.CONTROL_MEANS}`, true)) {
        authority?.giveControl();
        touch();
    }
}
/** They are Dominant and gave the viewer, their owner, control. An eternal collar keeps it that way. */
const mayLetGo = computed(() => {
    version.value;
    return character.value !== null && authority?.gaveControl(character.value) === true && !character.value.BCSData?.["eternal"]?.["collar"];
});
async function letGo(): Promise<void> {
    if (character.value && await modalConfirm(`Give ${name.value} the control of their BCS back?\n\nThey use the Dominant setup, so then nobody controls it. `
        + "What you put on them stops. You only get control again if they give it to you.")) {
        authority?.returnControl(character.value);
    }
}
const holding = computed(() => character.value !== null && keys.value?.member === Player.MemberNumber);
const ownerOnly = computed(() => {
    version.value;
    return (character.value ? authority?.remoteOwnerOnly(character.value) : authority?.OwnerOnly) === true;
});
/** The switch that shuts everyone else out, as the player set it. */
const onlyMe = computed(() => (owned.value ? ownerOnly.value : holding.value && keys.value?.only === true));

/** What the switch "At your mercy" does, in full: it is the strongest thing an owner has. */
const mercyNote = computed(() => (owned.value
    ? `${onlyMe.value ? "You own them and their BCS completely." : "Own them completely, and their BCS too."} Nobody else can change anything, not even ${name.value}.`
    : `${onlyMe.value ? "You hold them and their BCS." : "Take over completely."} Nobody else can change anything, not even ${name.value}. Only their owner stands above you.`));

function flipOnlyMe(): void {
    if (character.value) {
        authority?.setRemoteOnlyMe(character.value, !onlyMe.value);
        touch();
    }
}
function returnKeys(): void {
    if (character.value) {
        authority?.returnKeys(character.value);
        touch();
    }
}

// Yours to pick even while someone else controls your BCS: it only changes how it looks to you
const light = win.light;
function switchTheme(): void {
    coreModule?.setSetting("uiTheme", light.value ? "Dark" : "Light");
    win.applyTheme();
}

/** Belonging to somebody shows in gold, on both sides. */
const golden = computed(() => owned.value || (member.value === null && ownerOnly.value));
const status = computed(() => {
    version.value;
    if (member.value === null) {
        if (ownerOnly.value) {
            return `You are completely at ${Player.Ownership?.Name ?? "your owner"}'s mercy. They own you and your BCS: nobody else can change anything, not even you.`;
        }
        if (keys.value) {
            return `${keys.value.only ? `You are at ${keys.value.name}'s mercy: they have your keys, and you can look, but not change anything.` : `${keys.value.name} has your keys.`}`;
        }
        const setup = coreModule?.getPreset() ?? "Switch";
        if (setup === "Dominant" && Player.Ownership) {
            return ownerLeftOut.value ? `Owned by ${Player.Ownership.Name}. Your setup: Dominant. Nobody controls you, not even your owner.`
                : `Owned by ${Player.Ownership.Name}, who controls your BCS. Your setup: Dominant, so nobody else does.`;
        }
        return `${Player.Ownership ? `Owned by ${Player.Ownership.Name}. ` : ""}`
            + `Your setup: ${setup === "Custom" ? "your own" : setup}. `
            + (coreModule?.isLockedOut() ? "You can look, but not change anything." : "You can change things yourself.");
    }
    if (!character.value) {
        return "Not in this room any more.";
    }
    if (owned.value) {
        return `You own them. You can change anything.${keys.value ? ` ${keys.value.name} has their keys.` : ""}`;
    }
    if (leftOut.value) {
        return "You own them, but they are Dominant and have not given you control of their BCS. You can look.";
    }
    if (ownerOnly.value) {
        return "They are completely at their owner's mercy. You can look, but not change anything.";
    }
    if (holding.value) {
        return "You have their keys. Only their owner stands above you.";
    }
    if (keys.value) {
        return `${keys.value.name} has their keys${keys.value.only ? ". You can look, but not change anything." : "."}`;
    }
    return authority?.remoteHasPermission(character.value, "rules.edit")
        ? "They let you change their rules."
        : "You can look, but not change their rules. They can allow it under Permissions in their own BCS.";
});

/** Strict mode and a reset that was asked for: nobody should have to look for these. */
const strictLine = computed(() => {
    version.value;
    return member.value !== null && !character.value ? null : strict?.summary(character.value) ?? null;
});
const strictOn = computed(() => {
    version.value;
    return (member.value === null ? strict?.State : character.value && strict?.remoteState(character.value)) != null;
});
async function flipStrict(): Promise<void> {
    if (character.value) {
        strict?.send(character.value, strictOn.value ? "off" : "on");
    } else if (member.value === null) {
        await strict?.flipMyself();
        touch();
    }
}

const strictNote = computed(() => {
    version.value;
    if (member.value !== null) {
        return strictOn.value ? "they are locked out" : "lock them out";
    }
    return strictOn.value ? strict?.endRefusal() ?? "you can end it now" : "lock yourself out for a week or more";
});

/** For others this is a rule, for the player a choice of their own that the same rule can force on. */
const rulesModule = core.ModuleManager.getModule<Rules>("rules");
const theirRules = computed(() => (character.value && rulesModule ? new RemoteRuleAccess(rulesModule, authority, character.value) : null));
const anyRule = computed(() => {
    version.value;
    return rulesModule !== undefined && rulesModule.Definitions.some((d) => (theirRules.value?.state(d.id) ?? rulesModule.peekRuleState(d.id)).active);
});
const hardcoreOn = computed(() => {
    version.value;
    const theirs = theirRules.value?.state(HARDCORE_RULE);
    return theirs ? theirs.active && theirs.enforce : member.value === null && coreModule?.Hardcore === true;
});
async function flipHardcore(): Promise<void> {
    if (theirRules.value) {
        theirRules.value.switchNow(HARDCORE_RULE, !hardcoreOn.value);
    } else if (member.value === null) {
        await coreModule?.flipHardcore();
    }
    touch();
}
/** Nobody controls a Dominant, so these two would do nothing for them. */
const ownSwitches = computed(() => {
    version.value;
    return member.value === null && !welcome.value && !win.betsOnly.value && (coreModule?.getPreset() !== "Dominant" || strictOn.value || hardcoreOn.value);
});

const bets = core.ModuleManager.getModule<Bets>("bets");
const mayBet = computed(() => {
    version.value;
    return character.value?.BCSData?.["bets"]?.["ask"] === true && bets?.Table === null;
});
function bet(): void {
    const no = character.value && bets ? bets.ask(character.value.MemberNumber) : null;
    win.open();
    show("bets");
    if (no && bets) {
        bets.Note = `Not possible: ${no}.`;
    }
}

const current = computed(() => nav.stack[nav.stack.length - 1]);

/** A new page starts at the top; going back finds the page where it was left. */
const body = ref<HTMLElement | null>(null);
const left = new Map<number, number>();
watch(() => [member.value, tab.value, nav.depth] as const, ([who, page, depth], [whoBefore, pageBefore, before]) => {
    if (who !== whoBefore || page !== pageBefore) {
        left.clear();
    } else if (depth > before) {
        left.set(before, body.value?.scrollTop ?? 0);
    }
    const to = depth < before ? left.get(depth) ?? 0 : 0;
    void nextTick(() => {
        if (body.value) {
            body.value.scrollTop = to;
        }
    });
});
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
                        <p v-if="!welcome && !win.minimized.value" :class="golden ? '' : 'text-fg-dim'" :style="golden ? 'color: var(--bcs-owner);' : ''">{{ status }}</p>
                        <p v-if="strictLine && !welcome && !win.minimized.value" class="text-fg-dim">{{ strictLine }}</p>
                    </div>
                    <button
                        v-if="!welcome && !win.minimized.value"
                        class="rounded px-2 py-0.5 underline underline-offset-2 hover:bg-surface-hover"
                        @click="help()"
                    >Help</button>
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
                    <div v-if="character || ownSwitches || ownerLeftOut" class="mx-6 mb-1.5 flex flex-wrap items-center gap-x-6 gap-y-1">
                        <label
                            v-if="character && (owned || (holding && !ownerOnly))"
                            class="mb-1 flex basis-full cursor-pointer items-start gap-2.5"
                            title="Everyone else can still look. Their own permissions stay as they are and count again when you switch this off."
                        >
                            <SwitchBox role="switch" :on="onlyMe" @flip="flipOnlyMe()" />
                            <span>
                                <span :class="onlyMe ? 'font-semibold' : ''" :style="onlyMe ? 'color: var(--bcs-owner);' : ''">At your mercy</span>
                                <span class="block text-sm text-fg-dim">{{ mercyNote }}</span>
                            </span>
                        </label>
                        <label
                            v-if="owned || ownSwitches"
                            class="flex cursor-pointer items-center gap-2.5"
                            :title="owned ? 'They cannot change anything themselves, and a reset takes them 7 days. It lasts until you switch it off.'
                                : 'You cannot change anything in your BCS yourself, and a reset takes 7 days. It lasts at least 7 days. You are asked before it goes on.'"
                        >
                            <SwitchBox role="switch" :on="strictOn" @flip="flipStrict()" />
                            <span>Strict mode <span class="hidden text-sm text-fg-dim @2xl:inline">{{ strictNote }}</span></span>
                        </label>
                        <label
                            v-if="ownSwitches || (character && (owned || (holding && !ownerOnly)))"
                            class="flex cursor-pointer items-center gap-2.5"
                            :title="character ? 'While their hands are bound, they cannot open their own BCS. People whose own hands are bound cannot change anything in it either, except their owner.'
                                : 'While your hands are bound, you cannot open your BCS. People whose own hands are bound cannot change anything in it either, except your owner.'"
                        >
                            <SwitchBox role="switch" :on="hardcoreOn" @flip="flipHardcore()" />
                            <span>Hardcore mode <span class="hidden text-sm text-fg-dim @2xl:inline">no BCS while {{ character ? "they are" : "your hands are" }} bound</span></span>
                        </label>
                        <button v-if="ownerLeftOut" class="underline underline-offset-2" @click="giveControl()">Give your owner control</button>
                        <button
                            v-if="leftOut"
                            class="underline underline-offset-2"
                            title="With control you can change everything in their BCS, as an owner usually can. They get a yes or no question."
                            @click="character && authority?.askForControl(character)"
                        >Ask for control</button>
                        <button v-if="mayLetGo" class="underline underline-offset-2" @click="letGo()">Give control back</button>
                        <button v-if="keys && (owned || holding)" class="underline underline-offset-2" @click="returnKeys()">{{ holding ? "Give the keys back" : `Take the keys from ${keys.name}` }}</button>
                        <button
                            v-if="character && !owned && !keys && !ownerOnly && !uncontrolled"
                            class="underline underline-offset-2"
                            title="With their keys you control their BCS until you give them back. They get a yes or no question."
                            @click="authority?.askForKeys(character)"
                        >Ask for their keys</button>
                        <button v-if="mayBet" class="underline underline-offset-2" title="You both decide what is at stake. They get a yes or no question first." @click="bet()">Bet with them</button>
                    </div>
                    <div v-if="!welcome" class="mx-6 flex shrink-0 flex-wrap gap-x-6" style="border-bottom: 1px solid var(--bcs-border);" role="tablist">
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
                <main v-show="!win.minimized.value" ref="body" class="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pt-4">
                    <p v-if="intro && !welcome && nav.depth === 1" class="max-w-3xl shrink-0 pb-3 text-sm text-fg-dim">{{ intro }}</p>
                    <div class="bcs-page">
                        <component :is="current.component" v-bind="current.props" v-if="current" :key="`${member}:${tab}:${nav.depth}`" />
                    </div>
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
