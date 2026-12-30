<script setup lang="ts">
import { Button } from '@syncshio/kano-plugin-sdk/host'

defineProps<{
  hasPrevious: boolean
  hasNext: boolean
  busy?: boolean
}>()

const emit = defineEmits<{ move: [delta: number] }>()
</script>

<template>
  <Button
    v-if="hasPrevious"
    rounded
    severity="secondary"
    icon="i-lucide-chevron-left"
    class="!absolute left-2 top-1/2 -translate-y-1/2 rounded-full !border !border-border/80 !bg-surface-overlay/90 shadow-sm"
    aria-label="上一项"
    title="上一项（←）"
    :disabled="busy"
    @click="emit('move', -1)"
  />
  <Button
    v-if="hasNext"
    rounded
    severity="secondary"
    icon="i-lucide-chevron-right"
    class="!absolute right-2 top-1/2 -translate-y-1/2 rounded-full !border !border-border/80 !bg-surface-overlay/90 shadow-sm"
    aria-label="下一项"
    title="下一项（→）"
    :disabled="busy"
    @click="emit('move', 1)"
  />
</template>
