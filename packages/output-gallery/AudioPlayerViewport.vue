<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Button, KanoBadge } from '@syncshio/kano-plugin-sdk/host'
import { formatFileSize } from '@syncshio/kano-plugin-sdk'
import PreviewStageNav from './PreviewStageNav.vue'
import {
  formatBitrate,
  formatChannels,
  formatSampleRate,
  formatSeconds,
  sourceFormatLabel,
  type OutputFile
} from './output-gallery'

const props = defineProps<{
  item: OutputFile
  source: string
  hasPrevious: boolean
  hasNext: boolean
  busy: boolean
  sourceFormat?: string
}>()

const emit = defineEmits<{ move: [delta: number] }>()

const audioRef = ref<HTMLAudioElement>()
const canvasRef = ref<HTMLCanvasElement>()
const playing = ref(false)
const currentTime = ref(0)
const duration = ref(props.item.durationMs ? props.item.durationMs / 1000 : 0)
const volume = ref(1)
const muted = ref(false)
const loop = ref(false)
const playbackRate = ref(1)
const playbackRates = [0.5, 0.75, 1, 1.25, 1.5, 2]
const failed = ref(false)
const peaks = ref<number[]>([])
const decodingWave = ref(false)

let waveAbort: AbortController | null = null
let resizeObserver: ResizeObserver | undefined
let scrubbingPointerId: number | null = null

const progress = computed(() =>
  duration.value > 0 ? Math.min(1, currentTime.value / duration.value) : 0
)
const specParts = computed(() =>
  [
    formatSampleRate(props.item.mediaMeta?.sample_rate),
    formatChannels(props.item.mediaMeta?.channels),
    formatBitrate(props.item.mediaMeta?.bitrate),
    formatFileSize(props.item.size)
  ].filter(Boolean)
)
const sourceLabel = computed(() => sourceFormatLabel(props.sourceFormat ?? props.item.sourceFormat))

function drawWaveform() {
  const canvas = canvasRef.value
  if (!canvas) return
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  const width = canvas.clientWidth || 480
  const height = canvas.clientHeight || 128
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)

  const bars = peaks.value.length
    ? peaks.value
    : Array.from({ length: 72 }, (_, i) => 0.18 + Math.abs(Math.sin(i * 0.45)) * 0.25)
  const count = bars.length
  const step = width / count
  const barW = Math.max(2, step * 0.62)
  const midY = height / 2
  const maxHalf = height * 0.42
  const styles = typeof getComputedStyle === 'function' ? getComputedStyle(canvas) : null
  const activeColor = styles?.getPropertyValue('--kano-accent')?.trim() || '#5865f2'
  const idleColor = styles?.getPropertyValue('--kano-border-control')?.trim() || '#71717a'

  for (let i = 0; i < count; i++) {
    const ratio = i / count
    const h = Math.max(4, bars[i] * maxHalf * 2)
    const x = i * step + (step - barW) / 2
    const y = midY - h / 2
    ctx.fillStyle = ratio <= progress.value ? activeColor : idleColor
    ctx.globalAlpha = ratio <= progress.value ? 0.95 : 0.45
    ctx.beginPath()
    ctx.roundRect(x, y, barW, h, Math.min(2, barW / 2))
    ctx.fill()
  }
  ctx.globalAlpha = 1
}

async function loadWaveform(url: string, size: number) {
  waveAbort?.abort()
  peaks.value = []
  if (!url || size > 64 * 1024 * 1024 || typeof AudioContext === 'undefined') {
    drawWaveform()
    return
  }
  const controller = new AbortController()
  waveAbort = controller
  decodingWave.value = true
  let audioCtx: AudioContext | null = null
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) return
    const arrayBuf = await res.arrayBuffer()
    if (controller.signal.aborted) return
    audioCtx = new AudioContext()
    const audioBuf = await audioCtx.decodeAudioData(arrayBuf.slice(0))
    if (controller.signal.aborted) return
    if (audioBuf.duration > 0 && duration.value === 0) {
      duration.value = audioBuf.duration
    }
    const channelData = audioBuf.getChannelData(0)
    const barCount = 96
    const blockSize = Math.max(1, Math.floor(channelData.length / barCount))
    const computedPeaks: number[] = []
    let maxPeak = 0.001
    for (let i = 0; i < barCount; i++) {
      const start = i * blockSize
      const end = Math.min(channelData.length, start + blockSize)
      let peak = 0
      const stride = Math.max(1, Math.floor((end - start) / 256))
      for (let j = start; j < end; j += stride) {
        const v = Math.abs(channelData[j])
        if (v > peak) peak = v
      }
      computedPeaks.push(peak)
      if (peak > maxPeak) maxPeak = peak
    }
    peaks.value = computedPeaks.map((p) => Math.max(0.08, p / maxPeak))
  } catch {
    // Codec may not be supported by Web Audio API; native <audio> playback still works.
  } finally {
    decodingWave.value = false
    if (audioCtx) void audioCtx.close().catch(() => {})
    drawWaveform()
  }
}

watch(
  () => props.source,
  (src) => {
    audioRef.value?.pause()
    playing.value = false
    failed.value = false
    currentTime.value = 0
    duration.value = props.item.durationMs ? props.item.durationMs / 1000 : 0
    void loadWaveform(src, props.item.size)
  },
  { immediate: true }
)

watch([progress, peaks], drawWaveform)

onMounted(() => {
  drawWaveform()
  if (typeof ResizeObserver !== 'undefined' && canvasRef.value) {
    resizeObserver = new ResizeObserver(drawWaveform)
    resizeObserver.observe(canvasRef.value)
  }
})

onBeforeUnmount(() => {
  waveAbort?.abort()
  resizeObserver?.disconnect()
  audioRef.value?.pause()
})

function onAudioMetadata() {
  const el = audioRef.value
  if (!el) return
  if (Number.isFinite(el.duration)) duration.value = el.duration
  el.playbackRate = playbackRate.value
}

function togglePlay() {
  const el = audioRef.value
  if (!el) return
  if (el.paused) {
    void el.play().catch(() => {
      failed.value = true
    })
  } else {
    el.pause()
  }
}

function seekTo(seconds: number) {
  const el = audioRef.value
  if (!el || !duration.value) return
  const clamped = Math.max(0, Math.min(duration.value, seconds))
  el.currentTime = clamped
  currentTime.value = clamped
}

function seekBy(deltaSec: number) {
  const el = audioRef.value
  if (!el || !duration.value) return
  seekTo(el.currentTime + deltaSec)
}

function seekFromClientX(clientX: number) {
  const canvas = canvasRef.value
  if (!canvas || !duration.value) return
  const rect = canvas.getBoundingClientRect()
  const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)))
  seekTo(ratio * duration.value)
}

function onWaveformPointerDown(event: PointerEvent) {
  if (event.button !== 0) return
  scrubbingPointerId = event.pointerId
  canvasRef.value?.setPointerCapture?.(event.pointerId)
  seekFromClientX(event.clientX)
}

function onWaveformPointerMove(event: PointerEvent) {
  if (scrubbingPointerId !== event.pointerId) return
  seekFromClientX(event.clientX)
}

function onWaveformPointerUp(event: PointerEvent) {
  if (scrubbingPointerId === event.pointerId) scrubbingPointerId = null
}

function onWaveformKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    event.stopPropagation()
    seekBy(-5)
  } else if (event.key === 'ArrowRight') {
    event.preventDefault()
    event.stopPropagation()
    seekBy(5)
  } else if (event.key === 'Home') {
    event.preventDefault()
    seekTo(0)
  } else if (event.key === 'End') {
    event.preventDefault()
    seekTo(duration.value)
  } else if (event.key === ' ') {
    event.preventDefault()
    togglePlay()
  }
}

function cycleRate() {
  const idx = playbackRates.indexOf(playbackRate.value)
  const next = playbackRates[(idx + 1) % playbackRates.length]
  playbackRate.value = next
  if (audioRef.value) audioRef.value.playbackRate = next
}

function onVolumeInput(event: Event) {
  const val = Number((event.target as HTMLInputElement).value)
  volume.value = val
  muted.value = val === 0
  if (audioRef.value) {
    audioRef.value.volume = val
    audioRef.value.muted = muted.value
  }
}

function toggleMute() {
  muted.value = !muted.value
  if (audioRef.value) audioRef.value.muted = muted.value
}
</script>

<template>
  <div class="flex h-full min-h-0 min-w-0 flex-col gap-2">
    <div
      class="flex min-h-8 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs tabular-nums text-text-secondary"
    >
      <span v-for="part in specParts" :key="part">{{ part }}</span>
      <KanoBadge v-if="sourceLabel" :label="sourceLabel" size="xs" />
      <span class="ml-auto flex items-center gap-0.5">
        <slot name="toolbar" />
      </span>
    </div>

    <div
      class="relative flex min-h-0 flex-1 flex-col items-center justify-center gap-6 overflow-hidden rounded-lg border border-border-light bg-surface-subtle px-10 py-6"
    >
      <!-- Interactive waveform -->
      <div class="w-full max-w-2xl space-y-2">
        <canvas
          ref="canvasRef"
          tabindex="0"
          class="h-32 w-full cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          role="slider"
          aria-label="播放进度"
          :aria-busy="decodingWave || undefined"
          :aria-valuemin="0"
          :aria-valuemax="Math.round(duration)"
          :aria-valuenow="Math.round(currentTime)"
          :aria-valuetext="`${formatSeconds(currentTime)} / ${formatSeconds(duration)}`"
          @pointerdown="onWaveformPointerDown"
          @pointermove="onWaveformPointerMove"
          @pointerup="onWaveformPointerUp"
          @pointercancel="onWaveformPointerUp"
          @keydown="onWaveformKeydown"
        />
        <div class="flex items-center justify-between text-xs tabular-nums text-text-secondary">
          <span>{{ formatSeconds(currentTime) }}</span>
          <span>{{ formatSeconds(duration) }}</span>
        </div>
      </div>

      <!-- Transport controls -->
      <div class="flex w-full max-w-2xl flex-wrap items-center justify-center gap-2">
        <Button
          size="small"
          text
          severity="secondary"
          icon="i-lucide-rotate-ccw"
          aria-label="后退 5 秒"
          title="后退 5 秒"
          @click="seekBy(-5)"
        />
        <Button
          rounded
          :icon="playing ? 'i-lucide-pause' : 'i-lucide-play'"
          :aria-label="playing ? '暂停' : '播放'"
          :title="playing ? '暂停' : '播放'"
          @click="togglePlay"
        />
        <Button
          size="small"
          text
          severity="secondary"
          icon="i-lucide-rotate-cw"
          aria-label="前进 5 秒"
          title="前进 5 秒"
          @click="seekBy(5)"
        />
        <span class="mx-1 h-4 w-px bg-border-light" aria-hidden="true" />
        <Button
          size="small"
          text
          severity="secondary"
          :class="loop ? 'bg-bg-selected text-text-base' : ''"
          icon="i-lucide-repeat"
          :aria-pressed="loop"
          aria-label="单曲循环"
          title="单曲循环"
          @click="loop = !loop"
        />
        <Button
          size="small"
          text
          severity="secondary"
          class="tabular-nums"
          :label="`${playbackRate}x`"
          aria-label="播放倍速"
          title="切换播放倍速"
          @click="cycleRate"
        />
        <div class="flex items-center gap-1.5">
          <Button
            size="small"
            text
            severity="secondary"
            :icon="muted || volume === 0 ? 'i-lucide-volume-x' : 'i-lucide-volume-2'"
            :aria-label="muted ? '取消静音' : '静音'"
            @click="toggleMute"
          />
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            :value="muted ? 0 : volume"
            aria-label="音量"
            class="w-20 accent-[var(--kano-action-bg)]"
            @input="onVolumeInput"
          />
        </div>
      </div>

      <audio
        ref="audioRef"
        :key="source"
        :muted="muted"
        :volume="volume"
        :defaultPlaybackRate="playbackRate"
        :src="source"
        :loop="loop"
        preload="metadata"
        class="hidden"
        @loadedmetadata="onAudioMetadata"
        @timeupdate="currentTime = audioRef?.currentTime ?? 0"
        @play="playing = true"
        @pause="playing = false"
        @ended="playing = false"
        @error="failed = true"
      />

      <PreviewStageNav
        :has-previous="hasPrevious"
        :has-next="hasNext"
        :busy="busy"
        @move="emit('move', $event)"
      />
      <p
        v-if="failed"
        role="alert"
        class="absolute inset-x-3 bottom-3 rounded-md bg-surface-overlay/95 px-3 py-1.5 text-center text-xs text-danger shadow-sm"
      >
        无法播放此音频文件，请检查编码格式。
      </p>
    </div>
  </div>
</template>
