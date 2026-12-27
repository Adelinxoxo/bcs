<script setup lang="ts">
/**
 * An on/off switch that always shows what is so. The browser flips a checkbox at every click, also when the
 * change is refused, waits for a question or for somebody else's BCS: so it goes back first, and follows `on`.
 */
const props = defineProps<{ on: boolean }>();
const emit = defineEmits<{ flip: [] }>();

function clicked(event: Event): void {
    (event.target as HTMLInputElement).checked = props.on;
    emit("flip");
}
</script>

<template>
    <input type="checkbox" :checked="on" @change="clicked($event)">
</template>
