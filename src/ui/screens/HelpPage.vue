<script setup lang="ts">
import { computed, inject, ref } from "vue";
import { NAV_KEY, WINDOW_KEY } from "@/ui/nav";
import ReportPage from "@/ui/screens/ReportPage.vue";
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
const nav = inject(NAV_KEY)!;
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
                ask: "Can I still talk to them in a preset like Doll or Unheard?",
                text: [
                    "Yes, if you are in charge of them: their owner, whoever has their keys, or whoever put the preset on them. Whisper or beep to them, and they can answer the same way. The Rules tab shows who that is.",
                    "For whoever put the preset on, this ends when the preset ends.",
                ],
            },
            {
                ask: "What if they play without BCS?",
                text: [
                    "You find out. After about 2 minutes you get a beep and a line in the chat, whether they are in your room or in another one. It is also in your Logs.",
                    "Nothing is lost: as soon as they start BCS again, their rules, curses and lost bets are back on.",
                    "In other rooms this works for your own submissives, and for people whose keys you have if you are friends in the game. You have to be online yourself, and to have met them with BCS on since both of you have version 0.1.6.",
                    "A crash or a lost connection does not count. You can switch this off: Home, then Settings.",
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
                ask: "How do I bet an outfit?",
                text: [
                    "Open Bets. Under \"Your outfits and restraints\", choose whose outfit you want and click \"Save\". It can be anybody in the room, or yourself.",
                    "At the table, click \"Add something\", then \"Outfit\", and pick it. You both see how it would look.",
                    "Do you have outfits in BCOM, BCX or WCE? Copy one there as a code and click \"Paste an outfit code\". A whole BCOM backup goes in with \"Load from a file\".",
                    "Your outfits are saved with your account in the game. \"Save all as a file\" gives you one more copy on your computer.",
                ],
                go: { label: "Open Bets", tab: "bets" },
            },
            {
                ask: "I lost a bet. When is it over?",
                text: [
                    "Bets shows what you lost and how long it lasts.",
                    "Restraints: anyone else can take them off you, and then they stay off. Only what your owner won, or the one person who controls you, is theirs to take off.",
                    "An outfit: your own clothes are put away and come back by themselves when it is over. Until then others can change what you wear, but you can't.",
                    "What you were wearing already is never part of a bet. Nothing goes where you have a collar, a present or a curse.",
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
                ask: "Can I always keep my hair, eyes or freckles?",
                text: [
                    "Yes, curse them yourself. Open Curses, click \"Curse a body part\" and then Body. Whatever outfit you put on, they come back. Your face still moves.",
                    "This works in every setup in which you may change your curses, also as a Dominant. To change something later, remove that curse, change it, and curse it again.",
                ],
                go: { label: "Open Curses", tab: "curses" },
            },
            {
                ask: "Does the eternal collar ever come off?",
                text: [
                    "Nobody can take it off, not you and not your owner. That is the point of it, and why you both had to type a word before it locked.",
                    "It only ends if your owner releases you in the game, so that they no longer own you.",
                    "There is no time limit. You cannot reset your BCS while it is on, even if your owner has been gone for a long time.",
                ],
            },
            {
                ask: "What do Active, Enforced, Logged and Announced mean?",
                text: [
                    "Active: the rule is on.",
                    "Enforced: it really stops you. When this is off you can still do it, but it counts as breaking the rule.",
                    "Logged: breaking the rule, or trying to, goes in your log.",
                    "Announced: the people in the room are told as well.",
                    "Conditions: the rule is only in effect in certain rooms, with certain people or at certain times. Global conditions are one set for all rules.",
                ],
                go: { label: "Open Rules", tab: "rules" },
            },
            {
                ask: "I have an owner but I am Dominant. Who controls me?",
                text: [
                    "Nobody, not even your owner. Only you can put rules and curses on yourself.",
                    "If you want your owner to have control, click \"Give your owner control\" at the top of your BCS, or let them ask for it. Everyone else stays out.",
                    "Once your owner has control, only they can give it back, also if you had another setup before. Otherwise Dominant would be an easy way out.",
                    "In every other setup, your owner always has full control.",
                ],
            },
            {
                ask: "I am Dominant. What can be on me?",
                text: [
                    "Whatever you put on yourself: rules, presets, curses, strict mode. Others can do nothing to you, until you allow it.",
                    "To allow it, open Permissions and choose who may do what. \"Nobody\" is what it says there at first. To let one person do nearly everything, give them your keys on Home.",
                    "If you had another setup before, the rules and curses that others put on you went off when you became Dominant. Your own stayed.",
                ],
                go: { label: "Open Permissions", tab: "permissions" },
            },
            {
                ask: "What does \"At your mercy\" do?",
                text: [
                    "It is a switch at the top of somebody's BCS, for their owner and for whoever has their keys. While it is on, nobody else can change anything in it, not even the person themselves. Everyone else can only look.",
                    "Only the one who switched it on, or the owner, can switch it off. Everything they had allowed before counts again then.",
                ],
            },
            {
                ask: "What are strict mode and hardcore mode?",
                text: [
                    "Strict mode: you cannot change anything in your own BCS for at least 7 days. Your owner can switch it on without asking, anyone else has to ask you first.",
                    "Hardcore mode: while your hands are bound, you cannot open your BCS at all, and people whose own hands are bound cannot change anything in it.",
                    "Both switches are at the top of your BCS.",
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
                    "The easy way: Setup, on the Home page. A few questions, and BCS arranges the rest.",
                    "The exact way: Permissions, where you choose it for every single thing.",
                    "For one evening: Your keys, on the Home page. Give them to someone, and they control your BCS until they give them back.",
                ],
                go: { label: "Open Home", tab: "home" },
            },
        ],
    },
    {
        title: "Something else",
        answers: [
            ...(core.Mode === "tandem" ? [{
                ask: "I use BCX too. Which one counts?",
                text: [
                    "Both work side by side. If the same rule or curse is on in both, only one of them handles it. You choose which one: Home, then Settings, \"The same rule or curse in both\".",
                ],
                go: { label: "Open Home", tab: "home" as const },
            }] : []),
            {
                ask: "Something does not work. Whom do I tell?",
                text: [
                    "Click \"Report a problem\" at the top of this page, write what you did and what happened, and click \"Send it\". BCS adds which versions you use and what went wrong.",
                    "You can also copy it, there or with /bcs report in the chat, and send it to adelinxoxo on Discord or put it on the project page. There you can add a screenshot, which helps.",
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
        <div class="flex flex-wrap items-center gap-2">
            <input v-model="search" type="text" class="w-full max-w-sm" placeholder="Search, like: bet, keys, item" aria-label="Search the help">
            <button
                class="rounded-lg bg-surface px-4 py-1.5 hover:bg-surface-hover"
                style="border: 1px solid var(--bcs-border);"
                @click="nav.push({ component: ReportPage, title: 'Report a problem' })"
            >Report a problem</button>
        </div>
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
