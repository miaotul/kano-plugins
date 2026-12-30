<script setup lang="ts">
import { computed } from 'vue'
import { KanoBadge } from '@syncshio/kano-plugin-sdk/host'
import MediaViewport from './MediaViewport.vue'
import PreviewStageNav from './PreviewStageNav.vue'
import { aspectRatioLabel, sourceFormatLabel, type OutputFile } from './output-gallery'
import { formatFileSize } from '@syncshio/kano-plugin-sdk'

const props = defineProps<{
  item: OutputFile
  source: string
  thumbnailSource?: string
  hasPrevious: boolean
  hasNext: boolean
  busy: boolean
  sourceFormat?: string
}>()
const emit = defineEmits<{
  move: [delta: number]
  toast: [payload: { level: 'success' | 'error'; title: string; message?: string }]
}>()

const ratio = computed(() => aspectRatioLabel(props.item.width, props.item.height))
const formatLabel = computed(() => sourceFormatLabel(props.sourceFormat ?? props.item.sourceFormat))
</script>
<template>
  <MediaViewport
    class="kano-gallery-output-media h-full"
    :source="source"
    :thumbnail-source="thumbnailSource"
    :kind="item.kind === 'video' ? 'video' : 'image'"
    :label="item.name"
    :known-width="item.width"
    :known-height="item.height"
    :duration-ms="item.durationMs"
    :fps="item.mediaMeta?.fps"
    @toast="emit('toast', $event)"
  >
    <template #metadata>
      <span v-if="ratio">{{ ratio }}</span>
      <span>{{ formatFileSize(item.size) }}</span>
      <KanoBadge v-if="formatLabel" :label="formatLabel" size="xs" />
      <slot name="toolbar" />
    </template>
    <template #overlay>
      <PreviewStageNav
        :has-previous="hasPrevious"
        :has-next="hasNext"
        :busy="busy"
        @move="emit('move', $event)"
      />
    </template>
  </MediaViewport>
</template>
