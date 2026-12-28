<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { copyBlobImageToClipboard, formatDuration } from './output-gallery'

const props = withDefaults(
  defineProps<{
    source: string
    thumbnailSource?: string
    label: string
    kind?: 'image' | 'video'
    knownWidth?: number
    knownHeight?: number
    durationMs?: number
    fps?: number
  }>(),
  { kind: 'image' }
)

const emit = defineEmits<{
  toast: [payload: { level: 'success' | 'error'; title: string; message?: string }]
}>()

const viewport = ref<HTMLDivElement>()
const media = ref<HTMLImageElement | HTMLVideoElement>()
const viewportSize = ref({ width: 0, height: 0 })
const dimensions = ref({ width: props.knownWidth ?? 0, height: props.knownHeight ?? 0 })
const fullLoaded = ref(false)
const thumbVisible = ref(Boolean(props.thumbnailSource))
const failed = ref(false)

// Three explicit viewport states eliminate floating-point drift and resize glitches.
type ViewMode = 'fit' | 'actual' | 'custom'
const viewMode = ref<ViewMode>('fit')
const customZoom = ref(1)
const pan = ref({ x: 0, y: 0 })

// Video playback controls
const playbackRate = ref(1)
const playbackRates = [0.5, 1, 1.5, 2]
const loopVideo = ref(false)
const capturingFrame = ref(false)

const ready = computed(
  () =>
    dimensions.value.width > 0 &&
    dimensions.value.height > 0 &&
    viewportSize.value.width > 0 &&
    viewportSize.value.height > 0 &&
    !failed.value
)

// Fit scale fits cleanly inside viewport without upscaling small images into blurry pixels.
const fitZoom = computed(() => {
  if (!ready.value) return 1
  const availW = Math.max(32, viewportSize.value.width)
  const availH = Math.max(32, viewportSize.value.height)
  const raw = Math.min(availW / dimensions.value.width, availH / dimensions.value.height)
  return Math.min(1, raw)
})

const zoom = computed(() => {
  if (!ready.value) return 1
  if (viewMode.value === 'fit') return fitZoom.value
  if (viewMode.value === 'actual') return 1
  return customZoom.value
})

const minZoom = computed(() => Math.min(fitZoom.value, 0.15))
const maxZoom = computed(() => Math.max(fitZoom.value, 8))

const canPan = computed(() => {
  if (!ready.value || props.kind !== 'image') return false
  return (
    dimensions.value.width * zoom.value > viewportSize.value.width + 1 ||
    dimensions.value.height * zoom.value > viewportSize.value.height + 1
  )
})

function clampPan(tx: number, ty: number, scale: number) {
  if (!ready.value) return { x: 0, y: 0 }
  const scaledW = dimensions.value.width * scale
  const scaledH = dimensions.value.height * scale
  const maxX = Math.max(0, (scaledW - viewportSize.value.width) / 2 + 24)
  const maxY = Math.max(0, (scaledH - viewportSize.value.height) / 2 + 24)
  return {
    x: scaledW <= viewportSize.value.width ? 0 : Math.max(-maxX, Math.min(maxX, tx)),
    y: scaledH <= viewportSize.value.height ? 0 : Math.max(-maxY, Math.min(maxY, ty))
  }
}

const imageBoxStyle = computed(() => {
  if (!ready.value) {
    return {
      maxWidth: '100%',
      maxHeight: '100%'
    }
  }
  const s = zoom.value
  return {
    width: `${dimensions.value.width}px`,
    height: `${dimensions.value.height}px`,
    transform: `translate3d(${pan.value.x}px, ${pan.value.y}px, 0) scale(${s})`,
    transformOrigin: 'center center'
  }
})

let observer: ResizeObserver | undefined
onMounted(() => {
  const canvas = viewport.value
  if (!canvas) return
  const resize = () => {
    viewportSize.value = { width: canvas.clientWidth, height: canvas.clientHeight }
    if (viewMode.value === 'fit') {
      pan.value = { x: 0, y: 0 }
    } else {
      pan.value = clampPan(pan.value.x, pan.value.y, zoom.value)
    }
  }
  resize()
  if (typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(resize)
  observer.observe(canvas)
})
onBeforeUnmount(() => observer?.disconnect())

// Progressive decode: keep cached thumbnail visible immediately, swap full image once decoded.
let decodeToken = 0
let drag: { id: number; x: number; y: number; originX: number; originY: number } | undefined

watch(
  [() => props.source, () => props.kind],
  ([src, kind]) => {
    decodeToken++
    const token = decodeToken
    failed.value = false
    viewMode.value = 'fit'
    customZoom.value = 1
    pan.value = { x: 0, y: 0 }
    drag = undefined
    fullLoaded.value = false
    thumbVisible.value = Boolean(props.thumbnailSource && kind === 'image')
    dimensions.value = {
      width: props.knownWidth && props.knownWidth > 0 ? props.knownWidth : 0,
      height: props.knownHeight && props.knownHeight > 0 ? props.knownHeight : 0
    }

    if (kind !== 'image' || typeof Image === 'undefined' || !src) return
    const loader = new Image()
    loader.decoding = 'async'
    loader.onload = () => {
      const finalize = () => {
        if (token !== decodeToken) return
        if (loader.naturalWidth > 0 && loader.naturalHeight > 0) {
          dimensions.value = { width: loader.naturalWidth, height: loader.naturalHeight }
        }
        fullLoaded.value = true
      }
      if (typeof loader.decode === 'function') {
        loader.decode().then(finalize, finalize)
      } else {
        finalize()
      }
    }
    loader.onerror = () => {
      if (token !== decodeToken) return
      failed.value = true
    }
    loader.src = src
  },
  { immediate: true }
)

function onMediaLoad() {
  const element = media.value
  if (!element) return
  if ('naturalWidth' in element) {
    if (element.naturalWidth > 0 && element.naturalHeight > 0) {
      dimensions.value = { width: element.naturalWidth, height: element.naturalHeight }
    }
    fullLoaded.value = true
  } else if (element.videoWidth > 0 && element.videoHeight > 0) {
    dimensions.value = { width: element.videoWidth, height: element.videoHeight }
    fullLoaded.value = true
    element.playbackRate = playbackRate.value
  }
}

function setFit() {
  viewMode.value = 'fit'
  pan.value = { x: 0, y: 0 }
}

function setZoomAt(targetScale: number, pointer?: { clientX: number; clientY: number }) {
  const canvas = viewport.value
  if (!canvas || !ready.value || props.kind !== 'image') return
  const nextScale = Math.max(minZoom.value, Math.min(maxZoom.value, targetScale))
  const prevScale = zoom.value
  if (Math.abs(nextScale - prevScale) < 1e-4) return

  let nextX = pan.value.x
  let nextY = pan.value.y
  if (pointer) {
    const rect = canvas.getBoundingClientRect()
    const cx = pointer.clientX - (rect.left + rect.width / 2)
    const cy = pointer.clientY - (rect.top + rect.height / 2)
    const ratio = nextScale / prevScale
    nextX = cx - (cx - pan.value.x) * ratio
    nextY = cy - (cy - pan.value.y) * ratio
  }

  if (Math.abs(nextScale - fitZoom.value) < 0.015) {
    viewMode.value = 'fit'
    pan.value = { x: 0, y: 0 }
  } else if (Math.abs(nextScale - 1) < 0.015) {
    viewMode.value = 'actual'
    pan.value = clampPan(nextX, nextY, 1)
  } else {
    viewMode.value = 'custom'
    customZoom.value = nextScale
    pan.value = clampPan(nextX, nextY, nextScale)
  }
}

function toggleDoubleClick(event: MouseEvent) {
  if (props.kind !== 'image' || !ready.value) return
  if (viewMode.value === 'fit' && fitZoom.value < 0.99) {
    setZoomAt(1, event)
  } else if (viewMode.value === 'fit') {
    setZoomAt(2, event)
  } else {
    setFit()
  }
}

function wheel(event: WheelEvent) {
  if (props.kind !== 'image' || !ready.value) return
  const pixels =
    event.deltaY *
    (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewportSize.value.height : 1)
  const factor = Math.exp(-Math.min(300, Math.max(-300, pixels)) * 0.0022)
  setZoomAt(zoom.value * factor, event)
}

function startPan(event: PointerEvent) {
  const canvas = viewport.value
  if (!canvas || !canPan.value || !event.isPrimary || event.button !== 0) return
  drag = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    originX: pan.value.x,
    originY: pan.value.y
  }
  canvas.setPointerCapture(event.pointerId)
}

function onPan(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return
  const nextX = drag.originX + (event.clientX - drag.x)
  const nextY = drag.originY + (event.clientY - drag.y)
  pan.value = clampPan(nextX, nextY, zoom.value)
}

function panWithKeyboard(event: KeyboardEvent) {
  if (!canPan.value) return
  const step = 48
  let dx = 0
  let dy = 0
  if (event.key === 'ArrowLeft') dx = step
  else if (event.key === 'ArrowRight') dx = -step
  else if (event.key === 'ArrowUp') dy = step
  else if (event.key === 'ArrowDown') dy = -step
  else return
  event.preventDefault()
  pan.value = clampPan(pan.value.x + dx, pan.value.y + dy, zoom.value)
}

// ==================== Video Helpers ====================
function cyclePlaybackRate() {
  const idx = playbackRates.indexOf(playbackRate.value)
  const next = playbackRates[(idx + 1) % playbackRates.length]
  playbackRate.value = next
  if (media.value && 'playbackRate' in media.value) {
    media.value.playbackRate = next
  }
}

const frameDuration = computed(() =>
  props.fps && props.fps > 0 && Number.isFinite(props.fps) ? 1 / props.fps : undefined
)
const previousStep = computed(() => (frameDuration.value ? '后退一帧' : '后退 0.1 秒'))
const nextStep = computed(() => (frameDuration.value ? '前进一帧' : '前进 0.1 秒'))

function stepVideoFrame(frames: number) {
  const el = media.value
  if (!el || !('currentTime' in el)) return
  el.pause()
  const step = frameDuration.value ?? 0.1
  el.currentTime = Math.max(0, Math.min(el.duration || Infinity, el.currentTime + frames * step))
}

async function copyVideoFrame() {
  const el = media.value
  if (!el || !('videoWidth' in el) || !el.videoWidth || !el.videoHeight || capturingFrame.value) {
    return
  }
  capturingFrame.value = true
  try {
    const canvas = document.createElement('canvas')
    canvas.width = el.videoWidth
    canvas.height = el.videoHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法初始化画布')
    ctx.drawImage(el, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (res) => (res ? resolve(res) : reject(new Error('视频帧编码失败'))),
        'image/png'
      )
    )
    await copyBlobImageToClipboard(blob)
    emit('toast', { level: 'success', title: '已复制当前视频帧到剪贴板', message: props.label })
  } catch (reason) {
    emit('toast', { level: 'error', title: '截帧复制失败', message: String(reason) })
  } finally {
    capturingFrame.value = false
  }
}

const durationLabel = computed(() => formatDuration(props.durationMs))
</script>

<template>
  <div class="flex h-full min-h-0 min-w-0 flex-col gap-2">
    <div
      class="flex min-h-8 shrink-0 flex-wrap items-center gap-1"
      role="group"
      aria-label="媒体预览工具"
    >
      <template v-if="kind === 'image'">
        <button
          type="button"
          class="kano-btn kano-btn-ghost kano-btn-xs kano-icon-button"
          aria-label="缩小"
          title="缩小"
          :disabled="!ready || zoom <= minZoom"
          @click="setZoomAt(zoom / 1.25)"
        >
          <span class="i-lucide-zoom-out size-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="适应画布"
          title="点击适应画布（双击画布切换 1:1）"
          class="kano-btn kano-btn-ghost kano-btn-xs min-w-[3.5rem] justify-center tabular-nums"
          :disabled="!ready"
          @click="setFit"
        >
          {{ ready ? Math.round(zoom * 100) + '%' : '适应' }}
        </button>
        <button
          type="button"
          class="kano-btn kano-btn-ghost kano-btn-xs kano-icon-button"
          aria-label="放大"
          title="放大"
          :disabled="!ready || zoom >= maxZoom"
          @click="setZoomAt(zoom * 1.25)"
        >
          <span class="i-lucide-zoom-in size-4" aria-hidden="true" />
        </button>
        <button
          v-if="ready && fitZoom < 0.99"
          type="button"
          class="kano-btn kano-btn-ghost kano-btn-xs tabular-nums"
          :class="viewMode === 'actual' ? 'bg-bg-selected text-text-base' : ''"
          aria-label="原始 1:1 尺寸"
          title="切换 1:1 原始像素"
          @click="viewMode === 'actual' ? setFit() : setZoomAt(1)"
        >
          1:1
        </button>
      </template>

      <template v-else-if="kind === 'video'">
        <button
          type="button"
          class="kano-btn kano-btn-ghost kano-btn-xs tabular-nums"
          title="切换播放倍速"
          aria-label="切换播放倍速"
          @click="cyclePlaybackRate"
        >
          {{ playbackRate }}x
        </button>
        <button
          type="button"
          class="kano-btn kano-btn-ghost kano-btn-xs kano-icon-button"
          :class="loopVideo ? 'bg-bg-selected text-text-base' : ''"
          :aria-pressed="loopVideo"
          aria-label="循环播放"
          title="循环播放"
          @click="loopVideo = !loopVideo"
        >
          <span class="i-lucide-repeat size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="kano-btn kano-btn-ghost kano-btn-xs kano-icon-button"
          :aria-label="previousStep"
          :title="previousStep"
          @click="stepVideoFrame(-1)"
        >
          <span class="i-lucide-skip-back size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="kano-btn kano-btn-ghost kano-btn-xs kano-icon-button"
          :aria-label="nextStep"
          :title="nextStep"
          @click="stepVideoFrame(1)"
        >
          <span class="i-lucide-skip-forward size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="kano-btn kano-btn-ghost kano-btn-xs"
          :disabled="capturingFrame || !fullLoaded"
          title="复制当前帧到剪贴板"
          @click="copyVideoFrame"
        >
          <span class="i-lucide-camera size-3.5" aria-hidden="true" />
          <span>截帧</span>
        </button>
      </template>

      <span
        class="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-text-secondary"
      >
        <span v-if="dimensions.width && dimensions.height"
          >{{ dimensions.width }} × {{ dimensions.height }}</span
        >
        <span v-if="kind === 'video' && durationLabel">{{ durationLabel }}</span>
        <slot name="metadata" />
      </span>
    </div>

    <div
      class="media-viewport-frame relative min-h-0 flex-1 overflow-hidden rounded-lg border border-border-light bg-surface-subtle"
    >
      <div
        v-if="kind === 'image'"
        ref="viewport"
        class="absolute inset-0 flex items-center justify-center overflow-hidden select-none"
        :tabindex="canPan ? 0 : undefined"
        role="group"
        :aria-label="label + ' 预览画布'"
        :class="{ 'touch-none cursor-grab active:cursor-grabbing': canPan }"
        @keydown.self="panWithKeyboard"
        @wheel.prevent="wheel"
        @dblclick.prevent="toggleDoubleClick"
        @pointerdown="startPan"
        @pointermove="onPan"
        @pointerup="drag = undefined"
        @pointercancel="drag = undefined"
        @lostpointercapture="drag = undefined"
      >
        <!-- Progressive thumbnail shown instantly while full image decodes off-DOM -->
        <img
          v-if="!fullLoaded && thumbVisible && thumbnailSource && !failed"
          :src="thumbnailSource"
          alt=""
          draggable="false"
          class="kano-media-checkerboard pointer-events-none block max-w-none select-none will-change-transform"
          :style="imageBoxStyle"
          @error="thumbVisible = false"
        />
        <img
          v-show="fullLoaded || !thumbVisible"
          :key="source"
          ref="media"
          :src="source"
          :alt="label"
          draggable="false"
          decoding="async"
          class="kano-media-checkerboard block max-w-none select-none will-change-transform"
          :style="imageBoxStyle"
          @load="onMediaLoad"
          @error="$event.currentTarget === media && (failed = true)"
        />
      </div>

      <div
        v-else
        ref="viewport"
        class="absolute inset-0 flex items-center justify-center bg-black/90 p-2"
        role="group"
        :aria-label="label + ' 视频播放器'"
      >
        <video
          :key="source"
          ref="media"
          crossorigin="anonymous"
          :src="source"
          :poster="thumbnailSource || undefined"
          controls
          :loop="loopVideo"
          preload="metadata"
          :aria-label="label"
          class="max-h-full max-w-full rounded outline-none"
          @loadedmetadata="onMediaLoad"
          @error="$event.currentTarget === media && (failed = true)"
        />
      </div>

      <slot name="overlay" />
      <p
        v-if="failed"
        role="alert"
        class="absolute inset-x-3 bottom-3 rounded-md bg-surface-overlay/95 px-3 py-1.5 text-center text-xs text-danger shadow-sm"
      >
        无法载入媒体，请检查文件或编码。
      </p>
    </div>
  </div>
</template>

<style scoped>
.media-viewport-frame {
  height: var(--media-viewport-height, auto);
  flex: var(--media-viewport-flex, 1 1 0);
  min-height: 12rem;
}
</style>
