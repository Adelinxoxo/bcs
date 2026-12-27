<script setup lang="ts">
import { computed, ref } from "vue";
import { bcsCharacter, useBcsVersion } from "@/ui/composables";
import type Authority from "@/modules/Authority";
import type Commands from "@/modules/Commands";
import SwitchBox from "@/ui/components/SwitchBox.vue";

const props = defineProps<{ member?: number }>();
const { version, touch, core } = useBcsVersion();

const commands = core.ModuleManager.getModule<Commands>("commands")!;
const local = props.member === undefined;
const character = bcsCharacter(props.member);
const dead = computed(() => {
    version.value;
    return !local && (character === null || bcsCharacter(props.member) === null);
});

const canUse = computed(() => {
    version.value;
    if (local) {
        return commands.canUseOnSelf();
    }
    const authority = core.ModuleManager.getModule<Authority>("authority");
    return character !== null && (authority?.remoteHasPermission(character, "commands.use") ?? false);
});
const definitions = computed(() => {
    version.value;
    return [...commands.Definitions];
});
const whisperOn = computed(() => {
    version.value;
    return commands.getSetting<boolean>("whisperCommands") === true;
});

/** The text typed for each command that takes one. */
const texts = ref<Record<string, string>>({});

function invoke(definition: (typeof definitions.value)[number]): void {
    if (canUse.value) {
        commands.invoke(definition, texts.value[definition.id] ?? "", character);
    }
}

function toggleWhisper(): void {
    commands.setSetting("whisperCommands", !whisperOn.value);
    touch();
}
</script>

<template>
    <p v-if="dead" class="text-fg-dim">They are no longer in this room.</p>
    <div v-else class="flex h-full flex-col gap-3">
        <label v-if="local" class="flex cursor-pointer items-center gap-2 self-end" title="Works for people without BCS too, if you allow them to command you">
            <SwitchBox
                role="switch"
                :on="whisperOn"
                @flip="toggleWhisper()"
            />
            <span>Others may also whisper these to me, like "!bcs kneel". That works without BCS too.</span>
        </label>
        <p v-if="!canUse" class="px-2 text-fg-dim">You may not use commands here.</p>

        <div class="@container flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
            <div
                v-for="definition in definitions"
                :key="definition.id"
                class="flex flex-col gap-x-4 gap-y-1.5 rounded-lg px-3 py-2 hover:bg-surface @md:flex-row @md:items-center"
            >
                <button
                    class="w-44 max-w-full shrink-0 rounded-lg bg-surface px-3 py-2 font-semibold hover:bg-surface-hover disabled:opacity-50"
                    style="border: 1px solid var(--bcs-border);"
                    :disabled="!canUse"
                    @click="invoke(definition)"
                >{{ definition.name }}</button>
                <div class="min-w-0 flex-1">
                    <span class="block text-sm text-fg-dim">{{ definition.description }}</span>
                    <select
                        v-if="definition.argument?.options"
                        v-model="texts[definition.id]"
                        class="mt-1.5 max-w-full"
                        :aria-label="definition.name"
                        :disabled="!canUse"
                    >
                        <option :value="undefined" disabled>{{ definition.argument.label }}</option>
                        <option v-for="option in definition.argument.options" :key="option">{{ option }}</option>
                    </select>
                    <input
                        v-else-if="definition.argument"
                        v-model="texts[definition.id]"
                        type="text"
                        class="mt-1.5 w-full max-w-md"
                        :maxlength="definition.argument.maxChars"
                        :placeholder="definition.argument.label"
                        :aria-label="`${definition.name}: ${definition.argument.label}`"
                        :disabled="!canUse"
                        @keydown.enter="invoke(definition)"
                    >
                </div>
            </div>
        </div>
    </div>
</template>
