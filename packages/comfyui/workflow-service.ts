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
export const workflowExtensionConfig = { directory: 'custom_nodes', supportsToggle: true }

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
  const name = (workflow.name.split(/[\\/]/).pop() || 'workflow')
    .replace(/\.(json|png)$/i, '')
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
