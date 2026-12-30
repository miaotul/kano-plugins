import type { ExtensionInfo, AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import { resolvePath } from '@syncshio/kano-plugin-sdk/host'
import { record, type Workflow } from './workflow'
import { collectRuntimeNodes, repoKey } from './workflow-nodes'
import { workflowBasePath, workflowExtensionConfig, workflowUserPath } from './workflow-service'

export interface OfflineInspection {
  installed: number
  unknown: number
  issues: Array<{ type: string; reason: string }>
}

export function inspectLocalNodes(
  workflow: Workflow,
  installed: ExtensionInfo[],
  index: unknown
): OfflineInspection {
  const sources = new Map<string, Set<string>>()
  if (record(index)) {
    for (const [repo, entry] of Object.entries(index)) {
      if (!Array.isArray(entry) || !Array.isArray(entry[0])) continue
      for (const type of entry[0]) {
        if (typeof type !== 'string') continue
        const urls = sources.get(type) ?? new Set<string>()
        urls.add(repoKey(repo))
        sources.set(type, urls)
      }
    }
  }
  const result: OfflineInspection = { installed: 0, unknown: 0, issues: [] }
  for (const [type, { properties }] of collectRuntimeNodes(workflow)) {
    const { cnr_id: cnr, aux_id: aux } = properties[0] ?? {}
    if (cnr === 'comfy-core') {
      result.unknown++
      continue
    }
    const urls =
      typeof aux === 'string' ? new Set([repoKey('github.com/' + aux)]) : sources.get(type)
    const matches = installed.filter(
      (pack) =>
        (typeof cnr === 'string' && pack.id.toLowerCase() === cnr.toLowerCase()) ||
        (pack.gitRemoteUrl && urls?.has(repoKey(pack.gitRemoteUrl))) ||
        (!pack.gitRemoteUrl &&
          urls &&
          [...urls].some((url) => url.split('/').at(-1) === pack.id.toLowerCase()))
    )
    if (matches.some((pack) => pack.enabled)) result.installed++
    else if (matches.length) result.issues.push({ type, reason: '对应节点包已禁用' })
    else if (urls?.size || cnr) result.issues.push({ type, reason: '未找到对应的节点包目录' })
    else result.unknown++
  }
  return result
}

async function readJsonRecord(
  api: PluginApi,
  path: string
): Promise<Record<string, unknown> | undefined> {
  try {
    const parsed = JSON.parse(await api.fs.readFile(path))
    return record(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

async function readCachedManagerNodeMap(api: PluginApi, app: AppInstance) {
  if (!api.fs.listDir) return undefined
  const userDir = workflowUserPath(app)
  for (const rel of ['__manager/cache', 'default/ComfyUI-Manager/cache']) {
    const dir = resolvePath(userDir, rel)
    const entries = await api.fs.listDir(dir).catch(() => [])
    const candidates = entries.filter(
      (entry) => !entry.is_dir && /(?:^|_)extension-node-map\.json$/i.test(entry.name)
    )
    if (!candidates.length) continue
    const scored = await Promise.all(
      candidates.map(async (entry) => {
        const path = resolvePath(dir, entry.name)
        const rawTime =
          entry.mod_time ??
          (await api.fs
            .stat?.(path)
            .then((info) => info.mod_time)
            .catch(() => ''))
        return {
          path,
          mtime: rawTime ? Date.parse(rawTime) || 0 : 0,
          exact: entry.name.toLowerCase() === 'extension-node-map.json'
        }
      })
    )
    scored.sort((a, b) => b.mtime - a.mtime || Number(b.exact) - Number(a.exact))
    for (const { path } of scored) {
      const parsed = await readJsonRecord(api, path)
      if (parsed) return parsed
    }
  }
  return undefined
}

export async function offlineWorkflowNodes(api: PluginApi, app: AppInstance, workflow: Workflow) {
  const installed = await api.extensions.defaultScan(
    { ...app, path: workflowBasePath(app) },
    workflowExtensionConfig,
    { strict: true }
  )
  const manager = installed.find((pack) =>
    [pack.id, pack.gitRemoteUrl && repoKey(pack.gitRemoteUrl).split('/').at(-1)].some(
      (name) => name?.toLowerCase() === 'comfyui-manager'
    )
  )
  const index =
    (await readCachedManagerNodeMap(api, app)) ??
    (manager
      ? await readJsonRecord(api, resolvePath(manager.path, 'extension-node-map.json'))
      : undefined)
  return inspectLocalNodes(workflow, installed, index)
}
