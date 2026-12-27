<script setup lang="ts">
import { computed, inject, ref } from "vue";
import { WINDOW_KEY } from "@/ui/nav";
import { useBcsVersion } from "@/ui/composables";
import { BCS_REPO } from "@/system/Constants";
import type { TabId } from "@/ui/Shell";

/** Answers to what people really ask, in their words. */
interface Answer {
    ask: string;
    text: string[];
    go?: { label: string; tab: TabId };
}

const props = defineProps<{ member?: number }>();
const win = inject(WINDOW_KEY)!;
const { core } = useBcsVersion();
const local = props.member === undefined;

const TOPICS: { title: string; answers: Answer[] }[] = [
    {
        title: "Controlling someone",
        answers: [
            {
                ask: "How do I put rules on someone else?",
                text: [
                    "1. Click them in the room and open their profile.",
                    "2. Click the BCS button, the heart lock on the left. Now you see their BCS, with their name on top.",
                    "3. On the Rules tab, pick a preset like Doll or switch single rules on.",
                    "If you can only look, they do not let you yet. They can change that in their own BCS under Permissions, or you ask for their keys at the top of their BCS.",
                ],
            },
            {
                ask: "They do not have BCS. Can I still do something?",
                text: [
                    "No, rules only work on people who have BCS. The other way round it works: someone without BCS can control you by whispering \"!bcs doll\" or \"!bcs kneel\" to you, if they may change your rules or give you commands. \"!bcs off\" ends a preset.",
                ],
            },
            {
                ask: "What if they play without BCS?",
                text: [
                    "Their rules, curses and lost bets do nothing until they start it again. Nothing is deleted: then everything is back on.",
                    "You get a beep and a line in the chat after about 2 minutes, whether they are in your room or in another one. It is also in your Logs.",
                    "In other rooms this works for your own submissives, and for people whose keys you have if you are friends in the game. You have to be online yourself, and to have met them with BCS on since both of you have version 0.1.6.",
                    "A crash or a lost connection does not count. You can switch this off in Settings, under General.",
                ],
            },
            {
                ask: "What is the difference between rules, curses and commands?",
                text: [
                    "Rules say what somebody must or cannot do, like not talking. They stay until someone switches them off.",
                    "Curses hold a place on the body: what belongs there comes back when it is taken off.",
                    "Commands happen once, right away, like kneeling or saying something.",
                ],
            },
        ],
    },
    {
        title: "Bets",
        answers: [
            {
                ask: "I won a bet. How do I let them go?",
                text: [
                    "Restraints: just take them off in the game. They stay off.",
                    "Everything else: open Bets in your own BCS. Under \"What you won\", click \"Let them off\". They have to be in the same room.",
                ],
                go: { label: "Open Bets", tab: "bets" },
            },
            {
                ask: "I lost a bet. How do I get out?",
                text: [
                    "Bets shows what you lost and how long it lasts.",
                    "Restraints: anyone else can take them off you, and then they stay off. Only what your owner won, or the one person who controls you, is theirs to take off.",
                    "Rules: they end when the time is up, or when the winner or your owner lets you off.",
                    "If it was \"until the winner lets go\", you can end it yourself after 7 days.",
                ],
                go: { label: "Open Bets", tab: "bets" },
            },
        ],
    },
    {
        title: "Being controlled",
        answers: [
            {
                ask: "Something does not work or a button is gone. Is that a bug?",
                text: [
                    "Most of the time it is a rule. BCS says which one the first time it gets in your way, who put it on you and who can switch it off. Look in the chat.",
                    "Rules lists everything that is on. \"/bcs rules\" in the chat shows the same list.",
                    "If an item keeps coming back, it is a curse or something you lost in a bet. See Curses and Bets.",
                    "If an item has no Remove button for anyone, something else usually covers it: in the game nobody gets to a collar under a hood, or to anything in a box. Take off what covers it first. If that was lost in a bet, the owner still gets to everything underneath.",
                ],
                go: { label: "Open Rules", tab: "rules" },
            },
            {
                ask: "Why does an item keep coming back?",
                text: [
                    "Either you lost it in a bet, or that place on your body is cursed. Look under Bets and Curses. If it is in neither, another add-on like BCX may be doing it.",
                ],
                go: { label: "Open Curses", tab: "curses" },
            },
            {
                ask: "How do I get the eternal collar off?",
                text: [
                    "Nobody can take it off, not you and not your owner. That is the point of it, and why you both had to type a word before it locked.",
                    "It only ends if your owner releases you in the game, so that they no longer own you.",
                    "There is no time limit. You cannot reset your BCS while it is on, even if your owner has been gone for a long time.",
                ],
            },
            {
                ask: "Why can't I change my own rules?",
                text: [
                    "The line under your name tells you. Usually your setup gives the control to others, strict mode is on, or someone has your keys. Single rules can also be locked by your owner, a lost bet or your eternal collar: that is written next to the rule.",
                    "Whoever controls you can change it.",
                ],
            },
            {
                ask: "How do I decide who may control me?",
                text: [
                    "The easy way: Settings, then Setup. A few questions, and BCS arranges the rest.",
                    "The exact way: Permissions, where you choose it for every single thing.",
                    "For one evening: Settings, then \"Give someone your keys\". They control your BCS until they give them back.",
                ],
                go: { label: "Open Settings", tab: "settings" },
            },
            {
                ask: "How do I get out completely?",
                text: [
                    "Settings, then \"Strict mode and reset\": a full reset deletes everything in your BCS. There can be a waiting time, and that page tells you how long.",
                    "In an emergency, load the club without BCS. Its rules stop at once. Restraints stay on, and the game's safeword may have to be switched on again in its preferences. Whoever controls you is told that BCS is missing, and the room may hear it later.",
                ],
            },
        ],
    },
    {
        title: "Something else",
        answers: [
            ...(core.Mode === "tandem" ? [{
                ask: "I use BCX too. Which one counts?",
                text: [
                    "Both work side by side. If the same rule or curse is on in both, only one of them handles it. You choose which one under Settings, General, \"The same rule or curse in both\".",
                ],
                go: { label: "Open Settings", tab: "settings" as const },
            }] : []),
            {
                ask: "Something does not work. Whom do I tell?",
                text: [
                    "Write to adelinxoxo on Discord, or report it on the project page. Say what you did and what happened. A screenshot helps.",
                    BCS_REPO ? `${BCS_REPO}/issues` : "",
                ].filter((line) => line !== ""),
            },
        ],
    },
];

const search = ref("");
const topics = computed(() => {
    const words = search.value.trim().toLocaleLowerCase().split(/\s+/).filter((word) => word !== "");
    return TOPICS.map((topic) => ({
        ...topic,
        answers: topic.answers.filter((a) => words.every((word) => `${a.ask} ${a.text.join(" ")}`.toLocaleLowerCase().includes(word))),
    })).filter((topic) => topic.answers.length > 0);
});
const open = ref<string | null>(null);
</script>

<template>
    <div class="flex max-w-3xl flex-col gap-5">
        <input v-model="search" type="text" class="w-full max-w-sm" placeholder="Search, like: bet, keys, item" aria-label="Search the help">
        <p v-if="topics.length === 0" class="text-fg-dim">Nothing found. Try another word, or ask adelinxoxo on Discord.</p>
        <section v-for="topic in topics" :key="topic.title">
            <h3 class="pb-1.5 text-lg font-semibold">{{ topic.title }}</h3>
            <div v-for="answer in topic.answers" :key="answer.ask" style="border-top: 1px solid var(--bcs-border);">
                <button
                    class="flex w-full items-center gap-3 px-1 py-2.5 text-left hover:bg-surface"
                    :aria-expanded="open === answer.ask"
                    @click="open = open === answer.ask ? null : answer.ask"
                >
                    <span class="min-w-0 flex-1">{{ answer.ask }}</span>
                    <span class="text-fg-dim" aria-hidden="true">{{ open === answer.ask ? "&#8722;" : "+" }}</span>
                </button>
                <div v-if="open === answer.ask" class="flex flex-col items-start gap-2 px-1 pb-4">
                    <p v-for="line in answer.text" :key="line" class="select-text break-words text-fg-dim">{{ line }}</p>
                    <button
                        v-if="answer.go && local"
                        class="rounded-md bg-surface px-3 py-1 hover:bg-surface-hover"
                        style="border: 1px solid var(--bcs-border);"
                        @click="win.goTo?.(answer.go.tab)"
                    >{{ answer.go.label }}</button>
                </div>
            </div>
        </section>
    </div>
</template>
