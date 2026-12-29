<script setup lang="ts">
/** What the Dominant setup means for rules and curses. With `closed` their BCS is so old that nothing can be on them. */
defineProps<{ what: "Rules" | "Curses"; local: boolean; closed: boolean }>();
</script>

<template>
    <p v-if="closed" class="max-w-3xl">{{ what }} never apply to them: their setup is Dominant, and their BCS is not up to date.</p>
    <p v-else-if="!local" class="max-w-3xl">Their setup is Dominant, so what is on here is up to them. Others can only change it if they allow it.</p>
    <p v-else-if="what === 'Curses'" class="max-w-3xl text-fg-dim">
        Your setup is Dominant, so nobody else can curse you, unless you allow it under Permissions. Your own curses work, for example to always keep your hair, eyes or freckles, whatever you wear.
    </p>
    <p v-else class="max-w-3xl text-fg-dim">
        Your setup is Dominant, so nobody else can put rules on you, unless you allow it under Permissions. You can put any of them on yourself. For rules on somebody else, open their profile in the game and click the heart lock on the left.
    </p>
</template>
