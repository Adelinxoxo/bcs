<script setup lang="ts">
import { placeName } from "@/utils/Places";
import type { ClothItem } from "@/system/bets/Outfit";

/** The clothes of an outfit; a click takes one out. */
defineProps<{ clothes: readonly ClothItem[] }>();
const emit = defineEmits<{ remove: [piece: ClothItem] }>();
</script>

<template>
    <div class="flex flex-col gap-2">
        <span>Clothes</span>
        <div class="flex flex-wrap gap-2">
            <button
                v-for="piece in clothes"
                :key="piece.group"
                class="rounded-md bg-surface-hover px-2.5 py-1 text-sm"
                :title="`${placeName(piece.group)}. Click to take it out`"
                :aria-label="`Take out ${piece.name}`"
                @click="emit('remove', piece)"
            >{{ piece.name }} &#10005;</button>
        </div>
    </div>
</template>
