<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { formatFileSize } from '@syncshio/kano-plugin-sdk'
import { audioAudition } from './audio-player-bus'
import FavoriteStarIcon from './FavoriteStarIcon.vue'
import {
  TAG_DOT_CLASS,
  fileExtensionBadge,
  formatCompactCount,
  formatDuration,
  formatSampleRate,
  type OutputFile
} from './output-gallery'
import type { GalleryRpcTag } from './gallery-rpc'

const props = defineProps<{
  item: OutputFile
  thumbnailUrl: string
  mediaUrl?: string
  fitMode: 'cover' | 'contain'
  batch: boolean
  selected: boolean
  highlighted?: boolean
  comparePinned: boolean
  showRelDir: boolean
  rpcAvailable: boolean
  tagLookup: ReadonlyMap<number, GalleryRpcTag>
  disabled: boolean
}>()

const emit = defineEmits<{
  open: [event: MouseEvent]
  toggleSelect: [event: MouseEvent]
  toggleFavorite: []
  contextmenu: [event: MouseEvent]
}>()

const thumbFailed = ref(false)
watch(
  () => props.thumbnailUrl,
  () => {
    thumbFailed.value = false
  }
)

const itemTags = computed(() => {
  const result: GalleryRpcTag[] = []
  for (const id of props.item.tagIds ?? []) {
    const found = props.tagLookup.get(id)
    if (found) result.push(found)
    if (result.length >= 3) break
  }
  return result
})

const extBadge = computed(() => fileExtensionBadge(props.item.name))
const durationLabel = computed(() => formatDuration(props.item.durationMs))
const hasCoverThumb = computed(() => Boolean(props.thumbnailUrl && !thumbFailed.value))

// Secondary metric in footer bar; never repeats what Zone 3 or center body already shows.
const footerMetric = computed(() => {
  const item = props.item
  if (item.kind === 'image' || item.kind === 'video') {
    return item.width && item.height ? `${item.width}×${item.height}` : ''
  }
  if (item.kind === 'audio') {
    return formatSampleRate(item.mediaMeta?.sample_rate)
  }
  if (item.kind === 'model3d') {
    if (item.mediaMeta?.faces) return `${formatCompactCount(item.mediaMeta.faces)} 面`
    if (item.mediaMeta?.vertices) return `${formatCompactCount(item.mediaMeta.vertices)} 顶`
    return formatFileSize(item.size)
  }
  if (item.kind === 'document') {
    if (item.mediaMeta?.line_count) return `${item.mediaMeta.line_count} 行`
    return formatFileSize(item.size)
  }
  return ''
})

// Compact type/duration pill shown only when it adds new information over the card body.
const kindPill = computed(() => {
  const item = props.item
  if (item.kind === 'video') {
    if (durationLabel.value) return durationLabel.value
    return hasCoverThumb.value ? '视频' : ''
  }
  if (item.kind === 'audio') {
    return durationLabel.value || '音频'
  }
  if (item.kind === 'model3d') {
    return hasCoverThumb.value ? '3D' : ''
  }
  if (item.kind === 'image' && item.mediaMeta?.animated) {
    return extBadge.value || '动图'
  }
  return ''
})

// Document cards already indicate ComfyUI workflows in their top header icon.
const showWorkflowBadge = computed(
  () => Boolean(props.item.hasWorkflow) && props.item.kind !== 'document'
)

const isAudioPlaying = computed(
  () =>
    props.item.kind === 'audio' &&
    audioAudition.state.path === props.item.path &&
    audioAudition.state.playing
)
const isAudioCurrent = computed(
  () => props.item.kind === 'audio' && audioAudition.state.path === props.item.path
)
const audioProgressPct = computed(() => {
  if (!isAudioCurrent.value) return 0
  const dur =
    audioAudition.state.duration || (props.item.durationMs ? props.item.durationMs / 1000 : 0)
  if (!dur) return 0
  return Math.max(0, Math.min(100, (audioAudition.state.currentTime / dur) * 100))
})

function toggleAudioPlay() {
  if (!props.mediaUrl) return
  audioAudition.toggle(props.item.path, props.mediaUrl)
}

const docIcon = computed(() => {
  if (props.item.hasWorkflow) return 'i-lucide-workflow'
  const lower = props.item.name.toLowerCase()
  if (lower.endsWith('.srt') || lower.endsWith('.vtt')) return 'i-lucide-captions'
  if (lower.endsWith('.json')) return 'i-lucide-braces'
  if (lower.endsWith('.cube') || lower.endsWith('.mtl')) return 'i-lucide-palette'
  return 'i-lucide-file-text'
})
</script>

<template>
  <div
    class="gallery-asset-card kano-card kano-card-hover group relative overflow-hidden transition-colors"
    :class="
      highlighted
        ? 'border-[color:var(--kano-accent)] ring-2 ring-[color:var(--kano-accent)]/60'
        : (batch && selected) || comparePinned
          ? 'border-[color:var(--kano-border-control-hover)] ring-2 ring-[color:var(--kano-border-control-hover)]'
          : ''
    "
    @contextmenu.prevent="emit('contextmenu', $event)"
  >
    <button
      type="button"
      :aria-label="item.name"
      :title="item.name"
      :aria-pressed="batch ? selected : undefined"
      :disabled="disabled"
      class="block w-full text-left focus-visible:outline-none"
      @click="emit('open', $event)"
    >
      <span
        class="output-card-content relative block aspect-[4/5] overflow-hidden bg-surface-subtle"
      >
        <!-- Image (omits loading="lazy" so VirtualModelGrid overscan pre-decodes thumbnails smoothly) -->
        <span
          v-if="item.kind === 'image'"
          class="absolute inset-0 grid place-items-center bg-surface-subtle"
        >
          <img
            v-if="hasCoverThumb"
            :src="thumbnailUrl"
            alt=""
            decoding="async"
            class="absolute inset-0 size-full"
            :class="fitMode === 'contain' ? 'object-contain p-1 pb-8' : 'object-cover'"
            @error="thumbFailed = true"
          />
          <span v-else class="flex flex-col items-center gap-1.5 pb-6 text-text-muted">
            <span class="i-lucide-image size-8" aria-hidden="true" />
            <span class="text-[11px] font-medium uppercase">{{ extBadge || 'IMG' }}</span>
          </span>
        </span>

        <!-- Video -->
        <span
          v-else-if="item.kind === 'video'"
          class="absolute inset-0 grid place-items-center bg-surface-subtle"
        >
          <img
            v-if="hasCoverThumb"
            :src="thumbnailUrl"
            alt=""
            decoding="async"
            class="absolute inset-0 size-full"
            :class="fitMode === 'contain' ? 'object-contain p-1 pb-8' : 'object-cover'"
            @error="thumbFailed = true"
          />
          <span v-else class="flex flex-col items-center gap-1.5 pb-6 text-text-muted">
            <span class="i-lucide-film size-9" aria-hidden="true" />
            <span class="text-[11px] font-medium uppercase">{{ extBadge || 'VIDEO' }}</span>
          </span>
        </span>

        <!-- Audio -->
        <span
          v-else-if="item.kind === 'audio'"
          class="absolute inset-0 flex flex-col items-center justify-center bg-surface-subtle px-4 pb-8"
        >
          <span class="flex h-11 items-center gap-1 text-text-muted/50" aria-hidden="true">
            <span
              v-for="(h, idx) in [35, 68, 48, 92, 62, 100, 74, 44, 82, 56, 38]"
              :key="idx"
              class="w-1 rounded-full transition-colors"
              :class="isAudioPlaying ? 'bg-accent/80' : 'bg-current'"
              :style="{ height: `${h}%` }"
            />
          </span>
          <span
            v-if="isAudioCurrent"
            class="absolute inset-x-0 bottom-[29px] h-0.5 bg-border-light"
            aria-hidden="true"
          >
            <span
              class="block h-full bg-accent transition-[width] duration-150"
              :style="{ width: `${audioProgressPct}%` }"
            />
          </span>
        </span>

        <!-- 3D Model (shows cached WebGL cover when available, else clean geometric placeholder) -->
        <span
          v-else-if="item.kind === 'model3d'"
          class="absolute inset-0 grid place-items-center bg-surface-subtle"
        >
          <img
            v-if="hasCoverThumb"
            :src="thumbnailUrl"
            alt=""
            decoding="async"
            class="absolute inset-0 size-full"
            :class="fitMode === 'contain' ? 'object-contain p-1 pb-8' : 'object-cover'"
            @error="thumbFailed = true"
          />
          <span v-else class="flex flex-col items-center gap-2 pb-6 text-center text-text-muted">
            <span class="i-lucide-box size-8" aria-hidden="true" />
            <span class="text-[11px] font-medium text-text-secondary">
              {{ item.mediaMeta?.format || extBadge || '3D' }}
            </span>
          </span>
        </span>

        <!-- Document / Text / Workflow JSON -->
        <span
          v-else-if="item.mediaMeta?.excerpt"
          class="absolute inset-0 flex flex-col gap-2 bg-surface-subtle p-3 pb-10 pt-8 text-left"
        >
          <span class="flex items-center gap-1.5 text-text-secondary">
            <span :class="docIcon" class="size-3.5 shrink-0" aria-hidden="true" />
            <span class="truncate text-[11px] font-medium">
              {{ item.mediaMeta.format || extBadge }}
            </span>
          </span>
          <span
            class="line-clamp-5 break-words font-mono text-[11px] leading-relaxed text-text-secondary"
          >
            {{ item.mediaMeta.excerpt }}
          </span>
        </span>
        <span
          v-else
          class="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-surface-subtle pb-6 text-text-muted"
        >
          <span :class="docIcon" class="size-8" aria-hidden="true" />
          <span class="text-[11px] font-medium text-text-secondary">
            {{ item.mediaMeta?.format || extBadge }}
          </span>
        </span>

        <!-- Zone 3 (Bottom-Left): Concise Type/Duration/Workflow/Tags/Compare A -->
        <span
          v-if="kindPill || showWorkflowBadge || itemTags.length || comparePinned"
          class="pointer-events-none absolute bottom-8 left-2 right-2 flex flex-wrap items-center gap-1"
        >
          <span
            v-if="comparePinned"
            class="rounded-full bg-action-bg px-1.5 py-0.5 text-[10px] font-medium text-action-fg"
          >
            对比 A
          </span>
          <span
            v-if="kindPill"
            class="inline-flex items-center gap-1 rounded-md border border-white/15 bg-zinc-950/75 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-white"
          >
            <span
              v-if="item.kind === 'video' && durationLabel"
              class="i-lucide-play size-2.5"
              aria-hidden="true"
            />
            {{ kindPill }}
          </span>
          <span
            v-if="showWorkflowBadge"
            title="包含 ComfyUI 工作流"
            class="grid size-5 place-items-center rounded-md border border-white/15 bg-zinc-950/75 text-white"
          >
            <span class="i-lucide-workflow size-3" aria-hidden="true" />
          </span>
          <span
            v-if="itemTags.length"
            class="flex items-center gap-1 rounded-full border border-white/15 bg-zinc-950/75 px-1.5 py-1"
          >
            <span
              v-for="tag in itemTags"
              :key="tag.id"
              :title="tag.name"
              class="size-2 rounded-full"
              :class="TAG_DOT_CLASS[tag.color] ?? TAG_DOT_CLASS.neutral"
            />
          </span>
        </span>

        <!-- Zone 4 (Bottom Bar): Filename + Core Spec -->
        <span
          class="absolute inset-x-0 bottom-0 flex items-center gap-1.5 border-t border-border-light bg-surface-workspace/95 px-2.5 py-1.5 text-xs text-text-base"
        >
          <span class="min-w-0 flex-1 truncate">{{ item.name }}</span>
          <span v-if="footerMetric" class="shrink-0 text-[11px] tabular-nums text-text-muted">
            {{ footerMetric }}
          </span>
          <span
            v-else-if="showRelDir && item.relDir"
            class="max-w-[40%] shrink-0 truncate text-[11px] text-text-muted"
            :title="item.relDir"
          >
            {{ item.relDir }}
          </span>
        </span>
      </span>
    </button>

    <!-- In-card quick audition button for Audio assets -->
    <button
      v-if="item.kind === 'audio' && mediaUrl"
      type="button"
      class="absolute bottom-9 right-2 grid size-7 place-items-center rounded-full border border-border bg-surface-workspace text-text-base shadow-sm transition-colors hover:bg-bg-hover"
      :class="isAudioPlaying ? 'border-accent text-accent' : ''"
      :aria-label="(isAudioPlaying ? '暂停试听 ' : '试听 ') + item.name"
      :title="isAudioPlaying ? '暂停试听' : '快捷试听'"
      :disabled="disabled"
      @click.stop="toggleAudioPlay"
    >
      <span
        :class="
          isAudioPlaying ? 'i-lucide-pause size-3.5' : 'i-lucide-play size-3.5 translate-x-[0.5px]'
        "
        aria-hidden="true"
      />
    </button>

    <!-- Zone 1 (Top-Left): High-Contrast Favorite Star -->
    <button
      v-if="rpcAvailable"
      type="button"
      class="favorite-card-btn absolute left-2 top-2 grid size-6 place-items-center rounded-md border transition-opacity"
      :class="
        item.favorite
          ? 'favorite-card-btn--active opacity-100'
          : 'border-white/20 bg-zinc-950/65 text-white opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100'
      "
      :aria-label="(item.favorite ? '取消收藏 ' : '收藏 ') + item.name"
      :aria-pressed="Boolean(item.favorite)"
      :title="item.favorite ? '已收藏（点击取消）' : '收藏'"
      :disabled="disabled"
      @click.stop="emit('toggleFavorite')"
    >
      <FavoriteStarIcon :filled="Boolean(item.favorite)" size-class="size-3.5" />
    </button>

    <!-- Zone 2 (Top-Right): Selection Checkbox -->
    <button
      type="button"
      class="absolute right-2 top-2 grid size-5 place-items-center rounded-md border shadow-sm transition-opacity"
      :class="[
        selected
          ? 'border-transparent bg-action-bg text-action-fg opacity-100'
          : 'border-border-control bg-surface-overlay/95 text-transparent',
        batch || selected
          ? 'opacity-100'
          : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100'
      ]"
      :aria-label="(selected ? '取消选中 ' : '选中 ') + item.name"
      :aria-pressed="selected"
      :disabled="disabled"
      @click.stop="emit('toggleSelect', $event)"
    >
      <span v-if="selected" class="i-lucide-check size-3.5" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.gallery-asset-card {
  contain: layout paint style;
}
.output-card-content {
  border-radius: calc(var(--kano-radius-lg) - 1px);
}
.favorite-card-btn--active {
  border-color: rgb(251 191 36 / 55%);
  background-color: rgb(24 24 27 / 82%);
  color: #fbbf24;
  box-shadow: 0 1px 4px rgb(0 0 0 / 35%);
}
</style>
