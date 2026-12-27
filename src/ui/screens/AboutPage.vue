<script setup lang="ts">
import { computed } from "vue";
import { useBcsVersion } from "@/ui/composables";
import { CHANGES } from "@/system/Changes";
import { BCS_APP_NAME, BCS_BASED_ON, BCS_MAKER, BCS_VERSION } from "@/system/Constants";

const { version, core } = useBcsVersion();
const bcx = computed(() => {
    version.value;
    return core.Mode === "tandem" ? `Running next to BCX ${window.bcx?.version ?? ""}` : null;
});
</script>

<template>
    <div class="@container">
        <div class="grid grid-cols-1 items-start gap-x-11 gap-y-6 @2xl:grid-cols-3">
            <div class="flex flex-col gap-6">
                <section>
                    <h2 class="text-lg font-semibold">{{ BCS_APP_NAME }}</h2>
                    <p>Version {{ BCS_VERSION }}</p>
                    <p v-if="bcx" class="text-sm text-fg-dim">{{ bcx }}</p>
                </section>
                <section>
                    <h2 class="text-sm text-fg-dim">Made by</h2>
                    <p class="text-2xl font-semibold" style="color: var(--bcs-accent-hover);">{{ BCS_MAKER }}</p>
                    <p class="pt-1 text-sm text-fg-dim">{{ BCS_BASED_ON }}</p>
                </section>
                <section>
                    <h2 class="text-sm text-fg-dim">If you need out</h2>
                    <p class="text-sm">Load the club without BCS and its rules stop at once. Restraints stay on, and the game's safeword may have to be switched on again in its preferences. Whoever controls you is told that BCS is missing, and the room may hear it later.</p>
                </section>
            </div>
            <div class="flex flex-col gap-6 @2xl:col-span-2">
                <section v-for="entry in CHANGES" :key="entry.version">
                    <h2 class="pb-1.5 text-lg font-semibold">New in {{ entry.version }}</h2>
                    <ul style="list-style: none; margin: 0; padding: 0;">
                        <li
                            v-for="change in entry.changes"
                            :key="change"
                            class="px-1 py-2"
                            style="border-top: 1px solid var(--bcs-border);"
                        >{{ change }}</li>
                    </ul>
                </section>
            </div>
        </div>
    </div>
</template>
