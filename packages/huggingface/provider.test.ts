import { describe, it, expect, vi } from 'vitest'
import type { ModelMarketContext, ModelMarketQuery } from '@syncshio/kano-plugin-sdk'
import plugin from './index'
const [hub, mirror] = plugin.modelMarkets!
const sha = 'a'.repeat(40),
  digest = 'b'.repeat(64)
const model = {
  id: 'author/example',
  sha,
  library_name: 'transformers',
  pipeline_tag: 'text-generation',
  siblings: [
    { rfilename: 'sub/量化 Q4.gguf', lfs: { sha256: digest, size: 888 } },
    { rfilename: 'full.safetensors', size: 999 },
    { rfilename: 'README.md' }
  ]
}
const query: ModelMarketQuery = {
  search: 'author',
  searchBy: 'author',
  types: [],
  baseModels: [],
  sort: 'likes',
  period: '',
  cursor: 'old cursor',
  limit: 20
}
type JsonPageFn = NonNullable<ModelMarketContext['http']['getJsonPage']>
function contextWith(getJsonPage: JsonPageFn, signal = new AbortController().signal) {
  const http = {
    getJsonPage,
    getJson: vi.fn().mockResolvedValue(model),
    resolveDownload: vi.fn().mockResolvedValue('https://cdn.example/signed')
  }
  return {
    api: {} as import('@syncshio/kano-plugin-sdk').PluginApi,
    signal,
    http
  }
}
describe('Hugging Face market', () => {
  it.each([hub, mirror])(
    'maps $name search, cursor, immutable files and exact download origin',
    async (p) => {
      const origin = p.homepage
      const pageResponse = {
        data: [model, { id: 'other/model' }],
        next: origin + '/api/models?cursor=next%20page'
      }
      const getJsonPage = vi.fn<JsonPageFn>().mockResolvedValue(pageResponse)
      const ctx = contextWith(getJsonPage)
      const { http } = ctx
      expect(p.apiOrigins).toEqual([origin])
      expect(await p.search(query, ctx)).toMatchObject({
        items: [
          { id: model.id, type: 'llm' },
          { id: 'other/model', type: 'other' }
        ],
        nextCursor: 'next page'
      })
      const url = new URL(getJsonPage.mock.calls[0][0])
      expect(Object.fromEntries(url.searchParams)).toMatchObject({
        author: 'author',
        cursor: 'old cursor',
        sort: 'likes',
        limit: '20'
      })
      const version = (await p.getDetail(model.id, ctx)).versions[0]
      expect(version.files.map((f) => f.id)).toEqual(['sub/量化 Q4.gguf', 'full.safetensors'])
      expect(version.files[0]).toMatchObject({ size: 888, sha256: digest, format: 'GGUF' })
      const selected = { modelId: model.id, versionId: version.id, fileId: version.files[0].id }
      expect(await p.resolveDownload(selected, ctx)).toEqual({
        filename: '量化 Q4.gguf',
        url: 'https://cdn.example/signed',
        size: 888
      })
      expect(http.getJson).toHaveBeenLastCalledWith(
        origin + '/api/models/author/example/revision/' + sha + '?blobs=true'
      )
      expect(http.resolveDownload).toHaveBeenCalledWith(
        origin +
          '/author/example/resolve/' +
          sha +
          '/sub/' +
          encodeURIComponent('量化 Q4.gguf') +
          '?download=true'
      )
      await expect(p.resolveDownload({ ...selected, fileId: 'absent.gguf' }, ctx)).rejects.toThrow(
        '没有此文件'
      )
      await expect(p.resolveDownload({ ...selected, versionId: 'main' }, ctx)).rejects.toThrow(
        '版本无效'
      )
      http.getJson.mockResolvedValue({ ...model, siblings: [{ rfilename: '../outside.gguf' }] })
      await expect(p.getDetail(model.id, ctx)).rejects.toThrow('路径无效')
    }
  )
  it('accepts upstream huggingface.co Link cursors on HF Mirror while rejecting untrusted origins', async () => {
    expect(hub.id).not.toBe(mirror.id)
    const mirrorNext = await mirror.search(
      query,
      contextWith(
        vi.fn<JsonPageFn>().mockResolvedValue({
          data: [model],
          next: hub.homepage + '/api/models?limit=20&cursor=mirror%20page%202'
        })
      )
    )
    expect(mirrorNext.nextCursor).toBe('mirror page 2')

    const untrustedOnMirror = await mirror.search(
      query,
      contextWith(
        vi.fn<JsonPageFn>().mockResolvedValue({
          data: [model],
          next: 'https://evil.example.com/api/models?cursor=bad'
        })
      )
    )
    expect(untrustedOnMirror.nextCursor).toBeUndefined()

    const mirrorLinkOnHub = await hub.search(
      query,
      contextWith(
        vi.fn<JsonPageFn>().mockResolvedValue({
          data: [model],
          next: mirror.homepage + '/api/models?cursor=wrong'
        })
      )
    )
    expect(mirrorLinkOnHub.nextCursor).toBeUndefined()

    const malformed = await mirror.search(
      query,
      contextWith(vi.fn<JsonPageFn>().mockResolvedValue({ data: [model], next: 'https://[::1' }))
    )
    expect(malformed.items).toHaveLength(1)
    expect(malformed.nextCursor).toBeUndefined()
  })
  it('pushes down filter=lora for single LoRA selection without clobbering tag search', async () => {
    const loraModel = { id: 'author/flux-lora', tags: ['lora', 'flux'] }
    const getJsonPage = vi.fn<JsonPageFn>().mockResolvedValue({
      data: [loraModel],
      next: undefined
    })
    const result = await mirror.search(
      { ...query, search: 'flux', searchBy: 'tag', types: ['lora'], cursor: undefined, limit: 24 },
      contextWith(getJsonPage)
    )
    expect(result.items).toMatchObject([{ id: 'author/flux-lora', type: 'lora' }])
    const url = new URL(getJsonPage.mock.calls[0][0])
    expect(url.searchParams.get('limit')).toBe('24')
    expect(url.searchParams.getAll('filter')).toEqual(['flux', 'lora'])

    getJsonPage.mockClear()
    await mirror.search(
      { ...query, search: 'LoRA', searchBy: 'tag', types: ['lora'], cursor: undefined, limit: 24 },
      contextWith(getJsonPage)
    )
    const dedupUrl = new URL(getJsonPage.mock.calls[0][0])
    expect(dedupUrl.searchParams.getAll('filter')).toEqual(['LoRA'])
  })
  it('widens upstream limit and backfills up to 3 pages for client-filtered types without losing items', async () => {
    const ckpt = (index: number) => ({
      id: `author/ckpt-${index}`,
      pipeline_tag: 'text-to-image'
    })
    const other = (index: number) => ({ id: `author/other-${index}` })
    const getJsonPage = vi
      .fn<JsonPageFn>()
      .mockResolvedValueOnce({
        data: [other(1), ckpt(1)],
        next: hub.homepage + '/api/models?cursor=p2'
      })
      .mockResolvedValueOnce({
        data: [other(2), ckpt(2), ckpt(3)],
        next: hub.homepage + '/api/models?cursor=p3'
      })
      .mockResolvedValueOnce({
        data: [ckpt(4)],
        next: hub.homepage + '/api/models?cursor=p4'
      })
    const result = await mirror.search(
      { ...query, search: '', types: ['checkpoint'], cursor: undefined, limit: 2 },
      contextWith(getJsonPage)
    )
    expect(getJsonPage).toHaveBeenCalledTimes(2)
    expect(new URL(getJsonPage.mock.calls[0][0]).searchParams.get('limit')).toBe('100')
    expect(new URL(getJsonPage.mock.calls[1][0]).searchParams.get('cursor')).toBe('p2')
    expect(result).toMatchObject({
      items: [{ id: 'author/ckpt-1' }, { id: 'author/ckpt-2' }, { id: 'author/ckpt-3' }],
      nextCursor: 'p3'
    })

    const cappedFetch = vi
      .fn<JsonPageFn>()
      .mockResolvedValueOnce({ data: [other(1)], next: hub.homepage + '/api/models?cursor=c2' })
      .mockResolvedValueOnce({ data: [other(2)], next: hub.homepage + '/api/models?cursor=c3' })
      .mockResolvedValueOnce({ data: [other(3)], next: hub.homepage + '/api/models?cursor=c4' })
      .mockResolvedValueOnce({ data: [ckpt(9)], next: undefined })
    const capped = await mirror.search(
      { ...query, search: '', types: ['checkpoint'], cursor: undefined, limit: 24 },
      contextWith(cappedFetch)
    )
    expect(cappedFetch).toHaveBeenCalledTimes(3)
    expect(capped).toEqual({ items: [], nextCursor: 'c4' })

    const repeated = vi.fn<JsonPageFn>().mockResolvedValue({
      data: [other(1)],
      next: hub.homepage + '/api/models?cursor=same'
    })
    const stopped = await mirror.search(
      { ...query, search: '', types: ['checkpoint'], cursor: 'same', limit: 24 },
      contextWith(repeated)
    )
    expect(repeated).toHaveBeenCalledTimes(1)
    expect(stopped).toEqual({ items: [], nextCursor: undefined })
  })
})
