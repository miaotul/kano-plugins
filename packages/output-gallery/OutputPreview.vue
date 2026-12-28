<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  h,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch
} from 'vue'
import type { PluginApi } from '@syncshio/kano-plugin-sdk'
import {
  ActionMenu,
  Button,
  ConfirmDialog,
  CopyButton,
  Dialog,
  Disclosure,
  InputText,
  KanoBadge,
  SegmentedControl,
  type HostMenuItem
} from '@syncshio/kano-plugin-sdk/host'
import OutputMedia from './OutputMedia.vue'
import AudioPlayerViewport from './AudioPlayerViewport.vue'
import DocumentPreviewViewport from './DocumentPreviewViewport.vue'
import PreviewToolbarActions from './PreviewToolbarActions.vue'
import { audioAudition } from './audio-player-bus'
import type { GalleryDetails, GallerySource } from './connect'
import {
  galleryGetDetail,
  gallerySaveThumbnail,
  gallerySetFavorite,
  gallerySetNote,
  hasGalleryRpc,
  type GalleryRpcTag
} from './gallery-rpc'
import {
  assetKindIcon,
  assetKindLabel,
  copyImageToClipboard,
  formatBitrate,
  formatChannels,
  formatCopyableParameters,
  formatDuration,
  formatSampleRate,
  fromRpcMetadata,
  getCachedDetail,
  invalidateCachedDetail,
  preloadImageUrl,
  putCachedDetail,
  sourceFormatLabel,
  splitPromptTokens,
  stripPromptTokenWeight,
  type OutputFile
} from './output-gallery'

// Lazily load Three.js 3D viewport chunk only when a 3D asset is inspected.
const Model3DViewer = defineAsyncComponent({
  loader: () => import('./Model3DViewer.vue'),
  loadingComponent: () =>
    h(
      'div',
      {
        class:
          'grid h-full min-h-[12rem] place-items-center rounded-lg border border-border-light bg-surface-subtle text-xs text-text-secondary'
      },
      '正在加载 3D 检视器…'
    )
})

const props = defineProps<{
  api: PluginApi
  instanceId: string
  gallerySource: GallerySource
  item: OutputFile
  items?: readonly OutputFile[]
  currentIndex?: number
  hasPrevious: boolean
  hasNext: boolean
  tags?: readonly GalleryRpcTag[]
  rpcAvailable?: boolean
  coverRev?: number
  comparePin?: OutputFile | null
}>()

const emit = defineEmits<{
  close: []
  move: [delta: number]
  jump: [path: string]
  removed: [path: string]
  updated: [patch: Partial<OutputFile> & { path: string }]
  coverSaved: [path: string]
  searchToken: [query: string]
  filterModel: [model: string]
  compareNext: []
  setCompareA: [item: OutputFile]
  clearCompareA: []
  compareWithA: [item: OutputFile]
  manageTags: [item: OutputFile]
  rename: [item: OutputFile]
  moveToFolder: [item: OutputFile]
}>()

const source = computed(() => props.api.fs.mediaFileUrl(props.item.path, props.item.modified))
const previewThumbSource = computed(() =>
  props.item.kind === 'image' || props.item.kind === 'video' || props.item.kind === 'model3d'
    ? props.api.fs.mediaFileUrl(props.item.path, props.item.modified, 'thumbnail', { edge: 720 })
    : ''
)

const data = shallowRef<GalleryDetails>()
const documentText = ref('')
const documentTruncated = ref(false)
const actionActive = ref(false)
const confirming = ref(false)
const error = ref('')
const reading = ref(false)
const busy = ref('')
const showInspector = ref(true)
const showFilmstrip = ref(true)
const promptView = ref<'tokens' | 'text'>('tokens')
const promptViewOptions = [
  { value: 'tokens', label: '词条' },
  { value: 'text', label: '原文' }
]
const noteDraft = ref('')
const savingNote = ref(false)
const copyingImage = ref(false)
const filmstripRef = ref<HTMLElement>()
const remote = props.api.meta?.isRemoteServer?.() ?? false
const toast = props.api.ui?.toast
const useRpc = computed(() => Boolean(props.rpcAvailable && hasGalleryRpc(props.api)))
let active = true

onMounted(() => {
  audioAudition.stop()
  if (typeof window !== 'undefined') window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  active = false
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onKey)
})

const tagLookup = computed(() => new Map((props.tags ?? []).map((t) => [t.id, t])))
const itemTags = computed(() =>
  (props.item.tagIds ?? [])
    .map((id) => tagLookup.value.get(id))
    .filter((t): t is GalleryRpcTag => Boolean(t))
)

const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' })
const formattedModified = computed(() => {
  if (!props.item.modified) return ''
  const ts = Date.parse(props.item.modified)
  return Number.isFinite(ts) ? dateTime.format(ts) : props.item.modified
})

const resolvedIndex = computed(() => {
  if (typeof props.currentIndex === 'number' && props.currentIndex >= 0) return props.currentIndex
  return (props.items ?? []).findIndex((entry) => entry.path === props.item.path)
})

// Stable wider window around active index avoids jarring strip jumps during rapid flipping.
const filmstripItems = computed(() => {
  const list = props.items ?? []
  if (list.length <= 1) return []
  const idx = resolvedIndex.value
  if (idx < 0) return []
  const start = Math.max(0, idx - 12)
  const end = Math.min(list.length, start + 25)
  return list.slice(start, end)
})

watch(
  () => props.item.path,
  () => {
    void nextTick(() => {
      const activeBtn = filmstripRef.value?.querySelector<HTMLElement>('[aria-current="true"]')
      activeBtn?.scrollIntoView?.({ inline: 'center', block: 'nearest', behavior: 'smooth' })
    })
  }
)

const positiveTokens = computed(() =>
  data.value?.positive ? splitPromptTokens(data.value.positive) : []
)
const negativeTokens = computed(() =>
  data.value?.negative ? splitPromptTokens(data.value.negative) : []
)

const copyableParams = computed(() =>
  formatCopyableParameters(data.value, props.item.width, props.item.height)
)

const standaloneWorkflowJson = computed(() => {
  if (data.value?.actions) return ''
  return data.value?.rawMetadata?.workflow || data.value?.rawMetadata?.prompt || ''
})

const technicalSpecs = computed(() => {
  const rows: Array<{ label: string; value: string }> = []
  const mm = props.item.mediaMeta
  rows.push({ label: '资产类型', value: assetKindLabel(props.item.kind) })
  if (mm?.format) rows.push({ label: '容器 / 格式', value: mm.format })
  if (mm?.codec) rows.push({ label: '编码', value: mm.codec })
  if (props.item.durationMs)
    rows.push({ label: '时长', value: formatDuration(props.item.durationMs) })
  if (mm?.fps) rows.push({ label: '帧率', value: `${Number(mm.fps.toFixed(3))} fps` })
  if (mm?.sample_rate) rows.push({ label: '采样率', value: formatSampleRate(mm.sample_rate) })
  if (mm?.channels) rows.push({ label: '声道', value: formatChannels(mm.channels) })
  if (mm?.bitrate) rows.push({ label: '比特率', value: formatBitrate(mm.bitrate) })
  if (mm?.has_audio !== undefined && props.item.kind === 'video') {
    rows.push({ label: '音轨', value: mm.has_audio ? '含音频' : '无音轨' })
  }
  if (mm?.vertices) rows.push({ label: '顶点数', value: mm.vertices.toLocaleString() })
  if (mm?.faces) rows.push({ label: '三角面数', value: mm.faces.toLocaleString() })
  if (mm?.materials) rows.push({ label: '材质数', value: String(mm.materials) })
  if (mm?.textures) rows.push({ label: '贴图数', value: String(mm.textures) })
  if (mm?.animations) rows.push({ label: '动画片段', value: String(mm.animations) })
  if (mm?.has_bounds && mm.bounds_size) {
    rows.push({
      label: '包围盒尺寸',
      value: `${mm.bounds_size[0]} × ${mm.bounds_size[1]} × ${mm.bounds_size[2]}`
    })
  }
  if (mm?.line_count) rows.push({ label: '行数', value: String(mm.line_count) })
  if (mm?.char_count) rows.push({ label: '字符数', value: String(mm.char_count) })
  return rows
})

watch(
  () => props.item.note,
  (val) => {
    noteDraft.value = val ?? ''
  },
  { immediate: true }
)

function mergeDetails(
  rawMeta: Record<string, string>,
  rpcDetails: GalleryDetails,
  fileName: string
): GalleryDetails {
  let merged = rpcDetails
  if (Object.keys(rawMeta).length && typeof props.gallerySource?.describe === 'function') {
    try {
      const sourceDetails = props.gallerySource.describe(rawMeta, fileName)
      merged = {
        ...rpcDetails,
        ...sourceDetails,
        positive: sourceDetails.positive || rpcDetails.positive,
        negative: sourceDetails.negative || rpcDetails.negative,
        samples: sourceDetails.samples?.length ? sourceDetails.samples : rpcDetails.samples,
        models: sourceDetails.models?.length ? sourceDetails.models : rpcDetails.models,
        loras: sourceDetails.loras?.length ? sourceDetails.loras : rpcDetails.loras,
        sourceFormat:
          rpcDetails.sourceFormat && rpcDetails.sourceFormat !== 'none'
            ? rpcDetails.sourceFormat
            : sourceDetails.sourceFormat,
        raw: sourceDetails.raw || rpcDetails.raw,
        rawMetadata: rawMeta,
        nodeCount: sourceDetails.nodeCount ?? rpcDetails.nodeCount,
        nodeTypes: sourceDetails.nodeTypes?.length ? sourceDetails.nodeTypes : rpcDetails.nodeTypes,
        hasWorkflow: sourceDetails.hasWorkflow || rpcDetails.hasWorkflow
      }
    } catch {
      /* Keep Go-parsed details if app-specific parser fails on foreign format. */
    }
  }
  return merged
}

// Prefetch neighboring image full-resolution bitmaps & detail metadata for instant flipping.
function preloadNeighbors() {
  const list = props.items ?? []
  const idx = resolvedIndex.value
  if (idx < 0 || list.length <= 1) return
  const neighbors = [list[idx + 1], list[idx - 1], list[idx + 2]].filter(Boolean)
  for (const neighbor of neighbors) {
    if (neighbor.kind === 'image') {
      void preloadImageUrl(props.api.fs.mediaFileUrl(neighbor.path, neighbor.modified))
    }
    if (useRpc.value && !getCachedDetail(neighbor.path, neighbor.modified)) {
      void galleryGetDetail(props.api, neighbor.path)
        .then((res) => putCachedDetail(neighbor.path, neighbor.modified, res))
        .catch(() => {})
    }
  }
}

watch(
  [() => props.instanceId, source],
  async (_, __, onCleanup) => {
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    data.value = undefined
    documentText.value = ''
    documentTruncated.value = false
    error.value = ''
    actionActive.value = false
    confirming.value = false
    reading.value = false
    const { item, api } = props

    preloadNeighbors()

    if (useRpc.value) {
      const cached = getCachedDetail(item.path, item.modified)
      if (cached) {
        const rpcDetails = fromRpcMetadata(cached.metadata)
        data.value = mergeDetails(cached.metadata.raw_metadata ?? {}, rpcDetails, item.name)
        documentText.value = cached.text_content ?? ''
        documentTruncated.value = Boolean(cached.text_truncated)
        return
      }

      reading.value = true
      try {
        const detail = await galleryGetDetail(api, item.path)
        if (controller.signal.aborted) return
        putCachedDetail(item.path, item.modified, detail)
        const rpcDetails = fromRpcMetadata(detail.metadata)
        const rawMeta = detail.metadata.raw_metadata ?? {}
        data.value = mergeDetails(rawMeta, rpcDetails, item.name)
        documentText.value = detail.text_content ?? ''
        documentTruncated.value = Boolean(detail.text_truncated)

        const patch: Partial<OutputFile> & { path: string } = { path: item.path }
        let changed = false
        if (
          detail.file.width &&
          detail.file.height &&
          (detail.file.width !== item.width || detail.file.height !== item.height)
        ) {
          patch.width = detail.file.width
          patch.height = detail.file.height
          changed = true
        }
        if (detail.file.duration_ms && detail.file.duration_ms !== item.durationMs) {
          patch.durationMs = detail.file.duration_ms
          changed = true
        }
        if (detail.file.media_meta) {
          patch.mediaMeta = detail.file.media_meta
          changed = true
        }
        if (changed) emit('updated', patch)
      } catch (reason) {
        if (!controller.signal.aborted) error.value = String(reason)
      } finally {
        if (!controller.signal.aborted) reading.value = false
      }
      return
    }

    // Fallback FS mode (without gallery RPC)
    if (item.kind === 'document') {
      reading.value = true
      try {
        const text = await api.fs.readFile(item.path)
        if (!controller.signal.aborted) documentText.value = text
      } catch (reason) {
        if (!controller.signal.aborted) error.value = String(reason)
      } finally {
        if (!controller.signal.aborted) reading.value = false
      }
      return
    }

    if (item.kind !== 'image' || !/\.png$/i.test(item.name)) return
    if (item.size > 32 * 1024 * 1024) {
      error.value = 'PNG 元数据预览支持 32 MiB 以内的文件'
      return
    }
    reading.value = true
    try {
      const metadata = await api.fs.readPngMetadata(item.path, item.modified, controller.signal)
      if (!controller.signal.aborted) data.value = props.gallerySource.describe(metadata, item.name)
    } catch (reason) {
      if (!controller.signal.aborted) error.value = String(reason)
    } finally {
      if (!controller.signal.aborted) reading.value = false
    }
  },
  { immediate: true }
)

async function toggleFavorite(viaKeyboard = false) {
  if (!useRpc.value || busy.value) return
  const next = !props.item.favorite
  try {
    await gallerySetFavorite(props.api, [props.item.path], next)
    invalidateCachedDetail(props.item.path)
    emit('updated', { path: props.item.path, favorite: next })
    if (viaKeyboard) {
      toast?.info(next ? '已收藏' : '已取消收藏', props.item.name)
    }
  } catch (reason) {
    toast?.exception('更新收藏失败', reason)
  }
}

async function saveNote() {
  if (!useRpc.value || savingNote.value) return
  const cleaned = noteDraft.value.trim()
  if (cleaned === (props.item.note ?? '')) return
  savingNote.value = true
  try {
    await gallerySetNote(props.api, props.item.path, cleaned)
    invalidateCachedDetail(props.item.path)
    emit('updated', { path: props.item.path, note: cleaned })
  } catch (reason) {
    toast?.exception('保存备注失败', reason)
  } finally {
    savingNote.value = false
  }
}

async function handleCaptureCover(payload: { path: string; dataBase64: string; manual: boolean }) {
  if (!useRpc.value) return
  try {
    const res = await gallerySaveThumbnail(props.api, payload.path, payload.dataBase64)
    if (res?.ok) {
      emit('coverSaved', payload.path)
      if (payload.manual) {
        toast?.success('已更新 3D 资产封面', props.item.name)
      }
    }
  } catch (reason) {
    if (payload.manual) {
      toast?.exception('保存 3D 封面失败', reason)
    }
  }
}

function handleViewportToast(payload: {
  level: 'success' | 'error'
  title: string
  message?: string
}) {
  if (payload.level === 'success') toast?.success(payload.title, payload.message)
  else toast?.error(payload.title, payload.message)
}

async function copyImage() {
  if (copyingImage.value || props.item.kind !== 'image') return
  copyingImage.value = true
  try {
    await copyImageToClipboard(source.value)
    toast?.success('图片已复制到剪贴板', props.item.name)
  } catch (reason) {
    toast?.exception('复制图片失败', reason)
  } finally {
    copyingImage.value = false
  }
}

async function copyTextValue(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast?.success(`已复制${label}`, text.length > 60 ? text.slice(0, 60) + '…' : text)
  } catch (reason) {
    toast?.exception('复制失败', reason)
  }
}

function exportStandaloneWorkflow() {
  if (!standaloneWorkflowJson.value) return
  const stem = props.item.name.replace(/\.[^.]+$/, '') || 'workflow'
  let formatted = standaloneWorkflowJson.value
  try {
    formatted = JSON.stringify(JSON.parse(formatted), null, 2) + '\n'
  } catch {
    /* Keep original text. */
  }
  props.api.ui.downloadTextFile(`${stem}.json`, formatted, 'application/json;charset=utf-8')
  toast?.success('已导出工作流 JSON', `${stem}.json`)
}

function showInFolder() {
  try {
    props.api.shell?.showItemInFolder(props.item.path)
  } catch (reason) {
    toast?.exception('无法打开文件所在目录', reason)
  }
}

function onKey(event: KeyboardEvent) {
  if (
    busy.value ||
    actionActive.value ||
    confirming.value ||
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    (event.target instanceof Element &&
      event.target.closest('input,textarea,select,video,audio,[contenteditable=true]'))
  )
    return
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault()
    emit('move', event.key === 'ArrowLeft' ? -1 : 1)
  } else if (event.key === 'f' || event.key === 'F') {
    if (useRpc.value) {
      event.preventDefault()
      void toggleFavorite(true)
    }
  } else if (event.key === 'i' || event.key === 'I') {
    event.preventDefault()
    showInspector.value = !showInspector.value
  } else if (
    (event.key === 'c' || event.key === 'C') &&
    props.hasNext &&
    props.item.kind === 'image'
  ) {
    event.preventDefault()
    emit('compareNext')
  } else if (event.key === 'Delete') {
    event.preventDefault()
    confirming.value = true
  }
}

async function act(action: 'trash' | 'download') {
  if (busy.value) return
  const { api, instanceId, item } = props
  const current = () => active && props.item.path === item.path && props.instanceId === instanceId
  busy.value = action
  try {
    if (action === 'trash') {
      confirming.value = false
      await api.fs.trash(item.path)
      invalidateCachedDetail(item.path)
      toast?.success('已移至回收站', item.name)
      if (current()) emit('removed', item.path)
    } else {
      const local = await api.fs.downloadToLocal(item.path)
      if (local) toast?.success('已下载到本机', local)
    }
  } catch (reason) {
    toast?.exception(action === 'trash' ? '移至回收站失败' : '下载失败', reason)
  } finally {
    busy.value = ''
  }
}

const isCurrentCompareA = computed(
  () => Boolean(props.comparePin) && props.comparePin!.path === props.item.path
)
const canCompareWithA = computed(
  () =>
    props.item.kind === 'image' &&
    Boolean(props.comparePin) &&
    props.comparePin!.path !== props.item.path
)

const footerMenuItems = computed<HostMenuItem[]>(() => {
  const items: HostMenuItem[] = []
  if (props.item.kind === 'image') {
    items.push({
      id: 'copy-image',
      label: copyingImage.value ? '正在复制图片…' : '复制图片',
      icon: 'i-lucide-clipboard-copy',
      disabled: copyingImage.value
    })
    if (props.hasNext) {
      items.push({
        id: 'compare-next',
        label: '与下一张对比',
        icon: 'i-lucide-columns-2',
        shortcut: 'C'
      })
    }
    if (canCompareWithA.value) {
      items.push({
        id: 'set-compare-a',
        label: '设为新的对比 A',
        icon: 'i-lucide-git-compare'
      })
      items.push({
        id: 'clear-compare-a',
        label: '清除对比 A',
        icon: 'i-lucide-x'
      })
    }
  }
  const fileOps: HostMenuItem[] = []
  if (useRpc.value) {
    fileOps.push(
      { id: 'rename', label: '重命名…', icon: 'i-lucide-pencil' },
      { id: 'move', label: '移动到目录…', icon: 'i-lucide-folder-input' }
    )
  }
  if (standaloneWorkflowJson.value) {
    fileOps.push({
      id: 'export-workflow',
      label: '导出工作流 JSON',
      icon: 'i-lucide-file-code'
    })
  }
  if (fileOps.length) {
    if (items.length) fileOps[0] = { ...fileOps[0], divider: true }
    items.push(...fileOps)
  }
  return items
})

function handleFooterMenuSelect(menuItem: HostMenuItem) {
  switch (menuItem.id) {
    case 'copy-image':
      void copyImage()
      break
    case 'compare-next':
      emit('compareNext')
      break
    case 'set-compare-a':
      emit('setCompareA', props.item)
      break
    case 'clear-compare-a':
      emit('clearCompareA')
      break
    case 'rename':
      emit('rename', props.item)
      break
    case 'move':
      emit('moveToFolder', props.item)
      break
    case 'export-workflow':
      exportStandaloneWorkflow()
      break
  }
}

const tagToneMap: Record<
  GalleryRpcTag['color'],
  'neutral' | 'info' | 'success' | 'warning' | 'danger'
> = {
  neutral: 'neutral',
  info: 'info',
  success: 'success',
  warning: 'warning',
  danger: 'danger'
}
</script>

<template>
  <Dialog
    visible
    modal
    maximizable
    :header="item.name"
    class="kano-gallery-preview-dialog w-[min(92rem,96vw)]"
    @update:visible="!$event && !busy && !actionActive && emit('close')"
  >
    <div class="flex min-h-0 flex-1 flex-col gap-3">
      <div
        class="kano-gallery-preview grid min-h-0 flex-1 min-w-0 gap-4"
        :class="
          showInspector
            ? 'grid-rows-[minmax(0,1fr)_minmax(0,12rem)] lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[minmax(0,1fr)]'
            : 'grid-cols-1 grid-rows-[minmax(0,1fr)]'
        "
      >
        <!-- Stage router by multimodal asset kind -->
        <OutputMedia
          v-if="item.kind === 'image' || item.kind === 'video'"
          :item="item"
          :source="source"
          :thumbnail-source="previewThumbSource"
          :source-format="data?.sourceFormat"
          :has-previous="hasPrevious"
          :has-next="hasNext"
          :busy="!!busy || actionActive"
          @move="emit('move', $event)"
          @toast="handleViewportToast"
        >
          <template #toolbar>
            <PreviewToolbarActions
              :use-rpc="useRpc"
              :favorite="Boolean(item.favorite)"
              :has-filmstrip="filmstripItems.length > 0"
              :show-filmstrip="showFilmstrip"
              :show-inspector="showInspector"
              @toggle-favorite="toggleFavorite(false)"
              @toggle-filmstrip="showFilmstrip = !showFilmstrip"
              @toggle-inspector="showInspector = !showInspector"
            />
          </template>
        </OutputMedia>

        <AudioPlayerViewport
          v-else-if="item.kind === 'audio'"
          :item="item"
          :source="source"
          :source-format="data?.sourceFormat"
          :has-previous="hasPrevious"
          :has-next="hasNext"
          :busy="!!busy || actionActive"
          @move="emit('move', $event)"
        >
          <template #toolbar>
            <PreviewToolbarActions
              :use-rpc="useRpc"
              :favorite="Boolean(item.favorite)"
              :has-filmstrip="filmstripItems.length > 0"
              :show-filmstrip="showFilmstrip"
              :show-inspector="showInspector"
              @toggle-favorite="toggleFavorite(false)"
              @toggle-filmstrip="showFilmstrip = !showFilmstrip"
              @toggle-inspector="showInspector = !showInspector"
            />
          </template>
        </AudioPlayerViewport>

        <Model3DViewer
          v-else-if="item.kind === 'model3d'"
          :item="item"
          :source="source"
          :media-file-url="api.fs.mediaFileUrl"
          :thumbnail-url="previewThumbSource"
          :source-format="data?.sourceFormat"
          :has-previous="hasPrevious"
          :has-next="hasNext"
          :busy="!!busy || actionActive"
          :has-cached-cover="Boolean(coverRev)"
          @move="emit('move', $event)"
          @capture-cover="handleCaptureCover"
          @toast="handleViewportToast"
        >
          <template #toolbar>
            <PreviewToolbarActions
              :use-rpc="useRpc"
              :favorite="Boolean(item.favorite)"
              :has-filmstrip="filmstripItems.length > 0"
              :show-filmstrip="showFilmstrip"
              :show-inspector="showInspector"
              @toggle-favorite="toggleFavorite(false)"
              @toggle-filmstrip="showFilmstrip = !showFilmstrip"
              @toggle-inspector="showInspector = !showInspector"
            />
          </template>
        </Model3DViewer>

        <DocumentPreviewViewport
          v-else
          :item="item"
          :content="documentText"
          :truncated="documentTruncated"
          :loading="reading"
          :source-format="data?.sourceFormat"
          :has-previous="hasPrevious"
          :has-next="hasNext"
          :busy="!!busy || actionActive"
          @move="emit('move', $event)"
        >
          <template #toolbar>
            <PreviewToolbarActions
              :use-rpc="useRpc"
              :favorite="Boolean(item.favorite)"
              :has-filmstrip="filmstripItems.length > 0"
              :show-filmstrip="showFilmstrip"
              :show-inspector="showInspector"
              @toggle-favorite="toggleFavorite(false)"
              @toggle-filmstrip="showFilmstrip = !showFilmstrip"
              @toggle-inspector="showInspector = !showInspector"
            />
          </template>
        </DocumentPreviewViewport>

        <!-- Right Inspector Rail -->
        <aside
          v-if="showInspector"
          class="kano-gallery-preview-info h-full min-h-0 min-w-0 space-y-4 overflow-y-auto pr-0.5"
          aria-label="资产信息"
        >
          <!-- 收藏、标签与备注 -->
          <section v-if="useRpc" class="space-y-2.5 rounded-lg bg-surface-subtle p-3">
            <div class="flex flex-wrap items-center gap-1.5">
              <KanoBadge
                v-for="tag in itemTags"
                :key="tag.id"
                :label="tag.name"
                :tone="tagToneMap[tag.color]"
                size="xs"
              />
              <Button
                size="small"
                text
                severity="secondary"
                icon="i-lucide-tag"
                :label="itemTags.length ? '编辑标签' : '添加标签'"
                @click="emit('manageTags', item)"
              />
            </div>
            <InputText
              v-model="noteDraft"
              size="small"
              class="w-full"
              placeholder="添加备注…"
              aria-label="资产备注"
              :disabled="savingNote"
              @blur="saveNote"
              @keydown.enter="($event.target as HTMLInputElement)?.blur()"
            />
          </section>

          <p v-if="reading" role="status" class="kano-field-hint">正在读取生成参数…</p>
          <p v-if="error" role="alert" class="break-words text-sm text-danger">{{ error }}</p>

          <!-- 正/负提示词 -->
          <template
            v-for="field in [
              { key: 'positive' as const, label: '正向提示词', tokens: positiveTokens },
              { key: 'negative' as const, label: '负向提示词', tokens: negativeTokens }
            ]"
            :key="field.key"
          >
            <section v-if="data?.[field.key]" class="rounded-lg bg-surface-subtle p-3">
              <div class="flex items-center justify-between gap-2">
                <h3 class="kano-field-label">{{ field.label }}</h3>
                <div class="flex items-center gap-1">
                  <SegmentedControl
                    v-if="field.tokens.length > 1"
                    v-model="promptView"
                    :options="promptViewOptions"
                    :label="field.label + '显示方式'"
                    variant="inline"
                    size="xs"
                  />
                  <CopyButton :label="'复制' + field.label" :text="data[field.key]" />
                </div>
              </div>

              <div
                v-if="promptView === 'tokens' && field.tokens.length > 1"
                class="mt-2 flex max-h-44 flex-wrap gap-1.5 overflow-auto"
              >
                <span
                  v-for="(token, idx) in field.tokens"
                  :key="idx + ':' + token"
                  class="inline-flex max-w-full items-center gap-1 rounded-md border border-border-light bg-surface-workspace px-2 py-0.5 text-xs"
                >
                  <button
                    type="button"
                    class="min-w-0 truncate text-left text-text-base hover:text-text-link"
                    :title="'点击复制：' + token"
                    @click="copyTextValue(token, '词条')"
                  >
                    {{ token }}
                  </button>
                  <button
                    v-if="useRpc"
                    type="button"
                    class="shrink-0 text-text-muted hover:text-text-base"
                    :aria-label="'在资产库搜索 ' + stripPromptTokenWeight(token)"
                    :title="'在资产库中搜索：' + stripPromptTokenWeight(token)"
                    @click="emit('searchToken', stripPromptTokenWeight(token))"
                  >
                    <span class="i-lucide-search size-3" aria-hidden="true" />
                  </button>
                </span>
              </div>
              <p
                v-else
                tabindex="0"
                class="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words text-sm"
              >
                {{ data[field.key] }}
              </p>
            </section>
          </template>

          <!-- 采样与生成参数 -->
          <div v-for="sample in data?.samples" :key="sample.title">
            <h3 class="kano-field-label">{{ sample.title }}</h3>
            <ul class="mt-2 grid grid-cols-2 gap-1.5 text-sm">
              <li v-for="entry in sample.values" :key="entry.label" class="min-w-0">
                <button
                  type="button"
                  class="block w-full min-w-0 rounded-md bg-surface-subtle px-2 py-1.5 text-left transition-colors hover:bg-bg-hover"
                  :title="'点击复制 ' + entry.label + '：' + entry.value"
                  @click="copyTextValue(entry.value, entry.label)"
                >
                  <span class="block text-xs text-text-secondary">{{ entry.label }}</span>
                  <span class="block break-all font-mono text-xs tabular-nums">{{
                    entry.value
                  }}</span>
                </button>
              </li>
            </ul>
          </div>

          <!-- 引用模型 -->
          <div v-if="data?.models?.length">
            <h3 class="kano-field-label">引用模型</h3>
            <ul class="mt-2 space-y-1.5">
              <li
                v-for="name in data.models"
                :key="name"
                class="flex min-w-0 items-center gap-1 rounded-md bg-surface-subtle px-2 py-1"
              >
                <button
                  type="button"
                  class="min-w-0 flex-1 truncate text-left font-mono text-xs text-text-base hover:text-text-link"
                  :title="useRpc ? '在资产库筛选同款模型：' + name : name"
                  @click="useRpc && emit('filterModel', name)"
                >
                  {{ name }}
                </button>
                <Button
                  v-if="gallerySource.openModelMarket"
                  size="small"
                  text
                  severity="secondary"
                  icon="i-lucide-store"
                  :aria-label="'在模型市场搜索 ' + name"
                  title="在模型市场搜索"
                  @click="gallerySource.openModelMarket(name.split('/').pop() || name)"
                />
                <CopyButton :label="'复制模型路径 ' + name" :text="name" class="shrink-0" />
              </li>
            </ul>
          </div>

          <!-- LoRA 列表 -->
          <div v-if="data?.loras?.length">
            <h3 class="kano-field-label">LoRA</h3>
            <ul class="mt-2 space-y-1.5">
              <li
                v-for="lora in data.loras"
                :key="lora.name"
                class="flex min-w-0 items-center gap-1.5 rounded-md bg-surface-subtle px-2 py-1"
              >
                <button
                  type="button"
                  class="min-w-0 flex-1 truncate text-left font-mono text-xs text-text-base hover:text-text-link"
                  :title="useRpc ? '在资产库筛选同款 LoRA：' + lora.name : lora.name"
                  @click="useRpc && emit('filterModel', lora.name)"
                >
                  {{ lora.name }}
                </button>
                <KanoBadge v-if="lora.weight" :label="lora.weight" size="xs" />
                <Button
                  v-if="gallerySource.openModelMarket"
                  size="small"
                  text
                  severity="secondary"
                  icon="i-lucide-store"
                  :aria-label="'在模型市场搜索 ' + lora.name"
                  title="在模型市场搜索"
                  @click="gallerySource.openModelMarket(lora.name.split('/').pop() || lora.name)"
                />
                <CopyButton :label="'复制 LoRA ' + lora.name" :text="lora.name" class="shrink-0" />
              </li>
            </ul>
          </div>

          <p
            v-if="
              !reading &&
              !error &&
              !data?.positive &&
              !data?.negative &&
              !data?.samples?.length &&
              !data?.models?.length &&
              !data?.loras?.length &&
              !data?.actions &&
              !data?.raw
            "
            class="kano-field-hint"
          >
            未附带生成参数
          </p>

          <!-- 第三层渐进披露：技术信息 -->
          <Disclosure title="技术信息" variant="subtle">
            <div class="space-y-2.5 text-xs">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0 flex-1">
                  <p class="text-text-secondary">文件路径</p>
                  <p class="break-all font-mono text-text-base">{{ item.path }}</p>
                </div>
                <CopyButton label="复制文件路径" :text="item.path" class="shrink-0" />
              </div>
              <div v-if="formattedModified" class="flex justify-between gap-2">
                <span class="text-text-secondary">修改时间</span>
                <span class="tabular-nums">{{ formattedModified }}</span>
              </div>
              <div
                v-for="spec in technicalSpecs"
                :key="spec.label"
                class="flex justify-between gap-2"
              >
                <span class="text-text-secondary">{{ spec.label }}</span>
                <span class="text-right tabular-nums">{{ spec.value }}</span>
              </div>
              <div v-if="sourceFormatLabel(data?.sourceFormat)" class="flex justify-between gap-2">
                <span class="text-text-secondary">参数格式</span>
                <span>{{ sourceFormatLabel(data?.sourceFormat) }}</span>
              </div>
              <div v-if="data?.nodeCount" class="flex justify-between gap-2">
                <span class="text-text-secondary">ComfyUI 节点数</span>
                <span class="tabular-nums">{{ data.nodeCount }}</span>
              </div>
              <div v-if="data?.nodeTypes?.length" class="space-y-1">
                <p class="text-text-secondary">节点类型</p>
                <p class="break-words font-mono text-[11px] text-text-secondary">
                  {{ data.nodeTypes.join(', ') }}
                </p>
              </div>
              <div v-if="data?.raw" class="space-y-1">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-text-secondary">原始生成参数</span>
                  <CopyButton label="复制原始生成参数" :text="data.raw" />
                </div>
                <pre
                  class="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md bg-surface-workspace p-2 font-mono text-[11px]"
                  >{{ data.raw }}</pre>
              </div>
              <div v-if="data?.rawMetadata?.prompt" class="space-y-1">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-text-secondary">原始 API Prompt JSON</span>
                  <CopyButton label="复制 API Prompt" :text="data.rawMetadata.prompt" />
                </div>
                <pre
                  class="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md bg-surface-workspace p-2 font-mono text-[11px]"
                  >{{ data.rawMetadata.prompt }}</pre>
              </div>
            </div>
          </Disclosure>
        </aside>
      </div>

      <!-- 底部多模态缩略图条（固定贴底，不随图像尺寸跳动） -->
      <div
        v-if="showFilmstrip && filmstripItems.length"
        ref="filmstripRef"
        aria-label="附近资产"
        class="flex shrink-0 items-center gap-1.5 overflow-x-auto border-t border-border-light pt-2.5"
      >
        <button
          v-for="entry in filmstripItems"
          :key="entry.path"
          type="button"
          :aria-label="entry.name"
          :title="entry.name"
          :aria-current="entry.path === item.path ? 'true' : undefined"
          class="relative size-12 shrink-0 overflow-hidden rounded-md border transition-colors"
          :class="
            entry.path === item.path
              ? 'border-action-bg ring-2 ring-action-bg/60'
              : 'border-border-light opacity-70 hover:opacity-100'
          "
          @click="emit('jump', entry.path)"
        >
          <img
            v-if="entry.kind === 'image'"
            :src="api.fs.mediaFileUrl(entry.path, entry.modified, 'thumbnail', { edge: 160 })"
            alt=""
            loading="lazy"
            class="size-full object-cover"
          />
          <span v-else class="grid size-full place-items-center bg-surface-subtle text-text-muted">
            <span :class="assetKindIcon(entry.kind)" class="size-4" aria-hidden="true" />
          </span>
        </button>
      </div>
    </div>

    <template #footer>
      <div class="flex w-full flex-wrap items-center justify-end gap-2">
        <Button
          class="mr-auto"
          severity="danger"
          text
          icon="i-lucide-trash-2"
          label="移至回收站"
          :disabled="!!busy || actionActive"
          @click="confirming = true"
        />
        <ActionMenu
          v-if="footerMenuItems.length"
          :items="footerMenuItems"
          icon="i-lucide-more-horizontal"
          icon-only
          text
          severity="secondary"
          label="更多操作"
          :disabled="!!busy || actionActive"
          @select="handleFooterMenuSelect"
        />
        <Button
          v-if="canCompareWithA"
          severity="secondary"
          icon="i-lucide-columns-2"
          label="与 A 对比"
          :title="'与对比 A 比对：' + comparePin?.name"
          :disabled="!!busy || actionActive"
          @click="emit('compareWithA', item)"
        />
        <Button
          v-else-if="item.kind === 'image'"
          severity="secondary"
          text
          icon="i-lucide-git-compare"
          :label="isCurrentCompareA ? '已设为对比 A' : '设为对比 A'"
          :aria-pressed="isCurrentCompareA"
          :title="isCurrentCompareA ? '点击取消对比 A' : '将当前图片设为对比基准 A'"
          :disabled="!!busy || actionActive"
          @click="isCurrentCompareA ? emit('clearCompareA') : emit('setCompareA', item)"
        />
        <Button
          v-if="copyableParams"
          severity="secondary"
          icon="i-lucide-copy"
          label="复制参数"
          :disabled="!!busy || actionActive"
          @click="copyTextValue(copyableParams, '生成参数')"
        />
        <Button
          v-if="!remote && Boolean(api.shell)"
          severity="secondary"
          icon="i-lucide-folder-open"
          label="在文件夹中显示"
          :disabled="!!busy || actionActive"
          @click="showInFolder"
        />
        <Button
          v-if="remote"
          severity="secondary"
          icon="i-lucide-download"
          label="下载到本机"
          :loading="busy === 'download'"
          :disabled="!!busy || actionActive"
          @click="act('download')"
        />
        <component
          :is="data.actions"
          v-if="data?.actions"
          :disabled="!!busy"
          @active="actionActive = $event"
          @close="emit('close')"
        />
      </div>
    </template>
  </Dialog>
  <ConfirmDialog
    v-model:visible="confirming"
    title="移至回收站"
    :message="item.path + '\n\n可从执行机器的回收站恢复。'"
    type="danger"
    confirm-text="移至回收站"
    @confirm="act('trash')"
  />
</template>

<style>
.kano-gallery-preview-dialog .p-dialog-content {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  height: min(76vh, 48rem);
}
.kano-gallery-preview-dialog.p-dialog-maximized .p-dialog-content {
  height: auto;
  flex: 1 1 0;
}
</style>
