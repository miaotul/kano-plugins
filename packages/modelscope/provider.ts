import type {
  MarketModelFile,
  MarketModelItem,
  MarketModelSummary,
  MarketModelVersion,
  ModelMarketContext,
  ModelMarketProvider,
  ModelType
} from '@syncshio/kano-plugin-sdk'

export const MODELSCOPE_ORIGIN = 'https://modelscope.cn'

const MAX_PAGE_SIZE = 50
const MAX_TYPE_FILTER_PAGES = 3
const VALID_SORTS = new Set(['default', 'downloads', 'likes', 'last_modified'])
const COMMIT_SHA_RE = /^[\da-f]{40,64}$/i
const SHA256_RE = /^[\da-f]{64}$/i
const WEIGHT_FILE_RE = /\.(gguf|safetensors|ckpt|pt|pth|bin|onnx)$/i
const IGNORED_WEIGHT_FILE_RE = /(?:^|\/)training_args\.bin$/i
const SHARD_RE = /^(.+)-(\d{5})-of-(\d{5})\.(gguf|safetensors|bin)$/i

const TYPE_SEARCH_HINTS: Partial<Record<ModelType, string>> = {
  lora: 'lora',
  controlnet: 'controlnet',
  vae: 'vae',
  upscaler: 'upscaler',
  embedding: 'embedding',
  tts: 'tts'
}

const ARCHITECTURE_LABELS: Record<string, string> = {
  FLUX_1: 'FLUX.1',
  FLUX1_DEV: 'FLUX.1 Dev',
  FLUX1_SCHNELL: 'FLUX.1 Schnell',
  FLUX1_KONTEXT: 'FLUX.1 Kontext',
  FLUX_2: 'FLUX.2',
  SD_1_5: 'SD 1.5',
  SD_2_1: 'SD 2.1',
  SD_XL: 'SDXL',
  SDXL: 'SDXL',
  SD_3: 'SD 3',
  SD_3_5: 'SD 3.5',
  Z_IMAGE: 'Z-Image',
  Z_IMAGE_TURBO: 'Z-Image-Turbo',
  KREA_2: 'Krea-2',
  KREA_2_TURBO: 'Krea-2-Turbo',
  WAN_2_1: 'Wan 2.1',
  WAN_2_2: 'Wan 2.2',
  QWEN_IMAGE: 'Qwen-Image',
  HUNYUAN_VIDEO: 'Hunyuan Video',
  PONY: 'Pony',
  ILLUSTRIOUS: 'Illustrious'
}

const GATED_AVAILABILITY_MESSAGE =
  '此模型需要访问权限，请先在魔搭原站申请授权并在「账号与密钥」中配置 Access Token'

interface OpenApiEnvelope<T> {
  success?: boolean
  message?: string
  data?: T
}

interface OpenApiSampleImage {
  url?: string
  prompt?: string
  negative_prompt?: string
}

interface OpenApiWeightFile {
  path_in_repo?: string
  sha?: string
  size?: number
}

interface OpenApiAigcVersion {
  version_id?: number
  version_name?: string
  version_description?: string
  created_at?: string
  trigger_words?: string[]
  sample_images?: OpenApiSampleImage[]
  weight_files?: OpenApiWeightFile[]
}

interface OpenApiModelRecord {
  id: string
  display_name?: string
  repo_name?: string
  owner?: string
  description?: string
  readme?: string
  downloads?: number
  likes?: number
  created_at?: string
  last_modified?: string
  tasks?: string[]
  tags?: string[]
  private?: boolean
  gated?: boolean
  model_category?: string
  aigc_type?: string
  base_model_architecture_type?: string
  base_model_architecture_subtype?: string
  versions?: OpenApiAigcVersion[]
}

interface OpenApiListData {
  models?: unknown[]
  total_count?: number
  page_number?: number
  page_size?: number
}

interface RepoApiEnvelope<T> {
  Code?: number
  Success?: boolean
  Message?: string
  Data?: T
}

interface RepoRevisionEntry {
  Revision?: string
  Sha?: string
  CreatedAt?: number
  ShowName?: string
}

interface RepoRevisionsData {
  RevisionMap?: {
    Branches?: RepoRevisionEntry[]
    Tags?: RepoRevisionEntry[]
  }
}

interface RepoFileEntry {
  Name?: string
  Path?: string
  Type?: string
  Size?: number
  IsLFS?: boolean
  Sha256?: string
  Revision?: string
}

interface RepoFilesData {
  Files?: RepoFileEntry[]
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

function asStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function validateModelId(value: unknown): string {
  if (typeof value !== 'string') throw new Error('魔搭返回了无效的模型标识')
  const parts = value.split('/')
  if (
    parts.length !== 2 ||
    !/^[\w.-]+\/[\w.-]+$/.test(value) ||
    parts.some((part) => !part || part === '.' || part === '..')
  ) {
    throw new Error('魔搭返回了无效的模型标识')
  }
  return value
}

function encodeRepoPath(path: string): string {
  if (
    !path ||
    path.includes('\\') ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  ) {
    throw new Error('模型仓库文件路径无效')
  }
  return path.split('/').map(encodeURIComponent).join('/')
}

function validateHttpsUrl(value: unknown): string {
  const raw = asString(value).trim()
  if (!raw) return ''
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : ''
  } catch {
    return ''
  }
}

function stripYamlFrontmatter(markdown: string): string {
  return markdown.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim()
}

function collectEditorAstText(node: unknown, parts: string[]): void {
  if (typeof node === 'string') {
    parts.push(node)
    return
  }
  if (!Array.isArray(node) || !node.length) return
  const tag = typeof node[0] === 'string' ? node[0] : ''
  const children = node.slice(2)
  const startLen = parts.length
  for (const child of children) {
    collectEditorAstText(child, parts)
  }
  if ((tag === 'p' || tag === 'li' || /^h[1-6]$/.test(tag)) && parts.length > startLen) {
    parts.push('\n')
  }
}

/** Normalize ModelScope AIGC version descriptions, stripping empty Lake/Slate AST JSON. */
export function cleanVersionDescription(value: unknown): string {
  const raw = asString(value).trim()
  if (!raw) return ''
  if (raw.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed[0] === 'root') {
        const parts: string[] = []
        collectEditorAstText(parsed, parts)
        return parts
          .join('')
          .replace(/\n{3,}/g, '\n\n')
          .trim()
      }
    } catch {
      // Keep plain text when it is not structured editor JSON.
    }
  }
  return raw
}

export function formatArchitecture(subtype?: string, base?: string): string {
  const raw = asString(subtype).trim() || asString(base).trim()
  if (!raw) return ''
  const key = raw.toUpperCase()
  if (ARCHITECTURE_LABELS[key]) return ARCHITECTURE_LABELS[key]
  return raw.split('_').filter(Boolean).join('-')
}

function parseRawTags(tags: string[]): {
  tokens: Set<string>
  displayTags: string[]
} {
  const tokens = new Set<string>()
  const displayTags: string[] = []
  const seenDisplay = new Set<string>()
  for (const raw of tags) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const lower = trimmed.toLowerCase()
    tokens.add(lower)
    const colon = trimmed.indexOf(':')
    const prefix = colon > 0 ? lower.slice(0, colon) : ''
    const value = colon > 0 ? trimmed.slice(colon + 1).trim() : trimmed
    if (value) {
      tokens.add(value.toLowerCase())
      if (prefix !== 'deploy') {
        const displayKey = value.toLowerCase()
        if (!seenDisplay.has(displayKey)) {
          seenDisplay.add(displayKey)
          displayTags.push(value)
        }
      }
    }
  }
  return { tokens, displayTags }
}

export function classifyModelScopeType(record: {
  id: string
  repo_name?: string
  aigc_type?: string
  tasks?: string[]
  tags?: string[]
}): ModelType {
  const aigcType = asString(record.aigc_type).trim().toLowerCase()
  if (aigcType) {
    if (aigcType === 'lora') return 'lora'
    if (aigcType === 'lycoris' || aigcType === 'locon') return 'lycoris'
    if (aigcType === 'checkpoint') return 'checkpoint'
    if (aigcType === 'controlnet') return 'controlnet'
    if (aigcType === 'vae') return 'vae'
    if (aigcType === 'textualinversion' || aigcType === 'embedding') return 'embedding'
    if (aigcType === 'hypernetwork') return 'hypernetwork'
    if (aigcType === 'upscaler') return 'upscaler'
  }

  const { tokens } = parseRawTags(asStrings(record.tags))
  for (const task of asStrings(record.tasks)) {
    tokens.add(task.trim().toLowerCase())
  }
  const repoName = (asString(record.repo_name) || record.id.split('/').at(-1) || '').toLowerCase()

  if (
    tokens.has('lora') ||
    tokens.has('peft') ||
    tokens.has('library:lora') ||
    /(?:^|[-_.\s])lora(?:$|[-_.\s])/.test(repoName)
  ) {
    return 'lora'
  }
  if (tokens.has('controlnet') || /controlnet/.test(repoName)) {
    return 'controlnet'
  }
  if (tokens.has('vae') || /(?:^|[-_.\s])vae(?:$|[-_.\s.])/.test(repoName)) {
    return 'vae'
  }
  if (
    tokens.has('upscaler') ||
    tokens.has('latent-upscaler') ||
    tokens.has('latent_upscaler') ||
    tokens.has('super-resolution') ||
    tokens.has('image-super-resolution') ||
    tokens.has('video-super-resolution') ||
    /upscal/.test(repoName)
  ) {
    return 'upscaler'
  }
  if (
    tokens.has('sentence-embedding') ||
    tokens.has('text-embedding') ||
    tokens.has('feature-extraction') ||
    tokens.has('textual-inversion') ||
    tokens.has('sentence-transformers')
  ) {
    return 'embedding'
  }
  if (
    tokens.has('text-to-speech') ||
    tokens.has('speech-synthesis') ||
    tokens.has('tts') ||
    /(?:^|[-_.\s])tts(?:$|[-_.\s])/.test(repoName)
  ) {
    return 'tts'
  }
  if (
    tokens.has('diffusers') ||
    tokens.has('diffusion-single-file') ||
    tokens.has('comfyui') ||
    tokens.has('text-to-image-synthesis') ||
    tokens.has('text-to-image') ||
    tokens.has('image-to-image') ||
    tokens.has('text-to-video') ||
    tokens.has('text-to-video-synthesis') ||
    tokens.has('image-to-video') ||
    tokens.has('image-editing')
  ) {
    return 'checkpoint'
  }
  if (
    tokens.has('gguf') ||
    tokens.has('text-generation') ||
    tokens.has('image-text-to-text') ||
    tokens.has('text2text-generation') ||
    tokens.has('multi-modal-text-generation') ||
    tokens.has('chat')
  ) {
    return 'llm'
  }
  return 'other'
}

function isSupportedWeightFile(path: string): boolean {
  return WEIGHT_FILE_RE.test(path) && !IGNORED_WEIGHT_FILE_RE.test(path)
}

function filePriority(path: string): number {
  const lower = path.toLowerCase()
  if (lower.endsWith('.gguf') || lower.endsWith('.safetensors')) return 0
  if (lower.endsWith('.ckpt')) return 1
  if (lower.endsWith('.pt') || lower.endsWith('.pth')) return 2
  if (lower.endsWith('.onnx')) return 3
  return 4
}

function classifyWeightFile(path: string): {
  format: string
  metadata?: Record<string, unknown>
} {
  const lower = path.toLowerCase()
  const base = lower.split('/').at(-1) || ''
  const metadata: Record<string, unknown> = {}
  const shardMatch = SHARD_RE.exec(path)
  if (shardMatch) {
    metadata.shardGroup = shardMatch[1]
    metadata.shardIndex = Number(shardMatch[2])
    metadata.shardTotal = Number(shardMatch[3])
  }
  if (/mmproj/i.test(base)) {
    metadata.role = 'mmproj'
  }
  const format = lower.endsWith('.gguf')
    ? 'GGUF'
    : lower.endsWith('.safetensors')
      ? 'Safetensors'
      : lower.endsWith('.ckpt')
        ? 'Checkpoint'
        : lower.endsWith('.pt') || lower.endsWith('.pth')
          ? 'PyTorch'
          : lower.endsWith('.onnx')
            ? 'ONNX'
            : 'PyTorch Binary'
  return {
    format,
    ...(Object.keys(metadata).length ? { metadata } : {})
  }
}

function toMarketFile(
  path: string,
  size: number,
  sha256?: string,
  primary?: boolean
): MarketModelFile {
  encodeRepoPath(path)
  const { format, metadata } = classifyWeightFile(path)
  const validSha = asString(sha256).trim()
  return {
    id: path,
    name: path,
    format,
    size: asCount(size),
    downloadable: true,
    ...(primary ? { primary: true } : {}),
    ...(SHA256_RE.test(validSha) ? { sha256: validSha.toLowerCase() } : {}),
    ...(metadata ? { metadata } : {})
  }
}

function sortMarketFiles(files: MarketModelFile[]): MarketModelFile[] {
  return [...files].sort(
    (a, b) =>
      Number(Boolean(b.primary)) - Number(Boolean(a.primary)) ||
      filePriority(a.name) - filePriority(b.name) ||
      a.name.localeCompare(b.name)
  )
}

function extractOpenApiData<T>(payload: unknown, invalidMessage: string): T {
  if (!isObject(payload)) throw new Error(invalidMessage)
  const envelope = payload as OpenApiEnvelope<T>
  if (envelope.success === false) {
    throw new Error(asString(envelope.message) || invalidMessage)
  }
  if (envelope.data === undefined || envelope.data === null) {
    throw new Error(invalidMessage)
  }
  return envelope.data
}

function extractRepoApiData<T>(payload: unknown, invalidMessage: string): T {
  if (!isObject(payload)) throw new Error(invalidMessage)
  const envelope = payload as RepoApiEnvelope<T>
  if (envelope.Success === false || (typeof envelope.Code === 'number' && envelope.Code !== 200)) {
    throw Object.assign(new Error(asString(envelope.Message) || invalidMessage), {
      status: envelope.Code
    })
  }
  if (envelope.Data === undefined || envelope.Data === null) {
    throw new Error(invalidMessage)
  }
  return envelope.Data
}

function normalizeModelRecord(value: unknown): OpenApiModelRecord {
  if (!isObject(value)) throw new Error('魔搭返回了无效的模型数据')
  const id = validateModelId(value.id)
  return { ...(value as unknown as OpenApiModelRecord), id }
}

function summarizeModel(record: OpenApiModelRecord, origin: string): MarketModelSummary {
  const [ownerFromId, repoFromId] = record.id.split('/')
  const { displayTags } = parseRawTags(asStrings(record.tags))
  const displayName = asString(record.display_name).trim()
  const baseModel = formatArchitecture(
    record.base_model_architecture_subtype,
    record.base_model_architecture_type
  )
  return {
    id: record.id,
    name: displayName || repoFromId,
    author: asString(record.owner).trim() || ownerFromId,
    type: classifyModelScopeType(record),
    baseModel,
    tags: displayTags,
    thumbnails: [],
    downloadCount: asCount(record.downloads),
    rating: 0,
    updatedAt: asString(record.last_modified),
    pageUrl: `${origin}/models/${encodeRepoPath(record.id)}`
  }
}

function parsePageNumber(cursor: string | undefined): number {
  if (!cursor) return 1
  if (!/^[1-9]\d*$/.test(cursor)) return 1
  const page = Number(cursor)
  return Number.isSafeInteger(page) && page >= 1 ? page : 1
}

function formatUnixTimestamp(seconds: unknown, fallback: string): string {
  if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0) {
    return new Date(seconds * 1000).toISOString()
  }
  return fallback
}

function pickDefaultBranch(branches: RepoRevisionEntry[]): {
  revision: string
  sha: string
  createdAt?: number
} {
  const valid = branches.filter(
    (entry): entry is RepoRevisionEntry & { Revision: string; Sha: string } =>
      typeof entry.Revision === 'string' &&
      Boolean(entry.Revision) &&
      !entry.Revision.startsWith('pr/') &&
      typeof entry.Sha === 'string' &&
      COMMIT_SHA_RE.test(entry.Sha)
  )
  const chosen =
    valid.find((entry) => entry.Revision === 'master') ||
    valid.find((entry) => entry.Revision === 'main') ||
    valid[0]
  if (!chosen) {
    throw new Error('魔搭仓库暂无可用修订版本，请稍后刷新重试')
  }
  return {
    revision: chosen.Revision,
    sha: chosen.Sha,
    createdAt: chosen.CreatedAt
  }
}

function extractRepoWeightFiles(data: RepoFilesData): MarketModelFile[] {
  if (!Array.isArray(data.Files)) {
    throw new Error('魔搭返回了无效的文件列表')
  }
  const files: MarketModelFile[] = []
  for (const entry of data.Files) {
    if (!isObject(entry) || entry.Type !== 'blob') continue
    const path = asString(entry.Path) || asString(entry.Name)
    if (!path || !isSupportedWeightFile(path)) continue
    files.push(toMarketFile(path, asCount(entry.Size), asString(entry.Sha256)))
  }
  return sortMarketFiles(files)
}

function extractSampleThumbnails(images: unknown): string[] {
  if (!Array.isArray(images)) return []
  return [
    ...new Set(
      images.map((item) => (isObject(item) ? validateHttpsUrl(item.url) : '')).filter(Boolean)
    )
  ]
}

function extractTriggerWords(words: unknown): string[] {
  if (!Array.isArray(words)) return []
  return [...new Set(words.map((word) => asString(word).trim()).filter(Boolean))]
}

async function versionFiles(
  version: OpenApiAigcVersion,
  sha: string,
  restricted: boolean,
  fetchFiles: (sha: string) => Promise<MarketModelFile[]>
): Promise<MarketModelFile[]> {
  const weights = Array.isArray(version.weight_files) ? version.weight_files : []
  const declared: MarketModelFile[] = []
  for (const weight of weights) {
    const path = asString(weight?.path_in_repo).trim()
    if (!path || !isSupportedWeightFile(path)) continue
    declared.push(toMarketFile(path, asCount(weight.size), weight.sha, weights.length === 1))
  }
  if (!declared.length) return fetchFiles(sha)
  if (!restricted && declared.every((file) => file.size && file.sha256))
    return sortMarketFiles(declared)

  // Different releases frequently reuse the same path. Only this tag can fill gaps.
  const files = await fetchFiles(sha)
  const byPath = new Map(files.map((file) => [file.id, file]))
  return sortMarketFiles(
    declared.flatMap((file) => {
      const exact = byPath.get(file.id)
      if (!exact) return []
      return [
        toMarketFile(file.id, exact.size || file.size, exact.sha256 || file.sha256, file.primary)
      ]
    })
  )
}

async function buildVersions(
  record: OpenApiModelRecord,
  revisions: RepoRevisionsData,
  fetchFiles: (sha: string) => Promise<MarketModelFile[]>,
  baseModel: string
): Promise<MarketModelVersion[]> {
  const aigcVersions = Array.isArray(record.versions) ? record.versions : []
  const tags = Array.isArray(revisions.RevisionMap?.Tags) ? revisions.RevisionMap.Tags : []
  const unmatched: MarketModelVersion[] = []

  if (aigcVersions.length) {
    const validTags = tags.filter(
      (entry): entry is RepoRevisionEntry & { Sha: string } =>
        typeof entry.Sha === 'string' && COMMIT_SHA_RE.test(entry.Sha)
    )
    const built: MarketModelVersion[] = []
    const usedShas = new Set<string>()
    for (const [index, version] of aigcVersions.entries()) {
      if (!isObject(version)) continue
      const versionName = asString(version.version_name).trim()
      const matches = validTags.filter(
        (tag) => versionName && (tag.ShowName === versionName || tag.Revision === versionName)
      )
      const matchedTag = new Set(matches.map((tag) => tag.Sha)).size === 1 ? matches[0] : undefined
      const sha = matchedTag?.Sha
      if (sha && usedShas.has(sha)) continue
      if (sha) usedShas.add(sha)

      const thumbnails = extractSampleThumbnails(version.sample_images)
      const triggerWords = extractTriggerWords(version.trigger_words)
      const changelog = cleanVersionDescription(version.version_description)
      const destination = sha ? built : unmatched
      destination.push({
        id: sha ?? `unmatched:${index}`,
        name: sha ? versionName : `${versionName || '未命名版本'}（暂无下载）`,
        ...(baseModel ? { baseModel } : {}),
        files: sha
          ? await versionFiles(version, sha, Boolean(record.gated || record.private), fetchFiles)
          : [],
        ...(thumbnails.length ? { thumbnails } : {}),
        ...(triggerWords.length ? { triggerWords } : {}),
        ...(changelog ? { changelog } : {}),
        createdAt:
          asString(version.created_at) ||
          formatUnixTimestamp(matchedTag?.CreatedAt, asString(record.last_modified))
      })
    }
    if (built.length) return [...built, ...unmatched]
  }

  const branches = revisions.RevisionMap?.Branches
  const defaultBranch = pickDefaultBranch(Array.isArray(branches) ? branches : [])
  return [
    {
      id: defaultBranch.sha,
      name: `${defaultBranch.revision} · ${defaultBranch.sha.slice(0, 8)}`,
      ...(baseModel ? { baseModel } : {}),
      files: await fetchFiles(defaultBranch.sha),
      createdAt: formatUnixTimestamp(defaultBranch.createdAt, asString(record.last_modified))
    },
    ...unmatched
  ]
}

export function createModelScopeProvider(origin = MODELSCOPE_ORIGIN): ModelMarketProvider {
  async function fetchRepoFiles(
    modelId: string,
    revision: string,
    ctx: ModelMarketContext
  ): Promise<MarketModelFile[]> {
    const encodedId = encodeRepoPath(modelId)
    const url = `${origin}/api/v1/models/${encodedId}/repo/files?Revision=${encodeURIComponent(revision)}&Recursive=True`
    const data = extractRepoApiData<RepoFilesData>(
      await ctx.http.getJson(url),
      '魔搭返回了无效的文件列表'
    )
    return extractRepoWeightFiles(data)
  }

  return {
    id: 'modelscope',
    name: '魔搭 ModelScope',
    homepage: origin,
    apiOrigins: [origin],
    capabilities: {
      types: [
        'llm',
        'checkpoint',
        'lora',
        'controlnet',
        'vae',
        'embedding',
        'upscaler',
        'tts',
        'other'
      ],
      baseModels: [],
      searchBy: ['name', 'author'],
      sorts: [
        { label: '综合推荐', value: 'default' },
        { label: '下载最多', value: 'downloads' },
        { label: '点赞最多', value: 'likes' },
        { label: '最近更新', value: 'last_modified' }
      ],
      apiKey: {
        label: '魔搭 Access Token',
        helpUrl: `${origin}/my/myaccesstoken`
      }
    },

    async search(query, ctx) {
      const targetLimit = Math.min(MAX_PAGE_SIZE, Math.max(1, query.limit))
      const hasTypeFilter = query.types.length > 0
      const sort = VALID_SORTS.has(query.sort) ? query.sort : 'default'
      const keyword = query.search.trim()
      const hintedSearch =
        !keyword && query.types.length === 1 ? TYPE_SEARCH_HINTS[query.types[0]] : undefined
      const fetchLimit = hasTypeFilter ? MAX_PAGE_SIZE : targetLimit
      const maxPages = hasTypeFilter ? MAX_TYPE_FILTER_PAGES : 1

      const collected = new Map<string, MarketModelSummary>()
      let pageNumber = parsePageNumber(query.cursor)
      let nextCursor: string | undefined
      let totalCount: number | undefined

      for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
        if (ctx.signal.aborted) {
          if (typeof ctx.signal.throwIfAborted === 'function') ctx.signal.throwIfAborted()
          throw new Error('平台请求已取消')
        }
        const url = new URL(`${origin}/openapi/v1/models`)
        url.searchParams.set('page_number', String(pageNumber))
        url.searchParams.set('page_size', String(fetchLimit))
        url.searchParams.set('sort', sort)
        if (keyword) {
          url.searchParams.set(query.searchBy === 'author' ? 'author' : 'search', keyword)
        } else if (hintedSearch) {
          url.searchParams.set('search', hintedSearch)
        }

        const data = extractOpenApiData<OpenApiListData>(
          await ctx.http.getJson(url.href),
          '魔搭返回了无效的模型列表'
        )
        if (!Array.isArray(data.models)) {
          throw new Error('魔搭返回了无效的模型列表')
        }
        const total =
          typeof data.total_count === 'number' && Number.isFinite(data.total_count)
            ? Math.max(0, data.total_count)
            : undefined
        if (!hasTypeFilter && total !== undefined) {
          totalCount = total
        }

        for (const raw of data.models) {
          const item = summarizeModel(normalizeModelRecord(raw), origin)
          if (!hasTypeFilter || query.types.includes(item.type)) {
            collected.set(item.id, item)
          }
        }

        const hasMore =
          data.models.length > 0 &&
          (total !== undefined ? pageNumber * fetchLimit < total : data.models.length >= fetchLimit)
        nextCursor = hasMore ? String(pageNumber + 1) : undefined
        if (!nextCursor || collected.size >= targetLimit) break
        pageNumber += 1
      }

      return {
        items: [...collected.values()],
        ...(nextCursor ? { nextCursor } : {}),
        ...(totalCount !== undefined ? { total: totalCount } : {})
      }
    },

    async getDetail(modelId, ctx): Promise<MarketModelItem> {
      const id = validateModelId(modelId)
      const encodedId = encodeRepoPath(id)
      const detailUrl = `${origin}/openapi/v1/models/${encodedId}`
      const revisionsUrl = `${origin}/api/v1/models/${encodedId}/revisions`

      const [detailPayload, revisionsResult] = await Promise.all([
        ctx.http.getJson(detailUrl),
        ctx.http.getJson(revisionsUrl).then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error })
        )
      ])

      const record = normalizeModelRecord(
        extractOpenApiData<unknown>(detailPayload, '魔搭返回了无效的模型详情')
      )
      if (record.id !== id) {
        throw new Error('魔搭返回的模型标识不匹配，请刷新重试')
      }

      const common = summarizeModel(record, origin)
      const readme = stripYamlFrontmatter(asString(record.readme))
      const fallbackDescription = asString(record.description).trim()
      const description = readme || fallbackDescription
      const descriptionFormat: 'markdown' | 'plain' | undefined = readme
        ? 'markdown'
        : fallbackDescription
          ? 'plain'
          : undefined

      const restricted = Boolean(record.gated || record.private)
      const allSampleThumbnails = [
        ...new Set(
          (Array.isArray(record.versions) ? record.versions : []).flatMap((version) =>
            extractSampleThumbnails(version?.sample_images)
          )
        )
      ].slice(0, 12)

      const detail = {
        ...common,
        thumbnails: allSampleThumbnails,
        description,
        ...(descriptionFormat ? { descriptionFormat } : {}),
        createdAt: asString(record.created_at)
      }

      try {
        if (!revisionsResult.ok) throw revisionsResult.error
        const revisionsData = extractRepoApiData<RepoRevisionsData>(
          revisionsResult.value,
          '魔搭返回了无效的模型版本信息'
        )
        const versions = await buildVersions(
          record,
          revisionsData,
          (sha) => fetchRepoFiles(id, sha, ctx),
          common.baseModel
        )
        return { ...detail, versions }
      } catch (error) {
        if (
          restricted &&
          !ctx.signal.aborted &&
          isObject(error) &&
          (error.status === 401 || error.status === 403)
        ) {
          return { ...detail, availability: GATED_AVAILABILITY_MESSAGE, versions: [] }
        }
        throw error
      }
    },

    async resolveDownload({ modelId, versionId, fileId }, ctx) {
      const id = validateModelId(modelId)
      if (!COMMIT_SHA_RE.test(versionId)) {
        throw new Error('模型修订版本无效')
      }
      const encodedFile = encodeRepoPath(fileId)
      const files = await fetchRepoFiles(id, versionId, ctx)
      const selected = files.find((file) => file.id === fileId)
      if (!selected) {
        throw new Error('当前版本没有此文件，请刷新模型详情')
      }
      const resolveUrl = `${origin}/models/${encodeRepoPath(id)}/resolve/${versionId}/${encodedFile}`
      return {
        url: await ctx.http.resolveDownload(resolveUrl),
        filename: selected.name.split('/').at(-1)!,
        size: selected.size
      }
    }
  }
}
