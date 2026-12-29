<script setup lang="ts">
import { computed, inject } from "vue";
import { NAV_KEY, WINDOW_KEY } from "@/ui/nav";
import { PICKER_KEY } from "@/ui/picker";
import { modalConfirm, modalInfo } from "@/gui/Modal";
import { bcsCharacter, useBcsVersion, useNow } from "@/ui/composables";
import HomeBox from "@/ui/components/HomeBox.vue";
import AboutPage from "@/ui/screens/AboutPage.vue";
import CommandsView from "@/ui/screens/CommandsView.vue";
import ExportImport from "@/ui/screens/ExportImport.vue";
import HelpPage from "@/ui/screens/HelpPage.vue";
import ModuleSettings from "@/ui/screens/ModuleSettings.vue";
import Relationships from "@/ui/screens/Relationships.vue";
import RolesView from "@/ui/screens/RolesView.vue";
import RoomsView from "@/ui/screens/RoomsView.vue";
import ReportPage from "@/ui/screens/ReportPage.vue";
import ReportsView from "@/ui/screens/ReportsView.vue";
import Setup from "@/ui/screens/Setup.vue";
import StrictView from "@/ui/screens/StrictView.vue";
import EternalView from "@/ui/screens/EternalView.vue";
import { getChatroomCharacter } from "@/utils/BCSCharacter";
import { LocalCurseAccess, RemoteCurseAccess } from "@/system/curses/CurseAccess";
import { LocalRuleAccess, RemoteRuleAccess } from "@/system/rules/RuleAccess";
import { BCS_VERSION } from "@/system/Constants";
import { lasted } from "@/utils/Duration";
import { clubTime } from "@/modules/Strict";
import type AuthorityModule from "@/modules/Authority";
import type Bets from "@/modules/Bets";
import type Core from "@/modules/Core";
import type Curses from "@/modules/Curses";
import type Eternal from "@/modules/Eternal";
import type Reports from "@/modules/Reports";
import type Rules from "@/modules/Rules";
import type Strict from "@/modules/Strict";
import type { IconName } from "@/ui/icons";
import type { TabId } from "@/ui/Shell";
import type { Component } from "vue";

/**
 * The first page: everything BCS has, as boxes that say how they stand. What is on lights up, so one look tells
 * what is going on.
 */

const props = defineProps<{ member?: number }>();
const nav = inject(NAV_KEY)!;
const win = inject(WINDOW_KEY)!;
const { version, touch, core } = useBcsVersion();
const now = useNow(20_000);
const picker = inject(PICKER_KEY)!;
const local = props.member === undefined;

interface Box {
    icon: IconName;
    label: string;
    note: string;
    /** How it stands right now */
    state?: () => State;
    /** Opens one of the tabs */
    tab?: TabId;
    /** Module behind the box; without one it only exists for the player's own BCS */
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
            : "You are completely at your owner's mercy, so you have no keys to give.");
        return;
    }
    const member = await picker.pickPerson({ title: "Who gets your keys?" });
    const person = member === null ? null : getChatroomCharacter(member);
    if (member === null) {
        return;
    }
    const toOwner = member === Player.Ownership?.MemberNumber;
    if (!person || person.isPlayer() || person.BCSVersion === null || toOwner) {
        await modalInfo(toOwner ? `Your owner doesn't need your keys: ${authority.OwnerLeftOut ? "you can give them control at the top of your BCS." : "they can always change everything."}`
            : "They have to be in this room and use BCS.");
        return;
    }
    if (await modalConfirm(`Give ${person.Nickname} the keys of your BCS?\n\n${authority.keysQuestion()}`)) {
        authority.giveKeys(member, person.Nickname);
        touch();
    }
}

const modules = core.ModuleManager;
const rules = modules.getModule<Rules>("rules");
const curses = modules.getModule<Curses>("curses");
const bets = modules.getModule<Bets>("bets");
const eternal = modules.getModule<Eternal>("eternal");
const strict = modules.getModule<Strict>("strict");
const reports = modules.getModule<Reports>("reports");
const coreModule = modules.getModule<Core>("core");
const authority = modules.getModule<AuthorityModule>("authority");
const character = bcsCharacter(props.member);

interface State {
    /** A word or a number next to the name */
    status?: string;
    /** Takes the place of the usual line while there is something to tell */
    note?: string | undefined;
    /** Something in there is on: the box lights up. Gold is only for the owner. */
    lit?: "on" | "gold";
}

function rulesState(): State {
    const access = !rules ? null : character ? new RemoteRuleAccess(rules, authority, character) : new LocalRuleAccess(rules);
    const on = access?.definitions().filter((d) => access.state(d.id).active).length ?? 0;
    return on === 0 ? { status: "None" } : { status: `${on} on`, note: access?.preset()?.name, lit: "on" };
}
function cursesState(): State {
    const access = !curses ? null : character ? new RemoteCurseAccess(curses, authority, character) : new LocalCurseAccess(curses);
    const cursed = Object.values(access?.slots() ?? {}).filter((slot) => access!.isOn(slot)).length;
    return cursed === 0 ? { status: "None" } : { status: `${cursed} on`, lit: "on" };
}
function betsState(): State {
    if (local && bets?.Table) {
        return { note: "You are at the table", lit: "on" };
    }
    const lost = (character ? bets?.remoteDebts(character) : bets?.Debts)?.length ?? 0;
    return lost === 0 ? {} : { status: `${lost} lost`, lit: "on" };
}
function eternalState(): State {
    const collar = character ? eternal?.remoteCollar(character) : eternal?.Collar;
    return collar ? { status: lasted(collar.since, clubTime()), note: `Belongs to ${collar.owner === Player.MemberNumber ? "you" : collar.ownerName}`, lit: "gold" } : {};
}
function strictState(): State {
    return (character ? strict?.remoteState(character) : strict?.State) ? { note: "Strict mode is on", lit: "on" } : {};
}
function keysState(): State {
    const holder = authority?.KeyHolder;
    return holder ? { note: `${holder.name} has them`, lit: "on" } : {};
}
function setupState(): State {
    const setup = coreModule?.getPreset() ?? "";
    return { status: setup === "Custom" ? "Your own" : setup };
}

function waitingState(): State {
    const waiting = reports?.Waiting.length ?? 0;
    return waiting > 0 ? { note: `${waiting} still waiting` } : {};
}
function receivedState(): State {
    const fresh = reports?.Received.filter((report) => !report.read).length ?? 0;
    return fresh > 0 ? { note: `${fresh} new`, lit: "on" } : {};
}

const ROLES: Box = { icon: "roles", label: "Roles", note: "Mistress, co-owner, more", module: "roles", component: RolesView };
const GROUPS: { title: string; boxes: Box[] }[] = [
    {
        title: local ? "On you right now" : `On ${character?.Nickname ?? "them"} right now`,
        boxes: [
            { icon: "rules", label: "Rules", note: local ? "What applies to you" : "What applies to them", tab: "rules", state: rulesState },
            { icon: "curses", label: "Curses", note: local ? "What has to stay on you" : "What has to stay on them", tab: "curses", state: cursesState },
            { icon: "bets", label: "Bets", note: local ? "Win some, lose some" : "What they lost", tab: "bets", state: betsState },
            { icon: "eternal", label: "Eternal collar", note: "Belong to someone forever", module: "eternal", component: EternalView, state: eternalState },
        ],
    },
    {
        title: "Who is in control",
        boxes: [
            ...(local ? [
                { icon: "setup" as const, label: "Setup", note: "Who controls you", component: Setup, state: setupState },
                { icon: "keys" as const, label: "Your keys", note: "Hand over the control", action: giveKeys, state: keysState },
            ] : [
                { icon: "commands" as const, label: "Commands", note: "Done right away", tab: "commands" as const },
            ]),
            { icon: "permissions", label: "Permissions", note: "Who may do what", tab: "permissions" },
            ...(local ? [] : [ROLES]),
            { icon: "strict", label: "Strict mode and reset", note: local ? "Lock yourself out" : "Lock them out", module: "strict", component: StrictView, state: strictState },
        ],
    },
    {
        title: "More",
        boxes: [
            { icon: "settings", label: "Settings", note: "Alerts, colors and BCX", module: "core" },
            ...(local ? [ROLES] : []),
            { icon: "names", label: "Names", note: "How people are called", module: "relationships", component: Relationships },
            // On someone else's BCS this is a tab
            ...(local ? [{ icon: "commands" as const, label: "Commands", note: "What others can order", module: "commands", component: CommandsView }] : []),
            { icon: "statistics", label: "Statistics", note: "Hours tied and gagged", tab: "statistics" },
            { icon: "logs", label: "Logs", note: local ? "What happened to you" : "What happened to them", tab: "logs" },
            { icon: "rooms", label: "Rooms", note: "Save and reopen rooms", module: "rooms", component: RoomsView },
            { icon: "export", label: "Export and import", note: "Also from BCX", component: ExportImport },
            { icon: "pet", label: "Pet", note: "Food, water and training", module: "pet" },
            { icon: "typing", label: "Typing indicator", note: "See who is typing", module: "typing" },
            { icon: "help", label: "Help", note: "Common questions", component: HelpPage },
            { icon: "report", label: "Report a problem", note: "Something is broken", component: ReportPage, state: waitingState },
            ...(local && reports?.Receives ? [{ icon: "logs" as const, label: "Reports from players", note: "What they sent", component: ReportsView, state: receivedState }] : []),
            { icon: "about", label: "About", note: "What is new", component: AboutPage, state: () => ({ status: BCS_VERSION }) },
        ],
    },
];

const TAB_MODULES: Partial<Record<TabId, string>> = { permissions: "authority", logs: "logging" };
const groups = computed(() => {
    version.value;
    now.value;
    return GROUPS.map((group) => ({
        title: group.title,
        boxes: group.boxes.filter((box) => {
            const slug = box.tab ? TAB_MODULES[box.tab] ?? box.tab : box.module;
            if (slug === undefined) {
                return local;
            }
            const module = modules.getModule(slug);
            return module !== undefined && (box.tab ? !local || module.Config.Active
                : local ? module.HasGUI && module.Config.Active : module.SupportsRemote);
        }).map((box) => {
            const state: State = box.state?.() ?? {};
            return { ...box, ...state, note: state.note ?? box.note };
        }),
    })).filter((group) => group.boxes.length > 0);
});

function open(box: Box): void {
    if (box.action) {
        void box.action();
        return;
    }
    if (!local && !getChatroomCharacter(props.member!)) {
        return;
    }
    if (box.tab) {
        win.goTo?.(box.tab);
        return;
    }
    nav.push(box.component
        ? { component: box.component, title: box.label, props: local ? undefined : { member: props.member } }
        : { component: ModuleSettings, title: box.label, props: { slug: box.module, member: props.member } });
}

/** Someone else's version; your own is in the About box. */
const theirVersion = character?.BCSVersion ?? null;
</script>

<template>
    <div class="flex flex-col gap-4">
        <section v-for="group in groups" :key="group.title">
            <h2 class="pb-1.5 text-base font-semibold">{{ group.title }}</h2>
            <div class="grid gap-2.5" style="grid-template-columns: repeat(auto-fill, minmax(min(195px, 100%), 1fr));">
                <HomeBox
                    v-for="box in group.boxes"
                    :key="box.label"
                    :icon="box.icon"
                    :label="box.label"
                    :note="box.note"
                    :status="box.status"
                    :lit="box.lit"
                    @click="open(box)"
                />
            </div>
        </section>
        <p v-if="theirVersion" class="text-sm text-fg-dim">They use BCS {{ theirVersion }}.</p>
    </div>
</template>
