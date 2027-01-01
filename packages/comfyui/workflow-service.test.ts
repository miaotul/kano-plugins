import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseWorkflow } from './workflow'
import {
  buildComfyWebuiLoadScript,
  checkWorkflowNodes,
  collectWorkflowNodeTypes,
  fetchComfyObjectInfo,
  openWorkflowInWebui,
  resolveWorkflowNodes,
  saveWorkflow,
  enableWorkflowExtension,
  workflowDisplayStem
} from './workflow-service'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  getJson: vi.fn(),
  scan: vi.fn(),
  postJson: vi.fn(),
  toggle: vi.fn(),
  executeWebviewScript: vi.fn()
}))
const api = {
  http: { get: mocks.get, getJson: mocks.getJson, postJson: mocks.postJson },
  extensions: { defaultScan: mocks.scan, toggle: mocks.toggle },
  apps: { executeWebviewScript: mocks.executeWebviewScript }
} as unknown as import('@syncshio/kano-plugin-sdk').PluginApi
vi.mock('@syncshio/kano-plugin-sdk/host', () => ({
  createLaunchCheck: vi.fn(),
  selectLaunchCapability: vi.fn(),
  resolvePath: (base: string, path: string) => (path.startsWith('/') ? path : `${base}/${path}`)
}))
const app = {
  id: 'remote',
  pluginId: 'comfyui',
  name: 'remote',
  path: '/app',
  params: { baseDirectory: '/data' },
  status: 'running' as const,
  webUrl: 'http://127.0.0.1:8188'
}
const flow = parseWorkflow({ nodes: [{ id: 1, type: 'CustomA' }] })

function okJson(data: unknown) {
  return { status_code: 200, headers: {}, body: JSON.stringify(data) }
}

describe('workflow inspection against execution server', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('queries /object_info/{node_class} per workflow node and verifies live ComfyUI when all nodes are missing', async () => {
    mocks.get.mockImplementation(async (url: string) => {
      if (url === 'http://127.0.0.1:8188/object_info/CustomA') return okJson({})
      if (url === 'http://127.0.0.1:8188/system_stats') return okJson({ system: { os: 'linux' } })
      throw new Error('unexpected url: ' + url)
    })
    const absent = await checkWorkflowNodes(api, app, flow)
    expect(absent).toEqual([{ type: 'CustomA', count: 1, candidates: [], core: false }])
    expect(mocks.get).toHaveBeenCalledWith('http://127.0.0.1:8188/object_info/CustomA', {
      headers: { Accept: 'application/json' }
    })
    expect(mocks.get).toHaveBeenCalledWith('http://127.0.0.1:8188/system_stats', {
      headers: { Accept: 'application/json' }
    })
    mocks.getJson
      .mockResolvedValueOnce({ 'https://github.com/test/pack': [['CustomA'], {}] })
      .mockResolvedValueOnce({
        custom_nodes: [
          {
            title: 'pack',
            stars: 123,
            install_type: 'git-clone',
            files: ['https://github.com/test/pack']
          }
        ]
      })
    mocks.scan.mockResolvedValue([])
    const rows = await resolveWorkflowNodes(api, app, flow, absent)
    expect(rows[0].candidates[0]).toMatchObject({ name: 'pack', stars: 123 })
    expect(mocks.scan).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/data' }),
      expect.anything(),
      { strict: true }
    )
  })

  it('collects unique non-frontend types from workflow.nodes and paired apiPrompt, encoding special characters', async () => {
    const paired = parseWorkflow({
      workflow: {
        nodes: [
          { id: 1, type: 'KSampler //Inspire' },
          { id: 2, type: 'KSampler //Inspire' },
          { id: 3, type: 'Anything Everywhere?' },
          { id: 4, type: 'Note' }
        ]
      },
      prompt: {
        '10': { class_type: 'T5TextEncode #ELLA', inputs: {} },
        '11': { class_type: 'KSampler //Inspire', inputs: {} }
      }
    })
    expect(collectWorkflowNodeTypes(paired)).toEqual([
      'KSampler //Inspire',
      'Anything Everywhere?',
      'T5TextEncode #ELLA'
    ])
    mocks.get.mockImplementation(async (url: string) => {
      if (url.endsWith('/KSampler%20%2F%2FInspire')) return okJson({ 'KSampler //Inspire': {} })
      if (url.endsWith('/Anything%20Everywhere%3F')) return okJson({ 'Anything Everywhere?': {} })
      if (url.endsWith('/T5TextEncode%20%23ELLA')) return okJson({ 'T5TextEncode #ELLA': {} })
      throw new Error('unexpected url: ' + url)
    })
    const info = await fetchComfyObjectInfo(api, app, paired)
    expect(Object.keys(info).sort()).toEqual([
      'Anything Everywhere?',
      'KSampler //Inspire',
      'T5TextEncode #ELLA'
    ])
    expect(mocks.get).toHaveBeenCalledTimes(3)
  })

  it('bounds concurrent per-node requests for large workflows', async () => {
    const large = parseWorkflow({
      nodes: Array.from({ length: 15 }, (_, index) => ({ id: index + 1, type: `Node${index}` }))
    })
    let inflight = 0
    let maxInflight = 0
    mocks.get.mockImplementation(async (url: string) => {
      inflight++
      maxInflight = Math.max(maxInflight, inflight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inflight--
      const type = decodeURIComponent(url.split('/object_info/')[1] ?? '')
      return okJson({ [type]: {} })
    })
    const info = await fetchComfyObjectInfo(api, app, large)
    expect(Object.keys(info)).toHaveLength(15)
    expect(maxInflight).toBeLessThanOrEqual(6)
  })

  it('reports prompt-only missing nodes and counts shared types once using the UI graph', async () => {
    const paired = parseWorkflow({
      workflow: {
        nodes: [
          { id: 1, type: 'Shared' },
          { id: 2, type: 'Shared' }
        ]
      },
      prompt: {
        '1': { class_type: 'Shared' },
        '2': { class_type: 'OnlyInPrompt' },
        '3': { class_type: 'OnlyInPrompt' },
        '4': { class_type: 'Note' },
        '5': { class_type: 'Loaded' }
      }
    })
    mocks.get.mockImplementation(async (url: string) =>
      okJson(url.endsWith('/Loaded') ? { Loaded: {} } : {})
    )
    expect(await checkWorkflowNodes(api, app, paired)).toMatchObject([
      { type: 'Shared', count: 2 },
      { type: 'OnlyInPrompt', count: 2 }
    ])
    expect(mocks.get).toHaveBeenCalledTimes(3)
  })

  it('keeps leading and trailing spaces in exact node identifiers in both graphs', async () => {
    const paired = parseWorkflow({
      workflow: {
        nodes: [
          { id: 1, type: 'Custom ' },
          { id: 2, type: 'Custom' }
        ]
      },
      prompt: { '1': { class_type: ' Custom' }, '2': { class_type: '   ' } }
    })
    mocks.get.mockImplementation(async (url: string) => {
      const type = decodeURIComponent(url.split('/object_info/')[1])
      return okJson({ [type]: {} })
    })
    expect(await checkWorkflowNodes(api, app, paired)).toEqual([])
    expect(mocks.get.mock.calls.map(([url]) => url)).toEqual([
      app.webUrl + '/object_info/Custom%20',
      app.webUrl + '/object_info/Custom',
      app.webUrl + '/object_info/%20Custom'
    ])
  })

  it('bounds the combined number of distinct runtime types before issuing any HTTP requests', async () => {
    const nodes = Array.from({ length: 10000 }, (_, id) => ({ id, type: 'Node' + id }))
    const paired = parseWorkflow({
      workflow: { nodes },
      prompt: { '1': { class_type: 'Node0' } }
    })
    expect(collectWorkflowNodeTypes(paired)).toHaveLength(10000)
    const extra = { ...paired, apiPrompt: { '1': { class_type: 'Extra' } } }
    await expect(fetchComfyObjectInfo(api, app, extra)).rejects.toThrow('10000')
    expect(mocks.get).not.toHaveBeenCalled()
  })

  it('does not turn an HTTP 500 on every node into a missing-node report on a live server', async () => {
    const pair = parseWorkflow({
      nodes: [
        { id: 1, type: 'KSampler' },
        { id: 2, type: 'SaveImage' }
      ]
    })
    mocks.get.mockImplementation(async (url: string) => {
      if (url.endsWith('/system_stats')) return okJson({ system: { os: 'linux' } })
      return { status_code: 500, headers: {}, body: 'Internal Server Error' }
    })
    await expect(checkWorkflowNodes(api, app, pair)).rejects.toThrow('读取')
    expect(mocks.get).toHaveBeenCalledTimes(2)
  })

  it('skips isolated HTTP 500 broken nodes without aborting healthy workflow nodes', async () => {
    const mixed = parseWorkflow({
      nodes: [
        { id: 1, type: 'KSampler' },
        { id: 2, type: 'BrokenCustomNode' }
      ]
    })
    mocks.get.mockImplementation(async (url: string) => {
      if (url.endsWith('/KSampler')) return okJson({ KSampler: { input: {} } })
      if (url.endsWith('/BrokenCustomNode'))
        return { status_code: 500, headers: {}, body: 'Internal Server Error' }
      throw new Error('unexpected url: ' + url)
    })
    const info = await fetchComfyObjectInfo(api, app, mixed)
    expect(info).toEqual({ KSampler: { input: {} } })
    const absent = await checkWorkflowNodes(api, app, mixed, info)
    expect(absent.map((n) => n.type)).toEqual(['BrokenCustomNode'])
  })

  it('falls back once to /object_info when a proxy or legacy ComfyUI returns 404 on per-node route', async () => {
    const slashFlow = parseWorkflow({
      nodes: [
        { id: 1, type: 'KSampler' },
        { id: 2, type: 'KSampler //Inspire' }
      ]
    })
    mocks.get.mockImplementation(async (url: string) => {
      if (url.endsWith('/object_info/KSampler')) return okJson({ KSampler: { input: {} } })
      if (url.endsWith('/object_info/KSampler%20%2F%2FInspire'))
        return { status_code: 404, headers: {}, body: 'Not Found' }
      if (url.endsWith('/object_info')) {
        return okJson({
          KSampler: { input: {} },
          'KSampler //Inspire': { input: { required: {} } },
          UnrelatedHugeNode: { input: {} }
        })
      }
      throw new Error('unexpected url: ' + url)
    })
    const info = await fetchComfyObjectInfo(api, app, slashFlow)
    expect(info).toEqual({
      KSampler: { input: {} },
      'KSampler //Inspire': { input: { required: {} } }
    })
  })

  it.each(['404 first', 'rejection first'])(
    'uses one full fallback despite a concurrent rejection (%s)',
    async (order) => {
      const pair = parseWorkflow({
        nodes: [
          { id: 1, type: 'A' },
          { id: 2, type: 'B' }
        ]
      })
      const notFound = { status_code: 404, headers: {}, body: 'Not Found' }
      const reset = new Error('connection reset')
      if (order === '404 first')
        mocks.get.mockResolvedValueOnce(notFound).mockRejectedValueOnce(reset)
      else mocks.get.mockRejectedValueOnce(reset).mockResolvedValueOnce(notFound)
      mocks.get.mockResolvedValueOnce(okJson({ A: {}, B: {}, Extra: {} }))

      await expect(fetchComfyObjectInfo(api, app, pair)).resolves.toEqual({ A: {}, B: {} })
      expect(mocks.get).toHaveBeenCalledTimes(3)
      expect(mocks.get).toHaveBeenLastCalledWith(app.webUrl + '/object_info', expect.anything())
    }
  )

  it('rejects non-ComfyUI endpoints that return empty JSON objects', async () => {
    mocks.get.mockImplementation(async (url: string) => {
      if (url.endsWith('/object_info/CustomA')) return okJson({})
      if (url.endsWith('/system_stats')) return okJson({ hello: 'not-comfy' })
      throw new Error('unexpected url: ' + url)
    })
    await expect(checkWorkflowNodes(api, app, flow)).rejects.toThrow('无效')
  })

  it('propagates the full lookup failure when the per-node route is unavailable', async () => {
    const failure = new Error('response too large')
    mocks.get
      .mockResolvedValueOnce({ status_code: 404, headers: {}, body: 'Not Found' })
      .mockRejectedValueOnce(failure)
    await expect(checkWorkflowNodes(api, app, flow)).rejects.toBe(failure)
    expect(mocks.get).toHaveBeenCalledTimes(2)
  })

  it('handles frontend-only workflows without failing validation', async () => {
    const noteOnly = parseWorkflow({ nodes: [{ id: 1, type: 'Note' }] })
    mocks.get.mockResolvedValueOnce(okJson({ system: { os: 'windows' } }))
    const absent = await checkWorkflowNodes(api, app, noteOnly)
    expect(absent).toEqual([])
    expect(mocks.get).toHaveBeenCalledWith('http://127.0.0.1:8188/system_stats', {
      headers: { Accept: 'application/json' }
    })
  })

  it('never classifies a stopped or unreachable application as missing every node', async () => {
    await expect(checkWorkflowNodes(api, { ...app, status: 'stopped' }, flow)).rejects.toThrow(
      '先启动'
    )
    expect(mocks.get).not.toHaveBeenCalled()
    mocks.get.mockRejectedValue(new Error('offline'))
    await expect(checkWorkflowNodes(api, app, flow)).rejects.toThrow('offline')
  })

  it('saves the original graph to the execution server without overwriting existing workflows', async () => {
    const source = {
      nodes: [{ id: 1, type: 'Note', other: 'custom' }],
      extra: { layout: [12, 40] }
    }
    const work = parseWorkflow({ workflow: source }, '../中文.png')
    mocks.postJson.mockResolvedValue({ status_code: 200 })
    const name = await saveWorkflow(api, app, work)
    expect(name).toMatch(/^workflows\/中文-[0-9a-f]{8}\.json$/)
    expect(mocks.postJson).toHaveBeenCalledWith(
      'http://127.0.0.1:8188/userdata/' + encodeURIComponent(name) + '?overwrite=false',
      source
    )
    mocks.postJson.mockResolvedValue({ status_code: 409, body: 'conflict' })
    await expect(saveWorkflow(api, app, work)).rejects.toThrow('409')
    await expect(saveWorkflow(api, { ...app, status: 'stopped' }, work)).rejects.toThrow('启动')
  })
  it('enables a scanned node in the configured base directory only when disabled', async () => {
    const installed = {
      id: 'pack',
      name: 'pack',
      path: '/data/custom_nodes/pack.disabled',
      relativePath: 'custom_nodes/pack.disabled',
      enabled: false,
      isGitRepo: true
    }
    await enableWorkflowExtension(api, app, installed)
    await enableWorkflowExtension(api, app, { ...installed, enabled: true })
    expect(mocks.toggle.mock.calls).toEqual([[app.id, 'pack', true]])
  })

  it('strips multimodal extensions for temporary workflow stems', () => {
    expect(workflowDisplayStem('../output/中文_00012_.png')).toBe('中文_00012_')
    expect(workflowDisplayStem('D:\\videos\\clip.mp4')).toBe('clip')
    expect(workflowDisplayStem('music.flac')).toBe('music')
    expect(workflowDisplayStem('character.glb')).toBe('character')
    expect(workflowDisplayStem('.json')).toBe('workflow')
  })

  it('loads UI workflows and API prompts directly into ComfyUI WebUI memory without writing /userdata', async () => {
    const loadGraphData = vi.fn().mockResolvedValue(true)
    const loadApiJson = vi.fn().mockResolvedValue(true)
    const comfyApp: Record<string, unknown> = {
      vueAppReady: false,
      rootGraph: null,
      canvas: null,
      loadGraphData,
      loadApiJson
    }
    const liteGraph: { registered_node_types: Record<string, unknown> } = {
      registered_node_types: {}
    }
    vi.stubGlobal('window', { app: comfyApp, LiteGraph: liteGraph })

    try {
      mocks.executeWebviewScript.mockImplementation(async (_appId: string, script: string) => {
        setTimeout(() => {
          comfyApp.rootGraph = {}
          comfyApp.canvas = {}
          comfyApp.vueAppReady = true
        }, 20)
        setTimeout(() => {
          liteGraph.registered_node_types.KSampler = {}
        }, 60)
        return await (0, eval)(script)
      })

      const uiFlow = parseWorkflow(
        { nodes: [{ id: 1, type: 'KSampler' }], extra: { ds: { scale: 1 } } },
        'outputs/portrait.webp'
      )
      await openWorkflowInWebui(api, app, uiFlow)
      expect(mocks.postJson).not.toHaveBeenCalled()
      expect(mocks.executeWebviewScript).toHaveBeenCalledWith(
        app.id,
        expect.any(String),
        expect.objectContaining({ openTab: true, userGesture: true, timeoutMs: 30_000 })
      )
      expect(loadGraphData).toHaveBeenCalledExactlyOnceWith(uiFlow.source, true, true, 'portrait')

      const apiFlow = parseWorkflow(
        { '1': { class_type: 'KSampler', inputs: { seed: 7 } } },
        'api_prompt.json'
      )
      await openWorkflowInWebui(api, app, apiFlow)
      expect(loadApiJson).toHaveBeenCalledExactlyOnceWith(apiFlow.source, 'api_prompt')

      // Fallback to handleFile when loadApiJson is absent on older/forked frontends.
      delete comfyApp.loadApiJson
      const handleFile = vi.fn().mockResolvedValue(undefined)
      comfyApp.handleFile = handleFile
      const fallbackScript = buildComfyWebuiLoadScript(apiFlow, 1000)
      const fallbackRes = await (0, eval)(fallbackScript)
      expect(fallbackRes).toEqual({ ok: true })
      expect(handleFile).toHaveBeenCalledOnce()

      loadGraphData.mockRejectedValueOnce(new Error('画布节点校验失败'))
      await expect(openWorkflowInWebui(api, app, uiFlow)).rejects.toThrow('画布节点校验失败')
      await expect(openWorkflowInWebui(api, { ...app, status: 'stopped' }, uiFlow)).rejects.toThrow(
        '先启动'
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
