import type { ExtensionInfo, ExtensionMarketItem } from '@syncshio/kano-plugin-sdk'
import {
  frontendNodeTypes,
  isPromptNode,
  MAX_WORKFLOW_NODES,
  record,
  type Workflow
} from './workflow'

export interface MissingNode {
  type: string
  count: number
  candidates: ExtensionMarketItem[]
  installed?: ExtensionInfo
  core: boolean
}

export function repoKey(url: string): string {
  return url
    .trim()
    .replace(/^git@([^:]+):/, 'https://$1/')
    .replace(/^https?:\/\//, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .toLowerCase()
}

export function collectRuntimeNodes(workflow: Workflow) {
  const types = new Map<string, { count: number; properties: Record<string, unknown>[] }>()
  for (const { type, properties } of workflow.nodes) {
    if (!type.trim() || frontendNodeTypes.has(type)) continue
    const entry = types.get(type) ?? { count: 0, properties: [] }
    entry.properties.push(properties)
    entry.count++
    types.set(type, entry)
  }
  // The paired prompt describes the same graph. Only count types absent from the canvas.
  if (workflow.apiPrompt) {
    for (const node of Object.values(workflow.apiPrompt)) {
      if (!isPromptNode(node)) continue
      const type = node.class_type
      if (frontendNodeTypes.has(type)) continue
      const entry = types.get(type)
      if (entry?.properties.length) continue
      types.set(type, { count: (entry?.count ?? 0) + 1, properties: [] })
    }
  }
  if (types.size > MAX_WORKFLOW_NODES)
    throw new Error(`工作流涉及的节点类型超过 ${MAX_WORKFLOW_NODES} 种，无法检查`)
  return types
}

export function findMissingNodes(
  workflow: Workflow,
  objectInfo: unknown,
  options?: { allowEmpty?: boolean }
): Array<{ type: string; count: number }> {
  if (
    !record(objectInfo) ||
    (!options?.allowEmpty && !Object.keys(objectInfo).length) ||
    !Object.values(objectInfo).every(record)
  )
    throw new Error('ComfyUI 返回了无效的节点列表，无法判断缺失节点')
  return [...collectRuntimeNodes(workflow)]
    .filter(([type]) => !Object.hasOwn(objectInfo, type))
    .map(([type, { count }]) => ({ type, count }))
}

export function resolveMissingNodes(
  workflow: Workflow,
  missing: Array<{ type: string; count: number }>,
  nodeMap: unknown,
  catalog: ExtensionMarketItem[],
  installed: ExtensionInfo[]
): MissingNode[] {
  if (
    !record(nodeMap) ||
    !Object.values(nodeMap).some((entry) => Array.isArray(entry) && Array.isArray(entry[0]))
  )
    throw new Error('节点来源索引格式无效')
  const catalogByRepo = new Map(catalog.map((item) => [repoKey(item.gitUrl), item]))
  const sources = new Map<string, Map<string, ExtensionMarketItem>>()
  for (const [url, entry] of Object.entries(nodeMap)) {
    if (!Array.isArray(entry) || !Array.isArray(entry[0])) continue
    const item = catalogByRepo.get(repoKey(url))
    if (!item) continue
    for (const type of entry[0]) {
      if (typeof type !== 'string') continue
      const items = sources.get(type) ?? new Map()
      items.set(repoKey(item.gitUrl), item)
      sources.set(type, items)
    }
  }
  const types = collectRuntimeNodes(workflow)
  return missing.map((node) => {
    const properties = types.get(node.type)?.properties ?? []
    const core = properties.some((item) => item.cnr_id === 'comfy-core')
    const candidates = new Map(sources.get(node.type))
    // Hints are resolved only against the catalog, never interpreted as arbitrary install URLs.
    const hinted = catalog.filter((item) =>
      properties.some(
        (props) =>
          (typeof props.cnr_id === 'string' && item.id === props.cnr_id) ||
          (typeof props.aux_id === 'string' &&
            repoKey(item.gitUrl) === `github.com/${props.aux_id.toLowerCase()}`)
      )
    )
    for (const item of hinted) candidates.set(repoKey(item.gitUrl), item)
    const chosen = core ? [] : hinted.length === 1 ? hinted : [...candidates.values()]
    const existing = installed.find(
      (item) =>
        item.gitRemoteUrl &&
        chosen.some((source) => repoKey(source.gitUrl) === repoKey(item.gitRemoteUrl!))
    )
    return { ...node, core, candidates: chosen, installed: existing }
  })
}

export function installCandidates(
  nodes: MissingNode[],
  choices: Record<string, string> = {}
): ExtensionMarketItem[] {
  const packages = new Map<string, ExtensionMarketItem>()
  for (const node of nodes) {
    if (node.installed || node.core) continue
    const item =
      node.candidates.length === 1
        ? node.candidates[0]
        : node.candidates.find((candidate) => candidate.gitUrl === choices[node.type])
    if (item) packages.set(repoKey(item.gitUrl), item)
  }
  return [...packages.values()]
}
