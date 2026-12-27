<script setup lang="ts">
import { computed, inject, ref } from "vue";
import { BCS_KEY, NAV_KEY } from "@/ui/nav";
import { SETUPS, asksFirst, describePlan } from "@/system/setup/Setups";
import { Role } from "@/system/Roles";
import type { OwnerStand, SetupId, SetupPlan } from "@/system/setup/Setups";
import type Authority from "@/modules/Authority";
import { LEADERS } from "@/modules/Core";
import type Core from "@/modules/Core";
import type { Leader } from "@/modules/Core";

const core = inject(BCS_KEY)!;
const nav = inject(NAV_KEY)!;
const coreModule = core.ModuleManager.getModule<Core>("core")!;

const firstRun = coreModule.isFirstRun();
const current = coreModule.getPreset();
const lockedOut = coreModule.isLockedOut();
const authority = core.ModuleManager.getModule<Authority>("authority");
const sole = (authority?.SoleControl ?? null) !== null;
const hasOwner = Boolean(Player.Ownership);
const ownerStand: OwnerStand = !hasOwner ? "none" : firstRun ? "new" : authority?.OwnerControls ? "in control" : "left out";
const canBringOver = firstRun && core.Storage.findBCPlusSave() !== null;

/** A question of the guide; `set` writes the answer into the plan. */
interface Question {
    ask: string;
    answers: { label: string; note?: string; set: (plan: SetupPlan) => void }[];
}

const WHO: Question = {
    ask: "Do you want anyone else to be able to control you?",
    answers: [
        {
            label: hasOwner ? "Only my owner" : "No, nobody",
            note: hasOwner ? "In every setup except Dominant, they can." : "Only you put rules on yourself. If someone collars you in the game, they can too.",
            set: (p) => { p.who = Role.BCOwner; },
        },
        { label: "Only my owners and lovers", set: (p) => { p.who = Role.Lover; } },
        { label: "My mistresses too", set: (p) => { p.who = Role.Mistress; } },
        { label: "Everyone on my whitelist too", set: (p) => { p.who = Role.Whitelist; } },
        { label: "Everyone", note: "Any stranger in the room.", set: (p) => { p.who = Role.Public; } },
    ],
};
const SCOPE: Question = {
    ask: "What may they do with you?",
    answers: [
        { label: "Only put rules on me", set: (p) => { p.scope = "rules"; } },
        { label: "Everything", note: "Rules, curses and commands.", set: (p) => { p.scope = "everything"; } },
    ],
};
const SELF: Question = {
    ask: "Do you keep a say in it yourself?",
    answers: [
        { label: "Yes, I can always change things", set: (p) => { p.self = true; } },
        { label: "No, what they decide stays", note: "You lock yourself out.", set: (p) => { p.self = false; } },
    ],
};
const SEE: Question = {
    ask: "Who may look at your rules and settings?",
    answers: [
        { label: "Only the people who can control me", set: (p) => { p.see = Role.BCOwner; } },
        { label: "My friends too", set: (p) => { p.see = Role.Friend; } },
        { label: "Everyone", set: (p) => { p.see = Role.Public; } },
    ],
};

const page = ref<"intro" | "choose" | "guide" | "check">(firstRun ? "intro" : "choose");
const answers = ref<number[]>([]);
const chosen = ref<{ id: SetupId; name: string; plan: SetupPlan } | null>(null);
const problem = ref("");
const askFirst = ref(true);
const hasBCX = core.SDK.bcxInstalled();
/** Nothing is chosen for them the first time. */
const leader = ref<Leader | null>(firstRun ? null : coreModule.getSetting<Leader>("leader"));
const LEADER_NOTES: Record<Leader, string> = {
    "BCX leads": "Not sure? Take this one. While a rule or curse is on in BCX, the same one in BCS waits.",
    "BCS leads": "While a rule or curse is on in BCS, the same one in BCX is switched off. It comes back on afterwards.",
};
/** In the Dominant setup no rule applies unless the owner has control, so there is nothing to share out. */
const asksLeader = computed(() => hasBCX && (chosen.value?.id !== "Dominant" || ownerStand === "in control"));

/** The questions that still make sense after the answers so far. */
function questionsFor(plan: SetupPlan): Question[] {
    return [WHO, ...(plan.who === Role.BCOwner ? [] : [SCOPE, SELF]), ...(plan.who === Role.Public ? [] : [SEE])];
}

const guide = computed(() => {
    const plan: SetupPlan = { who: Role.BCOwner, scope: "everything", self: true, see: Role.BCOwner };
    answers.value.forEach((answer, i) => questionsFor(plan)[i]?.answers[answer]?.set(plan));
    const questions = questionsFor(plan);
    return { plan, question: questions[answers.value.length], step: answers.value.length + 1, total: questions.length };
});

function answer(index: number): void {
    answers.value.push(index);
    if (!guide.value.question) {
        check("Custom", "Your own setup", guide.value.plan);
    }
}

function check(id: SetupId, name: string, plan: SetupPlan): void {
    problem.value = coreModule.setupRefusal(id) ?? "";
    askFirst.value = asksFirst(plan);
    chosen.value = { id, name, plan };
    page.value = "check";
}

function back(): void {
    if (page.value === "check" && chosen.value?.id !== "Custom") {
        page.value = "choose";
    } else if (answers.value.length > 0) {
        answers.value.pop();
        page.value = "guide";
    } else {
        page.value = "choose";
    }
}

function startGuide(): void {
    answers.value = [];
    page.value = "guide";
}

const lines = computed(() => (chosen.value
    ? describePlan(chosen.value.plan, chosen.value.id === "Dominant", ownerStand)
    : []));

function confirm(): void {
    if (chosen.value && coreModule.applySetup(chosen.value.id, chosen.value.plan)) {
        coreModule.setSetting("askPresets", askFirst.value);
        if (asksLeader.value && leader.value) {
            coreModule.setSetting("leader", leader.value);
        }
        nav.home();
    }
}

async function bringOver(): Promise<void> {
    if (await core.Storage.importBCPlusSave()) {
        core.restart();
    } else {
        problem.value = "Your BC+ data could not be read. Nothing was changed.";
    }
}

const CARD = "flex flex-col gap-1 rounded-lg bg-surface p-4 text-left hover:bg-surface-hover";
const PRIMARY = "rounded-lg px-5 py-2.5 font-semibold disabled:opacity-50";
const SECONDARY = "rounded-lg bg-surface px-4 py-2 hover:bg-surface-hover";
</script>

<template>
    <div class="mx-auto flex max-w-3xl flex-col gap-4">
        <p v-if="lockedOut" class="text-fg-dim">
            <template v-if="sole">{{ coreModule.setupRefusal("Switch") }}</template>
            <template v-else>Your setup is {{ current === "Custom" ? "your own" : current }}, and you gave your control away.
            Only the people who hold it can change this.</template>
        </p>

        <template v-else-if="page === 'intro'">
            <h2 class="text-lg font-semibold">Welcome to Bondage Club Submission</h2>
            <p>
                BCS lets others put rules and curses on you, and lets you do the same to them.
                First decide who gets to control you.
            </p>
            <p class="text-fg-dim">Your owner in the game always has full control, unless you choose Dominant.</p>
            <div class="flex flex-wrap gap-3">
                <button :class="PRIMARY" style="background: var(--bcs-fill); color: var(--bcs-on-accent);" @click="page = 'choose'">Get started</button>
                <button
                    v-if="canBringOver"
                    :class="SECONDARY"
                    style="border: 1px solid var(--bcs-border);"
                    @click="bringOver()"
                >Copy my setup from BC+</button>
            </div>
            <p v-if="problem" class="text-accent">{{ problem }}</p>
        </template>

        <template v-else-if="page === 'choose'">
            <h2 class="text-lg font-semibold">How do you want to play?</h2>
            <button :class="CARD" style="border: 2px solid var(--bcs-accent);" @click="startGuide()">
                <span class="font-semibold">Help me decide</span>
                <span class="text-sm text-fg-dim">A few short questions, and BCS sets it up for you.</span>
            </button>
            <button
                v-for="setup in SETUPS"
                :key="setup.id"
                :class="CARD"
                style="border: 1px solid var(--bcs-border);"
                @click="check(setup.id, setup.name, setup.plan)"
            >
                <span class="font-semibold">
                    {{ setup.name }}
                    <span v-if="!firstRun && current === setup.id" class="text-sm font-normal text-accent">now</span>
                </span>
                <span class="text-sm text-fg-dim">{{ setup.blurb }}</span>
            </button>
        </template>

        <template v-else-if="page === 'guide' && guide.question">
            <p class="text-sm text-fg-dim">Question {{ guide.step }}</p>
            <h2 class="text-lg font-semibold">{{ guide.question.ask }}</h2>
            <button
                v-for="(option, index) in guide.question.answers"
                :key="option.label"
                :class="CARD"
                style="border: 1px solid var(--bcs-border);"
                @click="answer(index)"
            >
                <span class="font-semibold">{{ option.label }}</span>
                <span v-if="option.note" class="text-sm text-fg-dim">{{ option.note }}</span>
            </button>
            <div><button :class="SECONDARY" style="border: 1px solid var(--bcs-border);" @click="back()">Back</button></div>
        </template>

        <template v-else-if="page === 'check' && chosen">
            <h2 class="text-lg font-semibold">{{ chosen.name }}</h2>
            <ul class="flex list-disc flex-col gap-1.5 pl-5">
                <li v-for="line in lines" :key="line">{{ line }}</li>
            </ul>
            <label v-if="chosen.plan.who !== Role.BCOwner" class="flex cursor-pointer items-center gap-4 rounded-lg bg-surface p-4" style="border: 1px solid var(--bcs-border);">
                <span class="flex min-w-0 flex-1 flex-col gap-1">
                    <span class="font-semibold">Ask me before someone puts a preset on me</span>
                    <span class="text-sm text-fg-dim">
                        Also when they switch on many rules at once. Your owner never has to ask. You can change this later in Settings.
                    </span>
                </span>
                <input v-model="askFirst" type="checkbox">
            </label>
            <fieldset v-if="asksLeader" class="flex flex-col gap-3 rounded-lg bg-surface p-4" style="border: 1px solid var(--bcs-border);">
                <legend class="sr-only">BCX and BCS</legend>
                <span class="font-semibold">You also use BCX. Which one handles the rules and curses they share?</span>
                <label v-for="option in LEADERS" :key="option" class="flex cursor-pointer items-start gap-3">
                    <input v-model="leader" type="radio" name="bcs-leader" :value="option" class="mt-1">
                    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span>{{ option }}</span>
                        <span class="text-sm text-fg-dim">{{ LEADER_NOTES[option] }}</span>
                    </span>
                </label>
            </fieldset>
            <p v-if="problem" class="text-accent">{{ problem }}</p>
            <div class="flex flex-wrap gap-3">
                <button
                    :class="PRIMARY"
                    style="background: var(--bcs-fill); color: var(--bcs-on-accent);"
                    :disabled="problem !== '' || (asksLeader && leader === null)"
                    @click="confirm()"
                >{{ chosen.plan.self ? "Use this setup" : "Yes, lock me out" }}</button>
                <button :class="SECONDARY" style="border: 1px solid var(--bcs-border);" @click="back()">Back</button>
            </div>
            <p v-if="asksLeader && leader === null" class="text-sm text-fg-dim">First choose above whether BCX or BCS leads.</p>
        </template>
    </div>
</template>
