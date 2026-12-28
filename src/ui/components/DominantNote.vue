<script setup lang="ts">
/** Why nothing can be put on somebody with the Dominant setup, and where to go instead. */
defineProps<{ what: "Rules" | "Curses"; local: boolean }>();
</script>

<template>
    <p v-if="local" class="max-w-3xl">
        {{ what }} never apply to you, because your setup is Dominant. To put {{ what.toLowerCase() }} on somebody else, open their profile in the game and click the heart lock on the left. You can pick another setup on Home, under Setup.
    </p>
    <p v-else class="max-w-3xl">{{ what }} never apply to them, because their setup is Dominant.</p>
</template>
