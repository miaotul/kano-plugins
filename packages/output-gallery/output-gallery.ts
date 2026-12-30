import type {
  GalleryAssetKind,
  GalleryMediaMeta,
  PluginApi,
  PluginFsApi
} from '@syncshio/kano-plugin-sdk'
import { resolvePath } from '@syncshio/kano-plugin-sdk/host'
import type { GalleryDetails, GalleryLora, GalleryRoot } from './connect'
import type {
  GalleryRpcFileDetail,
  GalleryRpcFileItem,
  GalleryRpcParsedMetadata,
  GalleryRpcTag
} from './gallery-rpc'

export const TAG_DOT_CLASS: Record<GalleryRpcTag['color'], string> = {
  neutral: 'bg-text-muted',
  info: 'bg-accent',
  success: 'bg-success-dot',
  warning: 'bg-warning-dot',
  danger: 'bg-danger-dot'
}

export type AssetKind = GalleryAssetKind

export interface OutputFile {
  id: string
  name: string
  path: string
  size: number
  modified?: string
  modifiedTime: number
  kind: AssetKind
  rootPath?: string
  dirPath?: string
  relDir?: string
  width?: number
  height?: number
  durationMs?: number
  mediaMeta?: GalleryMediaMeta
  sourceFormat?: 'comfyui' | 'sd-webui' | 'novelai' | 'other' | 'none'
  positive?: string
  negative?: string
  hasPrompt?: boolean
  models?: string[]
  loras?: GalleryLora[]
  sampler?: string
  seed?: string
  hasWorkflow?: boolean
  favorite?: boolean
  note?: string
  tagIds?: number[]
}

export type OutputSort =
  | 'latest'
  | 'oldest'
  | 'size'
  | 'size-asc'
  | 'name'
  | 'name-desc'
  | 'pixels-desc'
  | 'duration-desc'
  | 'duration-asc'

const collator = new Intl.Collator('zh-CN', { numeric: true })

export function classifyAssetKind(name: string): AssetKind | '' {
  const ext = name.slice(name.lastIndexOf('.')).toLowerCase()
  switch (ext) {
    case '.png':
    case '.webp':
    case '.jpg':
    case '.jpeg':
    case '.gif':
    case '.avif':
    case '.bmp':
    case '.tiff':
    case '.tif':
    case '.tga':
    case '.exr':
    case '.hdr':
    case '.svg':
      return 'image'
    case '.mp4':
    case '.webm':
    case '.mov':
    case '.mkv':
    case '.avi':
    case '.m4v':
      return 'video'
    case '.flac':
    case '.mp3':
    case '.wav':
    case '.ogg':
    case '.opus':
    case '.m4a':
    case '.aac':
      return 'audio'
    case '.glb':
    case '.gltf':
    case '.obj':
    case '.stl':
    case '.ply':
    case '.fbx':
    case '.usdz':
    case '.splat':
    case '.spz':
    case '.ksplat':
      return 'model3d'
    case '.txt':
    case '.md':
    case '.srt':
    case '.vtt':
    case '.json':
    case '.csv':
    case '.mtl':
    case '.cube':
      return 'document'
    default:
      return ''
  }
}

export function assetKindLabel(kind: AssetKind): string {
  switch (kind) {
    case 'image':
      return '图片'
    case 'video':
      return '视频'
    case 'audio':
      return '音频'
    case 'model3d':
      return '3D 模型'
    case 'document':
      return '文本'
  }
}

export function assetKindIcon(kind: AssetKind): string {
  switch (kind) {
    case 'image':
      return 'i-lucide-image'
    case 'video':
      return 'i-lucide-film'
    case 'audio':
      return 'i-lucide-music'
    case 'model3d':
      return 'i-lucide-box'
    case 'document':
      return 'i-lucide-file-text'
  }
}

export function fileExtensionBadge(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot < 0 || dot === name.length - 1) return ''
  return name.slice(dot + 1).toUpperCase()
}

export function formatDuration(ms?: number): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return ''
  const totalSec = Math.round(ms / 1000)
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }
  return `${m}:${String(s).padStart(2, '0')}`
}

export function formatSeconds(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec < 0) return '0:00'
  return formatDuration(sec * 1000) || '0:00'
}

export function formatSampleRate(hz?: number): string {
  if (!hz || !Number.isFinite(hz) || hz <= 0) return ''
  if (hz >= 1000) {
    const khz = hz / 1000
    return `${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`
  }
  return `${hz} Hz`
}

export function formatBitrate(bps?: number): string {
  if (!bps || !Number.isFinite(bps) || bps <= 0) return ''
  return `${Math.round(bps / 1000)} kbps`
}

export function formatChannels(channels?: number): string {
  if (!channels || !Number.isFinite(channels) || channels <= 0) return ''
  if (channels === 1) return '单声道'
  if (channels === 2) return '立体声'
  return `${channels} 声道`
}

export function formatCompactCount(n?: number): string {
  if (!n || !Number.isFinite(n) || n <= 0) return ''
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`
  return String(n)
}

export function thumbnailEdgeForDensity(density: 'compact' | 'comfortable' | 'large'): number {
  switch (density) {
    case 'compact':
      return 240
    case 'large':
      return 640
    default:
      return 384
  }
}

export function sortOutputs(files: OutputFile[], sort: OutputSort): OutputFile[] {
  return [...files].sort((a, b) => {
    let diff = 0
    if (sort === 'size') diff = b.size - a.size
    else if (sort === 'size-asc') diff = a.size - b.size
    else if (sort === 'latest') diff = b.modifiedTime - a.modifiedTime
    else if (sort === 'oldest') diff = a.modifiedTime - b.modifiedTime
    else if (sort === 'name-desc') diff = collator.compare(b.name, a.name)
    else if (sort === 'pixels-desc')
      diff = (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0)
    else if (sort === 'duration-desc') diff = (b.durationMs ?? 0) - (a.durationMs ?? 0)
    else if (sort === 'duration-asc') {
      const da = a.durationMs ?? 0
      const db = b.durationMs ?? 0
      if (da > 0 !== db > 0) diff = da > 0 ? -1 : 1
      else diff = da - db
    }
    return diff || collator.compare(a.name, b.name)
  })
}

export function mapRpcSort(
  sort: OutputSort
):
  | 'latest'
  | 'oldest'
  | 'name-asc'
  | 'name-desc'
  | 'size-desc'
  | 'size-asc'
  | 'pixels-desc'
  | 'duration-desc'
  | 'duration-asc' {
  switch (sort) {
    case 'oldest':
      return 'oldest'
    case 'size':
      return 'size-desc'
    case 'size-asc':
      return 'size-asc'
    case 'name':
      return 'name-asc'
    case 'name-desc':
      return 'name-desc'
    case 'pixels-desc':
      return 'pixels-desc'
    case 'duration-desc':
      return 'duration-desc'
    case 'duration-asc':
      return 'duration-asc'
    default:
      return 'latest'
  }
}

export function fromRpcFileItem(item: GalleryRpcFileItem): OutputFile {
  return {
    id: item.path,
    name: item.name,
    path: item.path,
    size: item.size,
    modified: item.mod_time,
    modifiedTime: item.mod_time_unix ? item.mod_time_unix * 1000 : Date.parse(item.mod_time) || 0,
    kind: item.kind,
    rootPath: item.root_path,
    dirPath: item.dir_path,
    relDir: item.rel_dir,
    width: item.width,
    height: item.height,
    durationMs: item.duration_ms || item.media_meta?.duration_ms || 0,
    mediaMeta: item.media_meta,
    sourceFormat: item.source_format,
    positive: item.positive,
    negative: item.negative,
    hasPrompt: item.has_prompt ?? Boolean(item.positive),
    models: item.models,
    loras: item.loras,
    sampler: item.sampler,
    seed: item.seed,
    hasWorkflow: item.has_workflow,
    favorite: item.favorite,
    note: item.note,
    tagIds: item.tag_ids ?? []
  }
}

export function fromRpcMetadata(meta: GalleryRpcParsedMetadata): GalleryDetails {
  return {
    sourceFormat: meta.source_format,
    positive: meta.positive,
    negative: meta.negative,
    samples: meta.samples,
    models: meta.models,
    loras: meta.loras,
    nodeCount: meta.node_count,
    nodeTypes: meta.node_types,
    hasWorkflow: meta.has_workflow,
    raw: meta.raw_parameters,
    rawMetadata: meta.raw_metadata
  }
}

export async function listOutputs(fs: PluginFsApi, directory: string, allowMissing = false) {
  const entries = await fs.listDir(directory).catch(async (reason) => {
    // Generators create their output directories on the first save.
    if (allowMissing && !(await fs.exists(directory))) return []
    throw reason
  })
  const folders = entries
    .filter((entry) => entry.is_dir)
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))
  const files: OutputFile[] = []
  for (const entry of entries) {
    if (entry.is_dir) continue
    const kind = classifyAssetKind(entry.name)
    if (!kind) continue
    const path = resolvePath(directory, entry.name)
    files.push({
      id: path,
      name: entry.name,
      path,
      size: entry.size,
      modified: entry.mod_time,
      modifiedTime: Date.parse(entry.mod_time ?? '') || 0,
      kind
    })
  }
  return { folders, files }
}

// ==================== Bounded LRU Detail & Image Preload Cache ====================

const DETAIL_CACHE_MAX = 32
const detailCache = new Map<string, GalleryRpcFileDetail>()

export function detailCacheKey(path: string, modified?: string): string {
  return `${normalizePathKey(path)}|${modified ?? ''}`
}

export function getCachedDetail(path: string, modified?: string): GalleryRpcFileDetail | undefined {
  const key = detailCacheKey(path, modified)
  const hit = detailCache.get(key)
  if (!hit) return undefined
  detailCache.delete(key)
  detailCache.set(key, hit)
  return hit
}

export function putCachedDetail(
  path: string,
  modified: string | undefined,
  detail: GalleryRpcFileDetail
): void {
  const key = detailCacheKey(path, modified)
  detailCache.delete(key)
  detailCache.set(key, detail)
  if (detailCache.size > DETAIL_CACHE_MAX) {
    const oldest = detailCache.keys().next().value
    if (oldest !== undefined) detailCache.delete(oldest)
  }
}

export function invalidateCachedDetail(path: string): void {
  const prefix = normalizePathKey(path) + '|'
  for (const key of [...detailCache.keys()]) {
    if (key.startsWith(prefix)) detailCache.delete(key)
  }
}

const PRELOAD_MAX = 16
const preloadedImages = new Map<string, Promise<void>>()

export function preloadImageUrl(url: string): Promise<void> {
  if (typeof Image === 'undefined' || !url) return Promise.resolve()
  const existing = preloadedImages.get(url)
  if (existing) {
    preloadedImages.delete(url)
    preloadedImages.set(url, existing)
    return existing
  }
  const task = new Promise<void>((resolve) => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img
          .decode()
          .then(() => resolve())
          .catch(() => resolve())
      } else {
        resolve()
      }
    }
    img.onerror = () => resolve()
    img.src = url
  })
  preloadedImages.set(url, task)
  if (preloadedImages.size > PRELOAD_MAX) {
    const oldest = preloadedImages.keys().next().value
    if (oldest !== undefined) preloadedImages.delete(oldest)
  }
  return task
}

/** Splits an AI prompt into clean tag chips while preserving nested () / [] / <> weights. */
export function splitPromptTokens(prompt: string): string[] {
  const tokens: string[] = []
  let current = ''
  let parenDepth = 0
  let bracketDepth = 0
  let angleDepth = 0

  const flush = () => {
    const trimmed = current.trim()
    if (trimmed) tokens.push(trimmed)
    current = ''
  }

  for (let i = 0; i < prompt.length; i++) {
    const ch = prompt[i]
    if (ch === '\\' && i + 1 < prompt.length) {
      current += ch + prompt[i + 1]
      i++
      continue
    }
    if (ch === '(') parenDepth++
    else if (ch === ')' && parenDepth > 0) parenDepth--
    else if (ch === '[') bracketDepth++
    else if (ch === ']' && bracketDepth > 0) bracketDepth--
    else if (ch === '<') angleDepth++
    else if (ch === '>' && angleDepth > 0) angleDepth--

    if ((ch === ',' || ch === '，' || ch === '\n') && !parenDepth && !bracketDepth && !angleDepth) {
      flush()
    } else {
      current += ch
    }
  }
  flush()
  return tokens
}

export function stripPromptTokenWeight(token: string): string {
  const loraMatch = token.match(/^<(?:lora|lyco):([^:>]+):[^>]+>$/i)
  if (loraMatch) return loraMatch[1].trim()
  let clean = token.trim()
  while (clean.startsWith('(') && clean.endsWith(')')) {
    clean = clean.slice(1, -1).trim()
    clean = clean.replace(/:\s*-?\d+(?:\.\d+)?$/, '').trim()
  }
  return clean
}

export function aspectRatioLabel(width?: number, height?: number): string {
  if (!width || !height || width <= 0 || height <= 0) return ''
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))
  const d = gcd(width, height)
  const rw = width / d
  const rh = height / d
  if (rw <= 10 && rh <= 10) return `${rw}:${rh}`
  const ratio = width / height
  const common: Array<[number, string]> = [
    [1, '1:1'],
    [16 / 9, '16:9'],
    [9 / 16, '9:16'],
    [4 / 3, '4:3'],
    [3 / 4, '3:4'],
    [3 / 2, '3:2'],
    [2 / 3, '2:3'],
    [4 / 5, '4:5'],
    [5 / 4, '5:4'],
    [21 / 9, '21:9']
  ]
  for (const [val, label] of common) {
    if (Math.abs(ratio - val) < 0.03) return label
  }
  if (rw <= 24 && rh <= 24) return `${rw}:${rh}`
  return ratio >= 1 ? `${ratio.toFixed(2)}:1` : `1:${(1 / ratio).toFixed(2)}`
}

export function sourceFormatLabel(format?: string): string {
  switch (format) {
    case 'comfyui':
      return 'ComfyUI'
    case 'sd-webui':
      return 'SD WebUI'
    case 'novelai':
      return 'NovelAI'
    case 'other':
      return '其他'
    default:
      return ''
  }
}

export function formatCopyableParameters(
  details: GalleryDetails | undefined,
  width?: number,
  height?: number
): string {
  if (!details) return ''
  if (details.sourceFormat === 'sd-webui' && details.rawMetadata?.parameters) {
    return details.rawMetadata.parameters
  }
  const lines: string[] = []
  if (details.positive) lines.push(details.positive)
  if (details.negative) lines.push(`Negative prompt: ${details.negative}`)
  const pairs: string[] = []
  for (const group of details.samples ?? []) {
    for (const entry of group.values) {
      pairs.push(`${entry.label}: ${entry.value}`)
    }
  }
  if (width && height) pairs.push(`尺寸: ${width}x${height}`)
  if (details.models?.length) pairs.push(`模型: ${details.models.join(', ')}`)
  if (details.loras?.length) {
    pairs.push(
      `LoRA: ${details.loras.map((l) => (l.weight ? `${l.name}:${l.weight}` : l.name)).join(', ')}`
    )
  }
  if (pairs.length) lines.push(pairs.join(', '))
  return lines.join('\n')
}

export interface MetadataDiffEntry {
  label: string
  left: string
  right: string
  changed: boolean
}

export interface MetadataDiffResult {
  params: MetadataDiffEntry[]
  addedPositive: string[]
  removedPositive: string[]
  addedModels: string[]
  removedModels: string[]
  addedLoras: string[]
  removedLoras: string[]
}

export function computeMetadataDiff(
  leftFile: OutputFile,
  leftDetails: GalleryDetails | undefined,
  rightFile: OutputFile,
  rightDetails: GalleryDetails | undefined
): MetadataDiffResult {
  const flattenParams = (file: OutputFile, details?: GalleryDetails) => {
    const map = new Map<string, string>()
    if (file.width && file.height) map.set('分辨率', `${file.width} × ${file.height}`)
    const src = sourceFormatLabel(details?.sourceFormat ?? file.sourceFormat)
    if (src) map.set('来源格式', src)
    for (const group of details?.samples ?? []) {
      for (const entry of group.values) {
        if (!map.has(entry.label)) map.set(entry.label, entry.value)
      }
    }
    return map
  }

  const leftMap = flattenParams(leftFile, leftDetails)
  const rightMap = flattenParams(rightFile, rightDetails)
  const allKeys = [...new Set([...leftMap.keys(), ...rightMap.keys()])]
  const params: MetadataDiffEntry[] = allKeys.map((label) => {
    const left = leftMap.get(label) ?? '—'
    const right = rightMap.get(label) ?? '—'
    return { label, left, right, changed: left !== right }
  })

  const leftPos = splitPromptTokens(leftDetails?.positive ?? leftFile.positive ?? '')
  const rightPos = splitPromptTokens(rightDetails?.positive ?? rightFile.positive ?? '')
  const leftPosSet = new Set(leftPos.map((t) => t.toLowerCase()))
  const rightPosSet = new Set(rightPos.map((t) => t.toLowerCase()))

  const leftModels = leftDetails?.models ?? leftFile.models ?? []
  const rightModels = rightDetails?.models ?? rightFile.models ?? []
  const leftModelSet = new Set(leftModels)
  const rightModelSet = new Set(rightModels)

  const formatLora = (l: GalleryLora) => (l.weight ? `${l.name} (${l.weight})` : l.name)
  const leftLoras = (leftDetails?.loras ?? leftFile.loras ?? []).map(formatLora)
  const rightLoras = (rightDetails?.loras ?? rightFile.loras ?? []).map(formatLora)
  const leftLoraSet = new Set(leftLoras)
  const rightLoraSet = new Set(rightLoras)

  return {
    params,
    addedPositive: rightPos.filter((t) => !leftPosSet.has(t.toLowerCase())),
    removedPositive: leftPos.filter((t) => !rightPosSet.has(t.toLowerCase())),
    addedModels: rightModels.filter((m) => !leftModelSet.has(m)),
    removedModels: leftModels.filter((m) => !rightModelSet.has(m)),
    addedLoras: rightLoras.filter((l) => !leftLoraSet.has(l)),
    removedLoras: leftLoras.filter((l) => !rightLoraSet.has(l))
  }
}

export async function copyBlobImageToClipboard(blob: Blob): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.write) {
    throw new Error('当前环境不支持复制图片到剪贴板')
  }
  let pngBlob = blob
  if (blob.type !== 'image/png') {
    const bitmap = await createImageBitmap(blob)
    try {
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('无法初始化画布')
      ctx.drawImage(bitmap, 0, 0)
      pngBlob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (result) => (result ? resolve(result) : reject(new Error('图片编码失败'))),
          'image/png'
        )
      )
    } finally {
      bitmap.close()
    }
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })])
}

export async function copyImageToClipboard(imageUrl: string): Promise<void> {
  const response = await fetch(imageUrl)
  if (!response.ok) throw new Error(`读取图片失败（HTTP ${response.status}）`)
  const blob = await response.blob()
  await copyBlobImageToClipboard(blob)
}

const CUSTOM_FOLDERS_KEY = 'custom-gallery-roots'

export async function loadCustomFolders(api: PluginApi): Promise<GalleryRoot[]> {
  if (!api.storage) return []
  try {
    const saved = await api.storage.get<GalleryRoot[]>(CUSTOM_FOLDERS_KEY)
    if (!Array.isArray(saved)) return []
    return saved
      .filter((item) => item && typeof item.path === 'string' && item.path.trim())
      .map((item) => ({
        label:
          typeof item.label === 'string' && item.label.trim()
            ? item.label.trim()
            : item.path.split(/[\\/]/).filter(Boolean).pop() || item.path,
        path: item.path.trim(),
        kind: 'custom' as const
      }))
  } catch {
    return []
  }
}

export async function saveCustomFolders(api: PluginApi, folders: GalleryRoot[]): Promise<void> {
  if (!api.storage) return
  await api.storage.set(
    CUSTOM_FOLDERS_KEY,
    folders.map((f) => ({ label: f.label, path: f.path, kind: 'custom' }))
  )
}

export function normalizePathKey(path: string): string {
  const normalized = path
    .replaceAll('\\', '/')
    .replace(/\/\.\//g, '/')
    .replace(/\/+$/, '')
  return /^(?:[a-z]:|\/\/)/i.test(normalized) ? normalized.toLowerCase() : normalized
}

export interface GalleryRevealRequest {
  seq: number
  path: string
  appId?: string
  rootPath?: string
}

export function splitParentDir(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  if (!trimmed) return ''
  const slash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (slash < 0) return ''
  if (slash === 0) return '/'
  if (slash === 2 && /^[a-z]:/i.test(trimmed)) return trimmed.slice(0, 3)
  return trimmed.slice(0, slash)
}

export function resolveRevealLocation(
  targetPath: string,
  roots: readonly GalleryRoot[],
  preferredRootPath?: string
): { rootPath: string; parts: string[] } | null {
  const targetDir = splitParentDir(targetPath)
  if (!targetDir) return null
  const targetDirKey = normalizePathKey(targetDir)
  const preferredKey = preferredRootPath ? normalizePathKey(preferredRootPath) : ''

  const matches = roots
    .map((item) => ({ item, key: normalizePathKey(item.path) }))
    .filter(({ key }) => {
      if (!key) return false
      if (targetDirKey === key) return true
      const prefix = key.endsWith('/') ? key : key + '/'
      return targetDirKey.startsWith(prefix)
    })

  if (!matches.length) return null

  matches.sort((a, b) => {
    if (b.key.length !== a.key.length) return b.key.length - a.key.length
    const aPref = preferredKey && a.key === preferredKey ? 1 : 0
    const bPref = preferredKey && b.key === preferredKey ? 1 : 0
    return bPref - aPref
  })

  const matched = matches[0]
  if (targetDirKey === matched.key) {
    return { rootPath: matched.item.path, parts: [] }
  }
  const normalizedDir = targetDir.replaceAll('\\', '/').replace(/\/+$/, '')
  const normalizedRoot = matched.item.path.replaceAll('\\', '/').replace(/\/+$/, '')
  const rel = normalizedDir.slice(normalizedRoot.length).replace(/^\/+/, '')
  return {
    rootPath: matched.item.path,
    parts: rel ? rel.split('/').filter(Boolean) : []
  }
}
