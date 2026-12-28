<script setup lang="ts">
import { computed, ref, shallowRef } from "vue";
import { useBcsVersion } from "@/ui/composables";
import { LENGTHS, lengthText, pickedName, piecesText } from "@/system/bets/BetTypes";
import type { SetItem, StakeKind } from "@/system/bets/BetTypes";
import { RULE_PRESETS } from "@/system/rules/RulePresets";
import { describeRule } from "@/system/rules/RuleTypes";
import { listed } from "@/system/bets/Cover";
import OutfitPicture from "@/ui/components/OutfitPicture.vue";
import SaveWorn from "@/ui/components/SaveWorn.vue";
import { MemberNumberToName } from "@/utils/Messaging";
import { unfinished } from "@/system/rules/Unfinished";
import ItemsEditor from "@/ui/screens/ItemsEditor.vue";
import type Bets from "@/modules/Bets";
import type Core from "@/modules/Core";
import type Rules from "@/modules/Rules";

/** One more thing for the table: what kind, which one, how long. */
const props = defineProps<{ who: number }>();
const emit = defineEmits<{ add: [stake: unknown]; cancel: [] }>();
const { version, core } = useBcsVersion();
const bets = core.ModuleManager.getModule<Bets>("bets")!;
const rules = core.ModuleManager.getModule<Rules>("rules")!;
const mine = props.who === Player.MemberNumber;
/** One line about what this means for whoever loses. */
const NOTES: Partial<Record<Choice, string>> = {
    rule: `${mine ? "You get" : "They get"} these rules when ${mine ? "you lose" : "they lose"}. Afterwards everything is as it was before.`,
    preset: `${mine ? "You get" : "They get"} a whole set of rules when ${mine ? "you lose" : "they lose"}.`,
    craft: `One of your crafted items goes on ${mine ? "you" : "them"} and comes back when ${mine ? "you take" : "they take"} it off.`,
    set: `Restraints go on ${mine ? "you" : "them"} and come back when ${mine ? "you take" : "they take"} them off. Others can take them off.`,
    outfit: `${mine ? "Your clothes come off and you wear" : "Their clothes come off and they wear"} this outfit until the bet is over. Then ${mine ? "you get your" : "they get their"} own clothes back.`,
};
const AMOUNTS = LENGTHS.map((length) => length.minutes).filter((m) => m > 0);

type Choice = "rule" | "preset" | "craft" | "outfit" | Exclude<StakeKind, "rules">;
const KINDS: { id: Choice; label: string; kind: StakeKind }[] = [
    { id: "time", label: mine ? "Your time" : "Their time", kind: "time" },
    { id: "rule", label: "Rules", kind: "rules" },
    { id: "preset", label: "A preset", kind: "rules" },
    { id: "craft", label: "Crafted item", kind: "set" },
    { id: "set", label: "Restraints", kind: "set" },
    { id: "outfit", label: "Outfit", kind: "set" },
    { id: "double", label: "Double or nothing", kind: "double" },
    { id: "freedom", label: "Freedom", kind: "freedom" },
];
/** Only what makes sense for this person right now, so nobody with an owner is asked for their freedom. */
const kinds = computed(() => {
    version.value;
    return KINDS.filter((k) => bets.stakeRefusal({ kind: k.kind, who: props.who }) === null
        && !bets.Table?.stakes.some((stake) => stake.kind === k.kind && stake.who === props.who && ["time", "double", "freedom"].includes(k.kind)));
});
/** Why there are no rules to pick, which looks like something is missing otherwise. */
const noRules = computed(() => {
    version.value;
    return bets.stakeRefusal({ kind: "rules", who: props.who }) !== null;
});
const minutes = ref(60);
/** Time: what losing and winning do to it, and an end for what has none. */
const lose = ref(1440);
const win = ref(0);
const outlook = computed(() => {
    version.value;
    return bets.sentence(props.who);
});
const start = ref(outlook.value.left === 0 ? 1440 : 0);
const time = computed(() => ({ who: props.who, minutes: Number(lose.value), off: Number(win.value), start: outlook.value.endless > 0 ? Number(start.value) : 0 }));
const kind = ref<Choice | null>(!mine && kinds.value.some((k) => k.id === "time") ? "time" : null);

const search = ref("");
const chosen = ref<string[]>([]);
const found = computed(() => {
    const term = search.value.trim().toLocaleLowerCase();
    return rules.Definitions.filter((d) => !chosen.value.includes(d.id) && !bets.cannotBet(d.id, props.who) && unfinished(d, {}) === null
        && (term === "" || d.name.toLocaleLowerCase().includes(term) || d.category.toLocaleLowerCase().includes(term)))
        .sort((a, b) => a.name.localeCompare(b.name));
});
const locked = computed(() => {
    version.value;
    return rules.Definitions.filter((d) => bets.cannotBet(d.id, props.who)).length;
});
const nameOf = (id: string): string => rules.getDefinition(id)?.name ?? id;

const presets = [...RULE_PRESETS, ...core.ModuleManager.getModule<Core>("core")!.OwnRulePresets
    .map((p) => ({ name: p.name ?? "My preset", description: "", rules: p.rules ?? {} }))];
const preset = ref(0);

const sets = computed(() => {
    version.value;
    return bets.Sets.filter((s) => !s.clothes);
});
/** Which set; nothing = picked right here. */
const set = ref(sets.value[0]?.id ?? "");
const outfits = computed(() => {
    version.value;
    return bets.Sets.filter((s) => s.clothes);
});
const outfit = ref(outfits.value[0]?.id ?? "");
/** Whether to save another outfit right here; without any there is nothing else to do. */
const saving = ref(false);
/** The saved one that is chosen. */
const saved = computed(() => {
    const id = kind.value === "outfit" ? outfit.value : kind.value === "set" ? set.value : "";
    version.value;
    return bets.Sets.find((s) => s.id === id);
});
const clothes = computed(() => saved.value?.clothes ?? []);
const picked = shallowRef<{ items: SetItem[]; cursed?: SetItem["group"] }>({ items: [] });
const hidden = ref(false);

/** The player's crafts, the ones with an LSCG curse first. */
const crafts = bets.crafts().sort((a, b) => Number(b.once ?? false) - Number(a.once ?? false) || a.name.localeCompare(b.name));
const craftSearch = ref("");
const foundCrafts = computed(() => crafts.filter((item) => item.name.toLocaleLowerCase().includes(craftSearch.value.trim().toLocaleLowerCase())));
const craft = shallowRef<SetItem | null>(null);

const wanted = computed(() => (kind.value === "craft" ? craft.value ? [craft.value] : [] : kind.value === "set" ? (saved.value ?? picked.value).items : saved.value?.items ?? []));
/** Nothing goes where something is already: that could be a present, or their owner's. */
const there = (group: SetItem["group"]): string | null => bets.takenBy(props.who, group);
const items = computed(() => {
    version.value;
    return wanted.value.filter((item) => there(item.group) === null);
});
const takenNote = computed(() => {
    const out = wanted.value.filter((item) => !items.value.includes(item));
    return out.length === 0 ? null : `${mine ? "You have" : "They have"} something on there already: ${listed(out.map((item) => there(item.group) ?? item.name))}. `
        + `${items.value.length === 0 && clothes.value.length === 0 ? "Pick something for a free place." : `Left out: ${listed(out.map((item) => item.name))}.`} What ${mine ? "you wear" : "they wear"} is never part of a bet.`;
});
/** An LSCG curse is paid the moment it is on, so it needs no time. */
const timeless = computed(() => clothes.value.length === 0 && items.value.length > 0 && items.value.every((item) => item.once));
const curseNote = computed(() => {
    version.value;
    return items.value.some((item) => item.once) ? bets.curseNote(props.who) : null;
});

/** Why the rest cannot be bet either, like an LSCG curse on somebody with an unlocked collar. */
const refusal = computed(() => {
    version.value;
    return items.value.length + clothes.value.length > 0 ? bets.stakeRefusal({ kind: "set", who: props.who, items: items.value, clothes: clothes.value }) : null;
});
const coverNote = computed(() => {
    version.value;
    return items.value.length > 0 ? bets.coverNote(props.who, items.value) : null;
});

const clothesNote = computed(() => {
    version.value;
    return bets.clothesNote(props.who, clothes.value);
});

const ready = computed(() => kind.value !== null && (kind.value !== "rule" || chosen.value.length > 0) && (!["craft", "set", "outfit"].includes(kind.value) || (items.value.length + clothes.value.length > 0 && refusal.value === null)));

function done(): void {
    const base = { who: props.who, minutes: Number(minutes.value) };
    switch (kind.value) {
        case "rule":
            emit("add", {
                ...base, kind: "rules", rules: Object.fromEntries(chosen.value.map((id) => [id, {}])),
                name: pickedName(chosen.value.map(nameOf)),
            });
            break;
        case "preset": {
            const { name, rules: content } = presets[preset.value]!;
            emit("add", { ...base, kind: "rules", name, rules: content });
            break;
        }
        case "craft":
            emit("add", { ...base, minutes: timeless.value ? 60 : base.minutes, kind: "set", name: craft.value!.name.slice(0, 60), items: items.value, hidden: hidden.value });
            break;
        case "set": {
            const { cursed } = saved.value ?? picked.value;
            const name = saved.value?.name ?? pickedName(items.value.map((item) => item.name));
            emit("add", { ...base, kind: "set", name, items: items.value, cursed, hidden: hidden.value });
            break;
        }
        case "outfit":
            emit("add", { ...base, kind: "set", name: saved.value!.name, items: items.value, clothes: clothes.value, cursed: saved.value!.cursed, hidden: hidden.value });
            break;
        case "time":
            emit("add", { ...time.value, kind: "time" });
            break;
        case null:
            break;
        default:
            emit("add", { ...base, kind: kind.value });
    }
}
</script>

<template>
    <div class="flex flex-col gap-3 rounded-lg bg-surface p-3">
        <div class="flex flex-wrap gap-2" role="group" aria-label="What to add">
            <button
                v-for="k in kinds"
                :key="k.id"
                class="rounded-md px-3 py-1"
                :class="kind === k.id ? 'font-semibold' : 'hover:bg-surface-hover'"
                :style="kind === k.id ? 'background: var(--bcs-fill); border: 1px solid transparent; background-origin: border-box; color: var(--bcs-on-accent);' : 'border: 1px solid var(--bcs-border);'"
                :aria-pressed="kind === k.id"
                @click="kind = k.id"
            >{{ k.label }}</button>
        </div>

        <p v-if="kind && NOTES[kind]" class="text-sm text-fg-dim">{{ NOTES[kind] }}</p>
        <p v-if="noRules" class="text-sm text-fg-dim">There are no rules to pick, because rules never apply to {{ mine ? "you" : "them" }} with the Dominant setup.</p>

        <template v-if="kind === 'rule'">
            <div v-if="chosen.length > 0" class="flex flex-wrap gap-2">
                <button v-for="id in chosen" :key="id" class="rounded-md bg-surface-hover px-2.5 py-1 text-sm" title="Take it out" @click="chosen = chosen.filter((c) => c !== id)">{{ nameOf(id) }} &#10005;</button>
            </div>
            <input v-model="search" type="text" placeholder="Find a rule" aria-label="Find a rule">
            <div class="flex max-h-52 flex-col overflow-y-auto">
                <button v-for="d in found" :key="d.id" class="rounded px-2 py-1 text-left hover:bg-surface-hover" :title="describeRule(d, MemberNumberToName(who))" @click="chosen = [...chosen, d.id]">{{ d.name }}</button>
            </div>
            <p v-if="locked > 0" class="text-sm text-fg-dim">{{ locked === 1 ? "One rule is" : `${locked} rules are` }} not in this list, because only {{ mine ? "your" : "their" }} owner may change {{ locked === 1 ? "it" : "them" }}.</p>
        </template>
        <label v-else-if="kind === 'preset'" class="flex flex-col gap-2">
            <select v-model="preset" aria-label="Preset">
                <option v-for="(p, i) in presets" :key="i" :value="i">{{ p.name }} ({{ Object.keys(p.rules).length }} rules)</option>
            </select>
            <span class="text-sm text-fg-dim">{{ presets[preset]!.description }}</span>
        </label>
        <template v-else-if="kind === 'craft'">
            <p v-if="crafts.length === 0" class="text-fg-dim">You have no crafted items to wear.</p>
            <template v-else>
                <input v-model="craftSearch" type="text" placeholder="Find one of your crafts" aria-label="Find one of your crafts">
                <div class="flex max-h-52 flex-col overflow-y-auto">
                    <button
                        v-for="(item, i) in foundCrafts"
                        :key="i"
                        class="flex items-baseline gap-3 rounded px-2 py-1 text-left enabled:hover:bg-surface-hover disabled:opacity-50"
                        :class="{ 'bg-surface-hover font-semibold': craft === item }"
                        :disabled="there(item.group) !== null"
                        :title="there(item.group) === null ? undefined : `Not possible: ${there(item.group)} is there already`"
                        :aria-pressed="craft === item"
                        @click="craft = item"
                    >
                        <span class="min-w-0 flex-1 truncate">{{ item.name }}</span>
                        <span v-if="there(item.group) !== null" class="text-sm text-fg-dim">Taken</span>
                        <span v-else-if="item.once" class="text-sm text-accent">LSCG curse</span>
                    </button>
                </div>
            </template>
        </template>
        <template v-else-if="kind === 'set'">
                <select v-if="sets.length > 0" v-model="set" aria-label="Set of restraints">
                    <option value="">Pick items now</option>
                    <option v-for="s in sets" :key="s.id" :value="s.id">{{ s.name }} ({{ s.items.length }} items{{ s.cursed ? ", cursed" : "" }})</option>
                </select>
                <ItemsEditor v-if="!saved" :items="picked.items" :cursed="picked.cursed" :taken="there" @change="(items, cursed) => picked = { items, cursed }" />
        </template>
        <template v-else-if="kind === 'outfit'">
            <select v-if="outfits.length > 0" v-model="outfit" aria-label="Outfit">
                <option v-for="s in outfits" :key="s.id" :value="s.id">{{ s.name }} ({{ piecesText(s.clothes!.length) }}{{ s.items.length > 0 ? `, ${s.items.length} restraint${s.items.length === 1 ? "" : "s"}` : "" }}{{ s.cursed ? ", cursed" : "" }})</option>
            </select>
            <p v-else>You have no saved outfit yet. Save what somebody here is wearing:</p>
            <OutfitPicture v-if="saved" :who="who" :items="items" :clothes="clothes" :name="saved.name" />
            <SaveWorn v-if="saving || outfits.length === 0" outfit-only @saved="outfit = $event.id; saving = false" />
            <button v-else class="self-start text-sm text-fg-dim underline underline-offset-2 hover:text-fg" @click="saving = true">Save a new one from somebody here</button>
        </template>
        <template v-else-if="kind === 'time'">
            <p class="text-fg-dim">Play for how long {{ mine ? "you stay" : `${bets.Other!.name} stays` }} as {{ mine ? "you are" : "they are" }}.</p>
            <label v-if="outlook.endless > 0" class="flex flex-wrap items-center gap-3">
                <span class="w-52">{{ outlook.endless === 1 ? "One thing has" : `${outlook.endless} things have` }} no end yet</span>
                <select v-model="start">
                    <option v-if="outlook.left > 0" :value="0">Leave it like that</option>
                    <option v-for="length in AMOUNTS" :key="length" :value="length">First make it {{ lengthText(length) }}</option>
                </select>
            </label>
            <label class="flex flex-wrap items-center gap-3">
                <span class="w-52">If {{ mine ? "you lose" : "they lose" }}</span>
                <select v-model="lose">
                    <option :value="0">Twice the time</option>
                    <option v-for="length in AMOUNTS" :key="length" :value="length">{{ lengthText(length) }} longer</option>
                </select>
            </label>
            <label class="flex flex-wrap items-center gap-3">
                <span class="w-52">If {{ mine ? "you win" : "they win" }}</span>
                <select v-model="win">
                    <option :value="0">Half the time</option>
                    <option v-for="length in AMOUNTS" :key="length" :value="length">{{ lengthText(length) }} off</option>
                </select>
            </label>
            <p role="status">{{ bets.timeOutlook(time) }}</p>
        </template>
        <p v-else-if="kind === 'double'" class="text-fg-dim">What {{ mine ? "you still owe" : "they still owe you" }} from earlier bets lasts twice as long when {{ mine ? "you lose" : "they lose" }}, and is over when {{ mine ? "you win" : "they win" }}.</p>
        <p v-else-if="kind === 'freedom'" style="color: var(--bcs-owner);">{{ mine ? "If you lose, you become their submissive." : "If they lose, they become your submissive." }} It starts as a trial, as always in the club.</p>

        <label v-if="kind === 'craft' || kind === 'set' || (kind === 'outfit' && saved)" class="flex cursor-pointer items-center gap-3">
            <input v-model="hidden" type="checkbox" role="switch">
            <span>Keep it a mystery until it is lost</span>
        </label>
        <p v-if="clothesNote" class="text-sm text-fg-dim">{{ clothesNote }}</p>
        <p v-if="takenNote" class="text-sm" style="color: var(--bcs-owner);">{{ takenNote }}</p>
        <p v-if="refusal" class="text-sm" style="color: var(--bcs-owner);">Not possible: {{ refusal }}.</p>
        <p v-if="coverNote" class="text-sm text-fg-dim">{{ coverNote }}</p>
        <p v-if="curseNote" style="color: var(--bcs-owner);">{{ curseNote }}</p>
        <p v-else-if="timeless" class="text-fg-dim">It is put on one time. After that LSCG does its work, which can also replace ordinary items, and the bet is paid.</p>

        <label v-if="kind && !timeless && !['time', 'double', 'freedom'].includes(kind)" class="flex items-center gap-3">
            <span>How long</span>
            <select v-model="minutes">
                <option v-for="length in LENGTHS" :key="length.minutes" :value="length.minutes">{{ length.label }}</option>
            </select>
        </label>

        <div class="flex gap-3">
            <button class="rounded-md px-4 py-1.5 font-semibold disabled:opacity-50" style="background: var(--bcs-fill); color: var(--bcs-on-accent);" :disabled="!ready" @click="done()">Put it on the table</button>
            <button class="rounded-md px-3 py-1.5 hover:bg-surface-hover" style="border: 1px solid var(--bcs-border);" @click="emit('cancel')">Cancel</button>
        </div>
    </div>
</template>
