import type {
  MarketModelFile,
  MarketModelItem,
  MarketModelSummary,
  ModelMarketContext,
  ModelMarketProvider,
  ModelType
} from '@syncshio/kano-plugin-sdk'

interface HubRepo {
  id: string
  author?: string
  sha?: string
  tags?: string[]
  siblings?: { rfilename: string; size?: number; lfs?: { sha256?: string; size?: number } }[]
  pipeline_tag?: string
  library_name?: string
  likes?: number
  downloads?: number
  createdAt?: string
  lastModified?: string
  cardData?: { base_model?: string | string[]; model_description?: string }
}
function repo(value: unknown): HubRepo {
  if (
    !value ||
    typeof value !== 'object' ||
    !('id' in value) ||
    typeof value.id !== 'string' ||
    !/^[\w.-]+(?:\/[\w.-]+)?$/.test(value.id) ||
    value.id.split('/').some((p) => p === '.' || p === '..')
  )
    throw new Error('Hugging Face 返回了无效的仓库标识')
  return value as HubRepo
}
function filePath(path: string) {
  if (!path || path.includes('\\') || path.split('/').some((p) => !p || p === '.' || p === '..'))
    throw new Error('模型仓库文件路径无效')
  return path.split('/').map(encodeURIComponent).join('/')
}
function summary(r: HubRepo, origin: string): MarketModelSummary {
  const tags = Array.isArray(r.tags) ? r.tags.filter((s) => typeof s === 'string') : []
  const base = r.cardData?.base_model
  const type: ModelType =
    tags.includes('lora') || r.library_name === 'peft'
      ? 'lora'
      : r.library_name === 'diffusers' ||
          ['text-to-image', 'image-to-image', 'text-to-video', 'image-to-video'].includes(
            r.pipeline_tag || ''
          )
        ? 'checkpoint'
        : tags.includes('gguf') ||
            ['text-generation', 'image-text-to-text', 'text2text-generation'].includes(
              r.pipeline_tag || ''
            )
          ? 'llm'
          : 'other'
  return {
    id: r.id,
    name: r.id.split('/').at(-1)!,
    author: r.author || (r.id.includes('/') ? r.id.split('/')[0] : ''),
    type,
    baseModel: Array.isArray(base) ? base.join(', ') : base || '',
    tags,
    thumbnails: [],
    downloadCount: r.downloads || 0,
    rating: 0,
    updatedAt: r.lastModified || '',
    pageUrl: origin + '/' + filePath(r.id)
  }
}
const HF_COMPANION_FILES = new Set([
  'config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'generation_config.json',
  'special_tokens_map.json',
  'preprocessor_config.json',
  'chat_template.jinja',
  'model_index.json'
])

const HF_SHARD_RE = /^(.+)-(\d{5})-of-(\d{5})\.(gguf|safetensors)$/i

function isSupportedHubFile(filename: string): boolean {
  if (/\.(gguf|safetensors)$/i.test(filename)) return true
  if (/\.(safetensors|gguf)\.index\.json$/i.test(filename)) return true
  const base = filename.split('/').at(-1)?.toLowerCase() || ''
  return HF_COMPANION_FILES.has(base)
}

function classifyHubFile(filename: string): {
  format: string
  metadata?: Record<string, unknown>
} {
  const lower = filename.toLowerCase()
  const base = lower.split('/').at(-1) || ''
  const metadata: Record<string, unknown> = {}
  const shardMatch = HF_SHARD_RE.exec(filename)
  if (shardMatch) {
    metadata.shardGroup = shardMatch[1]
    metadata.shardIndex = Number(shardMatch[2])
    metadata.shardTotal = Number(shardMatch[3])
  }
  if (/mmproj/i.test(base)) {
    metadata.role = 'mmproj'
  } else if (base.endsWith('.index.json')) {
    metadata.role = 'index'
  } else if (HF_COMPANION_FILES.has(base)) {
    metadata.role = 'config'
  }
  const format = /\.gguf$/i.test(filename)
    ? 'GGUF'
    : /\.safetensors$/i.test(filename)
      ? 'Safetensors'
      : base.endsWith('.index.json')
        ? '分片索引'
        : '配置文件'
  return {
    format,
    ...(Object.keys(metadata).length ? { metadata } : {})
  }
}

function stripYamlFrontmatter(markdown: string): string {
  return markdown.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim()
}

const MAX_TYPE_FILTER_PAGES = 3

function parseNextCursor(
  nextLink: string | undefined,
  requestUrl: URL,
  allowedOrigins: ReadonlySet<string>
): string | undefined {
  if (!nextLink) return undefined
  try {
    const next = new URL(nextLink, requestUrl)
    if (
      next.protocol !== 'https:' ||
      !allowedOrigins.has(next.origin) ||
      next.pathname !== requestUrl.pathname
    ) {
      return undefined
    }
    return next.searchParams.get('cursor') || undefined
  } catch {
    return undefined
  }
}

export function createHubProvider(
  id: string,
  name: string,
  origin: string,
  options?: { linkOrigins?: string[] }
): ModelMarketProvider {
  const allowedLinkOrigins = new Set([origin, ...(options?.linkOrigins || [])])
  async function detail(
    modelId: string,
    ctx: ModelMarketContext,
    revision?: string
  ): Promise<MarketModelItem> {
    const model = repo({ id: modelId })
    if (revision && !/^[\da-f]{40,64}$/i.test(revision)) throw new Error('模型修订版本无效')
    const url =
      origin +
      '/api/models/' +
      filePath(model.id) +
      (revision ? '/revision/' + revision : '') +
      '?blobs=true'
    const r = repo(await ctx.http.getJson(url))
    if (
      r.id !== modelId ||
      !r.sha ||
      !/^[\da-f]{40,64}$/i.test(r.sha) ||
      (revision && r.sha !== revision)
    )
      throw new Error('仓库版本已变更，请刷新详情')
    const common = summary(r, origin)
    const siblings = r.siblings || []
    const files: MarketModelFile[] = siblings
      .filter((f) => typeof f.rfilename === 'string' && isSupportedHubFile(f.rfilename))
      .map((f) => {
        filePath(f.rfilename)
        const { format, metadata } = classifyHubFile(f.rfilename)
        return {
          id: f.rfilename,
          name: f.rfilename,
          format,
          size: f.lfs?.size || f.size || 0,
          sha256: f.lfs?.sha256,
          downloadable: true,
          ...(metadata ? { metadata } : {})
        }
      })
    let description = r.cardData?.model_description || ''
    let descriptionFormat: 'plain' | 'markdown' | undefined = description ? 'markdown' : undefined
    if (!revision && typeof ctx.http.getText === 'function') {
      const readme = siblings.find(
        (f) => typeof f.rfilename === 'string' && /^readme\.md$/i.test(f.rfilename)
      )
      if (readme) {
        try {
          const readmeUrl =
            origin + '/' + filePath(model.id) + '/raw/' + r.sha + '/' + filePath(readme.rfilename)
          const rawReadme = await ctx.http.getText(readmeUrl)
          const cleaned = stripYamlFrontmatter(rawReadme)
          if (cleaned) {
            description = cleaned
            descriptionFormat = 'markdown'
          }
        } catch {
          // Keep cardData fallback if README cannot be fetched.
        }
      }
    }
    return {
      ...common,
      description,
      ...(descriptionFormat ? { descriptionFormat } : {}),
      createdAt: r.createdAt || '',
      versions: [
        {
          id: r.sha,
          name: r.sha.slice(0, 12),
          baseModel: common.baseModel,
          files,
          createdAt: common.updatedAt
        }
      ]
    }
  }
  return {
    id,
    name,
    homepage: origin,
    apiOrigins: [origin],
    capabilities: {
      types: ['llm', 'checkpoint', 'lora', 'other'],
      baseModels: [],
      searchBy: ['name', 'author', 'tag'],
      sorts: [
        { label: '下载最多', value: 'downloads' },
        { label: '最近更新', value: 'lastModified' },
        { label: '点赞最多', value: 'likes' }
      ],
      apiKey: { label: name + ' Token', helpUrl: 'https://huggingface.co/settings/tokens' }
    },
    async search(query, ctx) {
      const targetLimit = Math.min(100, Math.max(1, query.limit))
      const hasTypeFilter = query.types.length > 0
      const pushDownLora = query.types.length === 1 && query.types[0] === 'lora'
      const fetchLimit = !hasTypeFilter || pushDownLora ? targetLimit : 100
      const maxPages = hasTypeFilter ? MAX_TYPE_FILTER_PAGES : 1
      const sort = ['downloads', 'lastModified', 'likes'].includes(query.sort)
        ? query.sort
        : 'downloads'
      const keyword = query.search.trim()
      const buildUrl = (cursor?: string) => {
        const url = new URL(origin + '/api/models')
        url.searchParams.set('limit', String(fetchLimit))
        url.searchParams.set('sort', sort)
        url.searchParams.set('direction', '-1')
        for (const field of [
          'author',
          'downloads',
          'lastModified',
          'library_name',
          'pipeline_tag',
          'tags'
        ])
          url.searchParams.append('expand', field)
        if (cursor) url.searchParams.set('cursor', cursor)
        if (keyword) {
          url.searchParams.append(
            { name: 'search', author: 'author', tag: 'filter' }[query.searchBy],
            keyword
          )
        }
        if (pushDownLora && !(query.searchBy === 'tag' && keyword.toLowerCase() === 'lora')) {
          url.searchParams.append('filter', 'lora')
        }
        return url
      }
      const collected = new Map<string, MarketModelSummary>()
      let cursor = query.cursor
      let nextCursor: string | undefined
      for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
        if (ctx.signal.aborted) {
          if (typeof ctx.signal.throwIfAborted === 'function') ctx.signal.throwIfAborted()
          throw new Error('平台请求已取消')
        }
        const url = buildUrl(cursor)
        const page = ctx.http.getJsonPage
          ? await ctx.http.getJsonPage(url.href)
          : { data: await ctx.http.getJson(url.href), next: undefined }
        if (!Array.isArray(page.data)) throw new Error('Hugging Face 返回了无效的模型列表')
        for (const raw of page.data) {
          const item = summary(repo(raw), origin)
          if (!hasTypeFilter || query.types.includes(item.type)) {
            collected.set(item.id, item)
          }
        }
        const candidate = parseNextCursor(page.next, url, allowedLinkOrigins)
        nextCursor = candidate && candidate !== cursor ? candidate : undefined
        if (!nextCursor || collected.size >= targetLimit) break
        cursor = nextCursor
      }
      return { items: [...collected.values()], nextCursor }
    },
    getDetail: detail,
    async resolveDownload({ modelId, versionId, fileId }, ctx) {
      const item = await detail(modelId, ctx, versionId)
      const file = item.versions[0].files.find((f) => f.id === fileId)
      if (!file) throw new Error('当前版本没有此文件，请刷新模型详情')
      const url =
        origin +
        '/' +
        filePath(modelId) +
        '/resolve/' +
        versionId +
        '/' +
        filePath(file.id) +
        '?download=true'
      return {
        url: await ctx.http.resolveDownload(url),
        filename: file.name.split('/').at(-1)!,
        size: file.size
      }
    }
  }
}
