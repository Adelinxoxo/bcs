<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { drawOutfit } from "@/system/bets/Picture";
import type { ClothItem } from "@/system/bets/Outfit";
import type { SetItem } from "@/system/bets/BetTypes";

/** How an outfit looks on somebody here, drawn by the game itself. */
const props = defineProps<{ who: number; items: readonly SetItem[]; clothes: readonly ClothItem[]; name: string }>();
const canvas = ref<HTMLCanvasElement | null>(null);
const shown = ref(true);
let stop: (() => void) | null = null;

function draw(): void {
    stop?.();
    stop = canvas.value && drawOutfit(canvas.value, props.who, props.items, props.clothes);
    shown.value = stop !== null;
}
onMounted(draw);
// Not when it is the same outfit again: the table is rebuilt with every message
watch(() => JSON.stringify([props.who, props.items, props.clothes]), draw);
onBeforeUnmount(() => stop?.());
</script>

<template>
    <canvas
        v-show="shown"
        ref="canvas"
        width="500"
        height="1000"
        role="img"
        :aria-label="`${name}, as it would look`"
        class="shrink-0 rounded-lg bg-surface"
        style="width: 160px; height: 320px;"
    />
</template>
