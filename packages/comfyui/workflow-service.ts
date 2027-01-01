import type { PluginApi, AppInstance } from '@syncshio/kano-plugin-sdk'
import { resolvePath } from '@syncshio/kano-plugin-sdk/host'

import { getWebViewUrl } from './configuration'
import { extensionMarketProvider } from './extensions'
import { record, type Workflow } from './workflow'
import {
  collectRuntimeNodes,
  findMissingNodes,
  resolveMissingNodes,
  type MissingNode
} from './workflow-nodes'

const NODE_MAP_URL =
  'https://raw.githubusercontent.com/Comfy-Org/ComfyUI-Manager/main/extension-node-map.json'
const OBJECT_INFO_CONCURRENCY = 6
const WORKFLOW_ASSET_EXTENSION =
  /\.(?:png|webp|jpe?g|gif|avif|bmp|tiff?|mp4|webm|mov|mkv|avi|m4v|flac|mp3|wav|ogg|opus|m4a|aac|glb|gltf|json)$/i
export const workflowExtensionConfig = { directory: 'custom_nodes', supportsToggle: true }

type AppsWithWebviewScript = PluginApi['apps'] & {
  executeWebviewScript?: <T = unknown>(
    appId: string,
    script: string,
    options?: { openTab?: boolean; userGesture?: boolean; timeoutMs?: number }
  ) => Promise<T>
}

export function workflowDisplayStem(rawName: string): string {
  const base = (rawName.split(/[\\/]/).pop() || 'workflow').trim()
  const stripped = base.replace(WORKFLOW_ASSET_EXTENSION, '').trim()
  return stripped || 'workflow'
}

export function workflowBasePath(app: AppInstance): string {
  return resolvePath(app.path, String(app.params.baseDirectory || app.path))
}

export function workflowUserPath(app: AppInstance): string {
  return app.params.userDirectory
    ? resolvePath(app.path, String(app.params.userDirectory))
    : resolvePath(workflowBasePath(app), 'user')
}

export async function enableWorkflowExtension(
  api: PluginApi,
  app: AppInstance,
  installed: NonNullable<MissingNode['installed']>
) {
  if (!installed.enabled) await api.extensions.toggle(app.id, installed.id, true)
}

export async function saveWorkflow(
  api: PluginApi,
  app: AppInstance,
  workflow: Workflow
): Promise<string> {
  if (app.status !== 'running') throw new Error('请先启动 ComfyUI 再保存工作流')
  const name = workflowDisplayStem(workflow.name)
    .replace(/[^\p{L}\p{N} _.-]/gu, '_')
    .slice(0, 64)
  const filename = `${name || 'workflow'}-${crypto.randomUUID().slice(0, 8)}.json`
  const endpoint = app.webUrl || getWebViewUrl(app.params)
  const path = 'workflows/' + filename
  const response = await api.http.postJson(
    `${endpoint.replace(/\/$/, '')}/userdata/${encodeURIComponent(path)}?overwrite=false`,
    workflow.source
  )
  if (response.status_code < 200 || response.status_code >= 300)
    throw new Error(`保存工作流失败（HTTP ${response.status_code}）${response.body.slice(0, 256)}`)
  return path
}

export function buildComfyWebuiLoadScript(workflow: Workflow, timeoutMs = 15_000): string {
  const stem = workflowDisplayStem(workflow.name)
  const fileName = `${stem}.json`
  const safeJson = (value: unknown) =>
    JSON.stringify(value)
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029')
  const payloadJson = safeJson(workflow.source)
  const formatJson = safeJson(workflow.format)
  const stemJson = safeJson(stem)
  const fileNameJson = safeJson(fileName)
  const waitBudget = Math.max(500, Math.floor(timeoutMs))

  return `(async () => {
    try {
      const deadline = Date.now() + ${waitBudget};
      const hasRegisteredNodes = () => {
        const reg = window.LiteGraph?.registered_node_types;
        if (!reg || typeof reg !== 'object') return true;
        return 'KSampler' in reg || Object.keys(reg).length > 10;
      };
      const isReady = (app) =>
        Boolean(
          app &&
            typeof app === 'object' &&
            typeof app.loadGraphData === 'function' &&
            (app.rootGraph || app.graph) &&
            app.canvas &&
            (!('vueAppReady' in app) || app.vueAppReady === true) &&
            hasRegisteredNodes()
        );
      while (!isReady(window.app)) {
        if (Date.now() >= deadline) {
          return {
            ok: false,
            error: window.app
              ? 'ComfyUI 前端正在初始化画布与节点，请稍后再试'
              : '当前 WebUI 页面未检测到 ComfyUI 画布实例'
          };
        }
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      const app = window.app;
      const payload = ${payloadJson};
      const format = ${formatJson};
      const stem = ${stemJson};
      const fileName = ${fileNameJson};
      if (format === 'prompt') {
        if (typeof app.loadApiJson === 'function') {
          const outcome = await app.loadApiJson(payload, stem);
          if (outcome === false) {
            return { ok: false, error: 'ComfyUI 未能载入该 API 格式工作流' };
          }
        } else if (typeof app.handleFile === 'function') {
          await app.handleFile(
            new File([JSON.stringify(payload)], fileName, { type: 'application/json' })
          );
        } else {
          return { ok: false, error: '当前 ComfyUI 版本不支持直接载入 API 格式工作流' };
        }
      } else {
        const outcome = await app.loadGraphData(payload, true, true, stem);
        if (outcome === false) {
          return { ok: false, error: 'ComfyUI 未能载入该工作流' };
        }
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  })()`
}

export async function openWorkflowInWebui(
  api: PluginApi,
  app: AppInstance,
  workflow: Workflow,
  options?: { timeoutMs?: number }
): Promise<void> {
  if (app.status !== 'running') throw new Error('请先启动 ComfyUI 再发送到 WebUI')
  const executeWebviewScript = (api.apps as AppsWithWebviewScript).executeWebviewScript
  if (typeof executeWebviewScript !== 'function') {
    throw new Error('当前 Kano 客户端版本不支持直接发送工作流到 WebUI，请更新客户端')
  }
  const timeoutMs = Math.max(1500, options?.timeoutMs ?? 30_000)
  const innerWaitMs = Math.min(15_000, Math.max(500, Math.floor(timeoutMs * 0.6)))
  const script = buildComfyWebuiLoadScript(workflow, innerWaitMs)
  const result = await executeWebviewScript<{ ok?: boolean; error?: string } | null>(
    app.id,
    script,
    { openTab: true, userGesture: true, timeoutMs }
  )
  if (!result || result.ok !== true) {
    throw new Error(result?.error || '未能将工作流载入 ComfyUI WebUI')
  }
}

export function collectWorkflowNodeTypes(workflow: Workflow): string[] {
  return [...collectRuntimeNodes(workflow).keys()]
}

function parseJsonObject(body: string, errorMessage: string): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    throw new Error(errorMessage)
  }
  if (!record(parsed)) throw new Error(errorMessage)
  return parsed
}

async function verifyComfyEndpoint(api: PluginApi, base: string): Promise<void> {
  const response = await api.http.get(`${base}/system_stats`, {
    headers: { Accept: 'application/json' }
  })
  if (response.status_code < 200 || response.status_code >= 300) {
    throw new Error(`读取 ComfyUI 节点定义失败（HTTP ${response.status_code}）`)
  }
  const stats = parseJsonObject(response.body, 'ComfyUI 返回的节点定义格式无效')
  if (!record(stats.system)) {
    throw new Error('ComfyUI 返回的节点定义格式无效')
  }
}

async function fetchFullComfyObjectInfo(
  api: PluginApi,
  base: string
): Promise<Record<string, unknown>> {
  const response = await api.http.get(`${base}/object_info`, {
    headers: { Accept: 'application/json' }
  })
  if (response.status_code < 200 || response.status_code >= 300) {
    throw new Error(`读取 ComfyUI 节点定义失败（HTTP ${response.status_code}）`)
  }
  const info = parseJsonObject(response.body, 'ComfyUI 返回的节点定义格式无效')
  if (!Object.keys(info).length || !Object.values(info).every(record)) {
    throw new Error('ComfyUI 返回的节点定义格式无效')
  }
  return info
}

export async function fetchComfyObjectInfo(
  api: PluginApi,
  app: AppInstance,
  workflow: Workflow,
  options?: { shouldContinue?: () => boolean }
): Promise<Record<string, unknown>> {
  if (app.status !== 'running') throw new Error('请先启动目标 ComfyUI，再读取节点定义')
  // api.http runs on the execution server. Do not pass a client-side SSH tunnel URL here.
  const base = (app.webUrl || getWebViewUrl(app.params)).replace(/\/+$/, '')
  const types = collectWorkflowNodeTypes(workflow)
  const shouldContinue = options?.shouldContinue ?? (() => true)

  if (!types.length) {
    await verifyComfyEndpoint(api, base)
    return {}
  }

  const merged: Record<string, unknown> = Object.create(null)
  let needsFullFallback = false
  let failedNodes = 0
  let fatalError: unknown
  let nextIndex = 0
  const workerCount = Math.min(OBJECT_INFO_CONCURRENCY, types.length)

  const worker = async () => {
    while (!fatalError && !needsFullFallback && shouldContinue()) {
      const index = nextIndex++
      if (index >= types.length) return
      const nodeType = types[index]
      if (nodeType === '.' || nodeType === '..') {
        needsFullFallback = true
        return
      }
      try {
        const response = await api.http.get(`${base}/object_info/${encodeURIComponent(nodeType)}`, {
          headers: { Accept: 'application/json' }
        })
        if (!shouldContinue() || needsFullFallback) return

        if (response.status_code === 404) {
          // Reverse proxies may reject %2F in node names or an older ComfyUI may lack the per-node route.
          needsFullFallback = true
          return
        }
        if (response.status_code === 500) {
          // Upstream /object_info/{node_class} lacks try/except around node_info(); skip isolated broken nodes.
          failedNodes++
          continue
        }
        if (response.status_code < 200 || response.status_code >= 300) {
          throw new Error(`读取 ComfyUI 节点定义失败（HTTP ${response.status_code}）`)
        }

        const parsed = parseJsonObject(response.body, 'ComfyUI 返回的节点定义格式无效')
        if (Object.hasOwn(parsed, nodeType)) {
          if (!record(parsed[nodeType])) {
            throw new Error('ComfyUI 返回的节点定义格式无效')
          }
          merged[nodeType] = parsed[nodeType]
        } else if (Object.keys(parsed).length > 0) {
          throw new Error('ComfyUI 返回的节点定义格式无效')
        }
      } catch (reason) {
        if (!needsFullFallback && !fatalError) fatalError = reason
        return
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()))
  if (!shouldContinue()) return merged

  // A 404 supersedes all per-node results, including concurrent transport failures.
  if (needsFullFallback) {
    const full = await fetchFullComfyObjectInfo(api, base)
    if (!shouldContinue()) return merged
    const filtered: Record<string, unknown> = Object.create(null)
    for (const nodeType of types) {
      if (Object.hasOwn(full, nodeType) && record(full[nodeType])) {
        filtered[nodeType] = full[nodeType]
      }
    }
    return filtered
  }

  if (fatalError) throw fatalError
  if (failedNodes === types.length) {
    throw new Error('读取 ComfyUI 节点定义失败，请检查服务日志后重试。')
  }
  if (!Object.keys(merged).length) {
    await verifyComfyEndpoint(api, base)
  }

  return merged
}

export async function checkWorkflowNodes(
  api: PluginApi,
  app: AppInstance,
  workflow: Workflow,
  preloadedInfo?: Record<string, unknown>
): Promise<MissingNode[]> {
  const info = preloadedInfo ?? (await fetchComfyObjectInfo(api, app, workflow))
  return findMissingNodes(workflow, info, { allowEmpty: true }).map((node) => ({
    ...node,
    candidates: [],
    core: false
  }))
}

export async function resolveWorkflowNodes(
  api: PluginApi,
  app: AppInstance,
  workflow: Workflow,
  missing: MissingNode[]
): Promise<MissingNode[]> {
  if (!missing.length) return []
  const source = extensionMarketProvider.sources[0]
  const [map, catalog, installed] = await Promise.all([
    api.http.getJson(NODE_MAP_URL),
    api.http.getJson(source.url),
    api.extensions.defaultScan({ ...app, path: workflowBasePath(app) }, workflowExtensionConfig, {
      strict: true
    })
  ])
  const items = source.transform!(catalog)
  if (!items.length) throw new Error('节点市场没有返回可安装的节点包')
  return resolveMissingNodes(
    workflow,
    missing,
    map,
    items as import('@syncshio/kano-plugin-sdk').ExtensionMarketItem[],
    installed
  )
}
