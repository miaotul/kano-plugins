import { describe, expect, it, vi } from 'vitest'
import type { ModelMarketContext, ModelMarketQuery, PluginApi } from '@syncshio/kano-plugin-sdk'
import plugin from './index'
import {
  MODELSCOPE_ORIGIN,
  classifyModelScopeType,
  cleanVersionDescription,
  formatArchitecture
} from './provider'

const [provider] = plugin.modelMarkets!
const masterSha = 'a'.repeat(40)
const tagSha1 = 'b'.repeat(40)
const tagSha2 = 'c'.repeat(40)
const digest1 = '1'.repeat(64)
const digest2 = '2'.repeat(64)

const baseQuery: ModelMarketQuery = {
  search: '',
  searchBy: 'name',
  types: [],
  baseModels: [],
  sort: 'default',
  period: '',
  limit: 24
}

function createContext(
  getJson: (url: string) => Promise<unknown>,
  signal = new AbortController().signal
): {
  ctx: ModelMarketContext
  getJson: ReturnType<typeof vi.fn>
  resolveDownload: ReturnType<typeof vi.fn>
} {
  const mockedGetJson = vi.fn(getJson)
  const resolveDownload = vi.fn().mockResolvedValue('https://cdn-lfs-cn-1.modelscope.cn/signed')
  return {
    getJson: mockedGetJson,
    resolveDownload,
    ctx: {
      api: {} as PluginApi,
      signal,
      http: {
        getJson: mockedGetJson,
        resolveDownload
      }
    }
  }
}

describe('ModelScope market provider', () => {
  it('maps search parameters, pagination, tag cleanup, and total count accurately', async () => {
    const { ctx, getJson } = createContext(async () => ({
      success: true,
      data: {
        total_count: 120,
        page_number: 2,
        page_size: 24,
        models: [
          {
            id: 'unsloth/Qwen4-35B-A3B-GGUF',
            display_name: 'Qwen4-35B-A3B-GGUF',
            downloads: 4642120,
            likes: 675,
            tasks: ['image-text-to-text'],
            last_modified: '2026-12-29T16:16:42Z',
            tags: [
              'license:apache-2.0',
              'library:gguf',
              'custom_tag:unsloth',
              'custom_tag:GGUF',
              'deploy:swingdeploy'
            ]
          },
          {
            id: 'Tongyi-MAI/Z-Image-Turbo',
            display_name: '造相-Z-Image-Turbo',
            downloads: 996290,
            likes: 2874,
            tasks: ['text-to-image-synthesis'],
            last_modified: '2026-01-31T01:49:15Z',
            tags: ['library:diffusers', 'task:text-to-image-synthesis']
          }
        ]
      }
    }))

    expect(provider.id).toBe('modelscope')
    expect(provider.homepage).toBe(MODELSCOPE_ORIGIN)
    expect(provider.apiOrigins).toEqual([MODELSCOPE_ORIGIN])

    const result = await provider.search(
      {
        ...baseQuery,
        search: 'Qwen',
        searchBy: 'author',
        sort: 'downloads',
        cursor: '2',
        limit: 80
      },
      ctx
    )

    const url = new URL(getJson.mock.calls[0][0])
    expect(url.origin + url.pathname).toBe('https://modelscope.cn/openapi/v1/models')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      page_number: '2',
      page_size: '50',
      sort: 'downloads',
      author: 'Qwen'
    })
    expect(result).toEqual({
      items: [
        {
          id: 'unsloth/Qwen4-35B-A3B-GGUF',
          name: 'Qwen4-35B-A3B-GGUF',
          author: 'unsloth',
          type: 'llm',
          baseModel: '',
          tags: ['apache-2.0', 'gguf', 'unsloth'],
          thumbnails: [],
          downloadCount: 4642120,
          rating: 0,
          updatedAt: '2026-12-29T16:16:42Z',
          pageUrl: 'https://modelscope.cn/models/unsloth/Qwen4-35B-A3B-GGUF'
        },
        {
          id: 'Tongyi-MAI/Z-Image-Turbo',
          name: '造相-Z-Image-Turbo',
          author: 'Tongyi-MAI',
          type: 'checkpoint',
          baseModel: '',
          tags: ['diffusers', 'text-to-image-synthesis'],
          thumbnails: [],
          downloadCount: 996290,
          rating: 0,
          updatedAt: '2026-01-31T01:49:15Z',
          pageUrl: 'https://modelscope.cn/models/Tongyi-MAI/Z-Image-Turbo'
        }
      ],
      nextCursor: '3',
      total: 120
    })
  })

  it('stops pagination on the last page and rejects malformed envelopes', async () => {
    const { ctx } = createContext(async () => ({
      success: true,
      data: {
        total_count: 1,
        page_number: 1,
        page_size: 24,
        models: [{ id: 'Qwen/Qwen2.5-0.5B-Instruct', tasks: ['text-generation'], tags: [] }]
      }
    }))
    const page = await provider.search(baseQuery, ctx)
    expect(page.nextCursor).toBeUndefined()
    expect(page.total).toBe(1)

    const { ctx: errorCtx } = createContext(async () => ({
      success: false,
      message: 'rate limited'
    }))
    await expect(provider.search(baseQuery, errorCtx)).rejects.toThrow('rate limited')
  })

  it('pushes down narrow type search hints and backfills up to 3 pages for type filters', async () => {
    const { ctx, getJson } = createContext(async (url) => {
      const page = Number(new URL(url).searchParams.get('page_number'))
      if (page === 1) {
        return {
          success: true,
          data: {
            total_count: 200,
            models: [
              { id: 'org/other-model', tasks: ['automatic-speech-recognition'], tags: [] },
              { id: 'org/flux-lora-1', tasks: ['text-to-image-synthesis'], tags: ['library:lora'] }
            ]
          }
        }
      }
      return {
        success: true,
        data: {
          total_count: 200,
          models: [
            { id: 'org/flux-lora-2', tasks: ['text-to-image-synthesis'], tags: ['custom_tag:LoRA'] }
          ]
        }
      }
    })

    const res = await provider.search({ ...baseQuery, types: ['lora'], limit: 2 }, ctx)
    expect(getJson).toHaveBeenCalledTimes(2)
    const firstUrl = new URL(getJson.mock.calls[0][0])
    expect(firstUrl.searchParams.get('search')).toBe('lora')
    expect(firstUrl.searchParams.get('page_size')).toBe('50')
    expect(res.items.map((item) => item.id)).toEqual(['org/flux-lora-1', 'org/flux-lora-2'])
    expect(res.nextCursor).toBe('3')
    expect(res.total).toBeUndefined()

    const { ctx: capCtx, getJson: capGetJson } = createContext(async () => ({
      success: true,
      data: {
        total_count: 500,
        models: [{ id: 'org/asr', tasks: ['automatic-speech-recognition'], tags: [] }]
      }
    }))
    const capped = await provider.search({ ...baseQuery, types: ['checkpoint'], limit: 24 }, capCtx)
    expect(capGetJson).toHaveBeenCalledTimes(3)
    expect(capped).toEqual({ items: [], nextCursor: '4' })
  })

  it('classifies model types across LLM, AIGC, diffusion, audio, and embedding repos', () => {
    expect(classifyModelScopeType({ id: 'a/b', aigc_type: 'LoRA' })).toBe('lora')
    expect(classifyModelScopeType({ id: 'a/b', aigc_type: 'Checkpoint' })).toBe('checkpoint')
    expect(classifyModelScopeType({ id: 'a/b', tags: ['library:gguf'] })).toBe('llm')
    expect(classifyModelScopeType({ id: 'a/b', tasks: ['text-to-speech'] })).toBe('tts')
    expect(classifyModelScopeType({ id: 'a/b', tasks: ['sentence-embedding'] })).toBe('embedding')
    expect(classifyModelScopeType({ id: 'PAI/Z-Image-Controlnet-Union' })).toBe('controlnet')
    expect(classifyModelScopeType({ id: 'alex191/qwen_image_vae_bf16.safetensors' })).toBe('vae')
    expect(classifyModelScopeType({ id: 'a/b', tags: ['custom_tag:latent-upscaler'] })).toBe(
      'upscaler'
    )
    expect(
      classifyModelScopeType({ id: 'Comfy-Org/z_image_turbo', tags: ['custom_tag:comfyui'] })
    ).toBe('checkpoint')
    expect(
      classifyModelScopeType({ id: 'iic/speech_vad', tasks: ['voice-activity-detection'] })
    ).toBe('other')
  })

  it('loads standard repo detail with sharded weights, mmproj metadata, and clean README', async () => {
    const { ctx, getJson, resolveDownload } = createContext(async (url) => {
      if (url === 'https://modelscope.cn/openapi/v1/models/unsloth/Qwen4-35B-A3B-GGUF') {
        return {
          success: true,
          data: {
            id: 'unsloth/Qwen4-35B-A3B-GGUF',
            display_name: 'Qwen4-35B-A3B-GGUF',
            owner: 'unsloth',
            downloads: 1234,
            created_at: '2026-12-04T02:21:44Z',
            last_modified: '2026-12-29T16:16:42Z',
            tasks: ['image-text-to-text'],
            tags: ['library:gguf'],
            readme: '---\nlicense: apache-2.0\n---\n# Qwen4 GGUF\nUsage guide'
          }
        }
      }
      if (url === 'https://modelscope.cn/api/v1/models/unsloth/Qwen4-35B-A3B-GGUF/revisions') {
        return {
          Code: 200,
          Success: true,
          Data: {
            RevisionMap: {
              Branches: [
                { Revision: 'pr/bot/123', Sha: tagSha1, CreatedAt: 1790000000 },
                { Revision: 'master', Sha: masterSha, CreatedAt: 1798560996 }
              ],
              Tags: []
            }
          }
        }
      }
      if (
        url ===
        `https://modelscope.cn/api/v1/models/unsloth/Qwen4-35B-A3B-GGUF/repo/files?Revision=${masterSha}&Recursive=True`
      ) {
        return {
          Code: 200,
          Success: true,
          Data: {
            Files: [
              { Path: 'Q4_K_M', Name: 'Q4_K_M', Type: 'tree', Size: 0 },
              { Path: 'README.md', Name: 'README.md', Type: 'blob', Size: 100 },
              { Path: 'config.json', Name: 'config.json', Type: 'blob', Size: 500 },
              { Path: 'training_args.bin', Name: 'training_args.bin', Type: 'blob', Size: 200 },
              {
                Path: 'Q4_K_M/model-00001-of-00002.gguf',
                Name: 'model-00001-of-00002.gguf',
                Type: 'blob',
                Size: 5000,
                Sha256: digest1
              },
              {
                Path: 'mmproj-F16.gguf',
                Name: 'mmproj-F16.gguf',
                Type: 'blob',
                Size: 1200,
                Sha256: digest2
              }
            ]
          }
        }
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const detail = await provider.getDetail('unsloth/Qwen4-35B-A3B-GGUF', ctx)
    expect(detail.description).toBe('# Qwen4 GGUF\nUsage guide')
    expect(detail.descriptionFormat).toBe('markdown')
    expect(detail.versions).toHaveLength(1)
    expect(detail.versions[0].id).toBe(masterSha)
    expect(detail.versions[0].name).toBe(`master · ${masterSha.slice(0, 8)}`)
    expect(detail.versions[0].files).toEqual([
      {
        id: 'mmproj-F16.gguf',
        name: 'mmproj-F16.gguf',
        format: 'GGUF',
        size: 1200,
        downloadable: true,
        sha256: digest2,
        metadata: { role: 'mmproj' }
      },
      {
        id: 'Q4_K_M/model-00001-of-00002.gguf',
        name: 'Q4_K_M/model-00001-of-00002.gguf',
        format: 'GGUF',
        size: 5000,
        downloadable: true,
        sha256: digest1,
        metadata: { shardGroup: 'Q4_K_M/model', shardIndex: 1, shardTotal: 2 }
      }
    ])

    const resolved = await provider.resolveDownload(
      {
        modelId: 'unsloth/Qwen4-35B-A3B-GGUF',
        versionId: masterSha,
        fileId: 'Q4_K_M/model-00001-of-00002.gguf'
      },
      ctx
    )
    expect(resolved).toEqual({
      url: 'https://cdn-lfs-cn-1.modelscope.cn/signed',
      filename: 'model-00001-of-00002.gguf',
      size: 5000
    })
    expect(resolveDownload).toHaveBeenCalledWith(
      `https://modelscope.cn/models/unsloth/Qwen4-35B-A3B-GGUF/resolve/${masterSha}/Q4_K_M/model-00001-of-00002.gguf`
    )

    await expect(
      provider.resolveDownload(
        { modelId: 'unsloth/Qwen4-35B-A3B-GGUF', versionId: 'master', fileId: 'mmproj-F16.gguf' },
        ctx
      )
    ).rejects.toThrow('修订版本无效')
    await expect(
      provider.resolveDownload(
        { modelId: 'unsloth/Qwen4-35B-A3B-GGUF', versionId: masterSha, fileId: 'missing.gguf' },
        ctx
      )
    ).rejects.toThrow('没有此文件')
    await expect(
      provider.resolveDownload(
        { modelId: 'unsloth/Qwen4-35B-A3B-GGUF', versionId: masterSha, fileId: '../escape.gguf' },
        ctx
      )
    ).rejects.toThrow('路径无效')
    expect(getJson).toHaveBeenCalled()
  })

  it('maps multi-version AIGC models with thumbnails, trigger words, tag SHAs, and cleaned editor descriptions', async () => {
    const { ctx } = createContext(async (url) => {
      if (url === 'https://modelscope.cn/openapi/v1/models/artist/flux-style-lora') {
        return {
          success: true,
          data: {
            id: 'artist/flux-style-lora',
            display_name: '水墨风格 LoRA',
            owner: 'artist',
            aigc_type: 'LoRA',
            base_model_architecture_type: 'FLUX_1',
            base_model_architecture_subtype: 'FLUX1_DEV',
            downloads: 888,
            created_at: '2026-07-01T00:00:00Z',
            last_modified: '2026-07-21T06:15:24Z',
            tasks: ['text-to-image-synthesis'],
            tags: ['library:lora'],
            versions: [
              {
                version_name: 'v2.0',
                created_at: '2026-07-21T06:12:39Z',
                trigger_words: ['ink_style', '  ', 'ink_style'],
                version_description:
                  '["root",{},["p",{},["span",{"data-type":"text"},["span",{"data-type":"leaf"},"优化细节"]]]]',
                sample_images: [
                  { url: 'https://resources.modelscope.cn/cover-images/v2.png' },
                  { url: 'http://insecure.example/skip.png' }
                ],
                weight_files: [
                  { path_in_repo: 'style_v2.safetensors', sha: digest2, size: 234680576 }
                ]
              },
              {
                version_name: 'v1.0',
                created_at: '2026-07-01T01:00:00Z',
                trigger_words: [''],
                version_description:
                  '["root",{},["p",{},["span",{"data-type":"text"},["span",{"data-type":"leaf"},""]]]]',
                sample_images: [{ url: 'https://resources.modelscope.cn/cover-images/v1.png' }],
                weight_files: [
                  { path_in_repo: 'style_v1.safetensors', sha: digest1, size: 234680000 }
                ]
              }
            ]
          }
        }
      }
      if (url === 'https://modelscope.cn/api/v1/models/artist/flux-style-lora/revisions') {
        return {
          Code: 200,
          Success: true,
          Data: {
            RevisionMap: {
              Branches: [{ Revision: 'master', Sha: masterSha, CreatedAt: 1784614468 }],
              Tags: [
                { Revision: '20260721', Sha: tagSha2, ShowName: 'v2.0', CreatedAt: 1784614403 },
                { Revision: '20260701', Sha: tagSha1, ShowName: 'v1.0', CreatedAt: 1782867600 }
              ]
            }
          }
        }
      }
      if (url.includes('/repo/files')) {
        return {
          Code: 200,
          Success: true,
          Data: {
            Files: [
              { Path: 'style_v2.safetensors', Type: 'blob', Size: 234680576, Sha256: digest2 },
              { Path: 'style_v1.safetensors', Type: 'blob', Size: 234680000, Sha256: digest1 }
            ]
          }
        }
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const detail = await provider.getDetail('artist/flux-style-lora', ctx)
    expect(detail.type).toBe('lora')
    expect(detail.baseModel).toBe('FLUX.1 Dev')
    expect(detail.thumbnails).toEqual([
      'https://resources.modelscope.cn/cover-images/v2.png',
      'https://resources.modelscope.cn/cover-images/v1.png'
    ])
    expect(detail.versions).toEqual([
      {
        id: tagSha2,
        name: 'v2.0',
        baseModel: 'FLUX.1 Dev',
        files: [
          {
            id: 'style_v2.safetensors',
            name: 'style_v2.safetensors',
            format: 'Safetensors',
            size: 234680576,
            downloadable: true,
            primary: true,
            sha256: digest2
          }
        ],
        thumbnails: ['https://resources.modelscope.cn/cover-images/v2.png'],
        triggerWords: ['ink_style'],
        changelog: '优化细节',
        createdAt: '2026-07-21T06:12:39Z'
      },
      {
        id: tagSha1,
        name: 'v1.0',
        baseModel: 'FLUX.1 Dev',
        files: [
          {
            id: 'style_v1.safetensors',
            name: 'style_v1.safetensors',
            format: 'Safetensors',
            size: 234680000,
            downloadable: true,
            primary: true,
            sha256: digest1
          }
        ],
        thumbnails: ['https://resources.modelscope.cn/cover-images/v1.png'],
        createdAt: '2026-07-01T01:00:00Z'
      }
    ])
  })

  it('fills missing metadata and file lists from the exact release, even for reused paths', async () => {
    const id = 'artist/releases'
    const path = 'style.safetensors'
    const { ctx, getJson, resolveDownload } = createContext(async (url) => {
      if (url.includes('/openapi/'))
        return {
          data: {
            id,
            versions: [
              { version_name: 'old', weight_files: [{ path_in_repo: path }] },
              { version_name: 'new' }
            ]
          }
        }
      if (url.endsWith('/revisions'))
        return {
          Data: {
            RevisionMap: {
              Branches: [{ Revision: 'master', Sha: masterSha }],
              Tags: [
                { Revision: 'old', Sha: tagSha1 },
                { Revision: 'new', Sha: tagSha2 }
              ]
            }
          }
        }
      const revision = new URL(url).searchParams.get('Revision')
      const old = revision === tagSha1
      return {
        Data: {
          Files: [
            { Path: path, Type: 'blob', Size: old ? 10 : 50, Sha256: old ? digest1 : digest2 },
            { Path: 'extra.gguf', Type: 'blob', Size: 20 }
          ]
        }
      }
    })
    const { versions } = await provider.getDetail(id, ctx)
    expect(versions[0].files).toMatchObject([{ id: path, size: 10, sha256: digest1 }])
    expect(versions[1].files).toHaveLength(2)
    expect(versions[1].files.find((file) => file.id === path)).toMatchObject({
      size: 50,
      sha256: digest2
    })
    expect(getJson).not.toHaveBeenCalledWith(expect.stringContaining(masterSha))
    await expect(
      provider.resolveDownload({ modelId: id, versionId: versions[0].id, fileId: path }, ctx)
    ).resolves.toMatchObject({ size: 10 })
    expect(resolveDownload).toHaveBeenCalledWith(
      `${MODELSCOPE_ORIGIN}/models/${id}/resolve/${tagSha1}/${path}`
    )
  })

  it('keeps missing and ambiguous releases separate from the downloadable default branch', async () => {
    const id = 'artist/unmatched'
    const { ctx, resolveDownload } = createContext(async (url) => {
      if (url.includes('/openapi/'))
        return {
          data: {
            id,
            versions: [
              {
                version_name: 'old',
                version_description: '第一版',
                weight_files: [{ path_in_repo: 'old.gguf' }]
              },
              { version_name: 'older' },
              { version_name: 'ambiguous' }
            ]
          }
        }
      if (url.endsWith('/revisions'))
        return {
          Data: {
            RevisionMap: {
              Branches: [{ Revision: 'main', Sha: masterSha }],
              Tags: [
                { Revision: 'a', ShowName: 'ambiguous', Sha: tagSha1 },
                { Revision: 'b', ShowName: 'ambiguous', Sha: tagSha2 }
              ]
            }
          }
        }
      return { Data: { Files: [{ Type: 'blob', Path: 'latest.gguf', Size: 30 }] } }
    })
    const { versions } = await provider.getDetail(id, ctx)
    expect(versions[0]).toMatchObject({
      id: masterSha,
      name: expect.stringContaining('main'),
      files: [{ id: 'latest.gguf' }]
    })
    expect(new Set(versions.map((v) => v.id)).size).toBe(4)
    expect(versions[1].changelog).toBe('第一版')
    expect(versions.slice(1).map((v) => v.name)).toEqual([
      'old（暂无下载）',
      'older（暂无下载）',
      'ambiguous（暂无下载）'
    ])
    for (const version of versions.slice(1)) {
      expect(version.files).toEqual([])
      await expect(
        provider.resolveDownload({ modelId: id, versionId: version.id, fileId: 'latest.gguf' }, ctx)
      ).rejects.toThrow('修订版本无效')
    }
    expect(resolveDownload).not.toHaveBeenCalled()
  })

  it('never selects a pull request as the default branch', async () => {
    const id = 'artist/pr-only'
    const { ctx, getJson } = createContext(async (url) => {
      if (url.includes('/openapi/')) return { data: { id } }
      return { Data: { RevisionMap: { Branches: [{ Revision: 'pr/bot/1', Sha: tagSha1 }] } } }
    })
    await expect(provider.getDetail(id, ctx)).rejects.toThrow('暂无可用修订版本')
    expect(getJson).toHaveBeenCalledTimes(2)
  })

  it.each([401, 403])('keeps gated model details on HTTP %i', async (status) => {
    const { ctx } = createContext(async (url) => {
      if (url.includes('/openapi/v1/models/')) {
        return {
          success: true,
          data: {
            id: 'black-forest-labs/flux-3-image-klein-comfy',
            display_name: 'flux-3-image-klein-comfy',
            gated: true,
            readme: '# FLUX Gated Model',
            tasks: ['image-to-image'],
            tags: ['custom_tag:comfyui']
          }
        }
      }
      throw Object.assign(new Error('访问被拒绝'), { status })
    })

    const detail = await provider.getDetail('black-forest-labs/flux-3-image-klein-comfy', ctx)
    expect(detail.description).toBe('# FLUX Gated Model')
    expect(detail.availability).toContain('Access Token')
    expect(detail.versions).toEqual([])
  })

  it('recognizes an access denial in the file API envelope for a private tagged release', async () => {
    const id = 'artist/private'
    const { ctx } = createContext(async (url) => {
      if (url.includes('/openapi/'))
        return {
          data: {
            id,
            private: true,
            versions: [
              {
                version_name: 'v1',
                weight_files: [{ path_in_repo: 'private.gguf', size: 100, sha: digest1 }]
              }
            ]
          }
        }
      if (url.endsWith('/revisions'))
        return { Data: { RevisionMap: { Tags: [{ Revision: 'v1', Sha: tagSha1 }] } } }
      return { Code: 403, Success: false, Message: 'Forbidden' }
    })
    const detail = await provider.getDetail(id, ctx)
    expect(detail.availability).toContain('Access Token')
    expect(detail.versions).toEqual([])
  })

  it.each([
    new Error('平台请求超时'),
    Object.assign(new Error('请求过于频繁'), { status: 429 }),
    Object.assign(new Error('服务暂不可用'), { status: 503 })
  ])('propagates unrelated failures for gated repositories (%s)', async (error) => {
    const id = 'artist/network'
    const { ctx } = createContext(async (url) => {
      if (url.includes('/openapi/')) return { data: { id, gated: true } }
      throw error
    })
    await expect(provider.getDetail(id, ctx)).rejects.toBe(error)
  })

  it('reports malformed file data for a private repo instead of requesting credentials', async () => {
    const id = 'artist/invalid'
    const { ctx } = createContext(async (url) => {
      if (url.includes('/openapi/')) return { data: { id, private: true } }
      if (url.endsWith('/revisions'))
        return { Data: { RevisionMap: { Branches: [{ Revision: 'main', Sha: masterSha }] } } }
      return { Data: {} }
    })
    await expect(provider.getDetail(id, ctx)).rejects.toThrow('无效的文件列表')
  })

  it('cleans Lake/Slate AST JSON and formats architecture names', () => {
    expect(
      cleanVersionDescription(
        '["root",{},["p",{},["span",{"data-type":"text"},["span",{"data-type":"leaf"},""]]]]'
      )
    ).toBe('')
    expect(cleanVersionDescription('plain changelog')).toBe('plain changelog')
    expect(formatArchitecture('Z_IMAGE_TURBO', 'Z_IMAGE')).toBe('Z-Image-Turbo')
    expect(formatArchitecture('', 'CUSTOM_ARCH_V2')).toBe('CUSTOM-ARCH-V2')
  })
})
