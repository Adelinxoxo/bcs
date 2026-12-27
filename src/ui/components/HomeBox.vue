<script setup lang="ts">
import { ICONS } from "@/ui/icons";
import type { IconName } from "@/ui/icons";

/** One box on the first page: what it is, what it is for, and how it stands right now. */
defineProps<{
    icon: IconName;
    label: string;
    note: string;
    /** How it stands; empty = nothing worth a word */
    status?: string | undefined;
    /** Something in there is on: the box lights up. Gold is only for the owner. */
    lit?: "on" | "gold" | undefined;
}>();
</script>

<template>
    <button
        class="bcs-box flex items-start gap-3 rounded-lg px-3 py-2.5 text-left"
        :class="lit ? `bcs-lit-${lit}` : ''"
    >
        <svg class="mt-0.5 shrink-0" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path :d="ICONS[icon]" />
        </svg>
        <span class="min-w-0 flex-1">
            <span class="flex flex-wrap items-baseline justify-between gap-x-2">
                <span class="font-semibold">{{ label }}</span>
                <small v-if="status" class="bcs-status">{{ status }}</small>
            </span>
            <small class="block text-fg-dim" style="font-size: 13px; line-height: 1.35;">{{ note }}</small>
        </span>
    </button>
</template>
