import { it, expect, vi } from 'vitest'
import type { ExtensionInfo, AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import { parseWorkflow } from './workflow'
import { offlineWorkflowNodes, inspectLocalNodes } from './workflow-offline'
import { listWorkflowDirectory, readSavedWorkflow, workflowDirectory } from './workflow-library'

const app: AppInstance = {
  id: 'app',
  name: 'app',
  pluginId: 'comfyui',
  status: 'stopped',
  path: '/app',
  params: { baseDirectory: '/data' }
}
it('uses the local Manager index and package state while offline', async () => {
  const flow = parseWorkflow({
    nodes: ['Installed', 'Disabled', 'Missing', 'Unknown', 'Note'].map((type, id) => ({ type, id }))
  })
  const index = Object.fromEntries(
    ['Installed', 'Disabled', 'Missing'].map((type) => [
      'https://github.com/owner/' + type,
      [[type], {}]
    ])
  )
  const getJson = vi.fn()
  const fs = {
    exists: vi.fn().mockResolvedValue(true),
    readFile: vi.fn().mockResolvedValue(JSON.stringify(index))
  }
  const installed: ExtensionInfo[] = ['ComfyUI-Manager', 'Installed', 'Disabled'].map((id) => ({
    id,
    name: id,
    path: '/data/custom_nodes/' + id,
    relativePath: 'custom_nodes/' + id,
    enabled: id !== 'Disabled',
    isGitRepo: false
  }))
  const api = {
    extensions: { defaultScan: vi.fn().mockResolvedValue(installed) },
    fs,
    http: { getJson }
  } as unknown as PluginApi
  const report = await offlineWorkflowNodes(api, app, flow)
  expect(report).toEqual({
    installed: 1,
    unknown: 1,
    issues: [
      { type: 'Disabled', reason: '对应节点包已禁用' },
      { type: 'Missing', reason: '未找到对应的节点包目录' }
    ]
  })
  expect(fs.readFile).toHaveBeenCalledWith(
    '/data/custom_nodes/ComfyUI-Manager/extension-node-map.json'
  )
  expect(getJson).not.toHaveBeenCalled()
  expect(inspectLocalNodes(flow, installed, undefined)).toEqual({
    installed: 0,
    unknown: 4,
    issues: []
  })
})

it('prefers ComfyUI-Manager V4 cached extension-node-map.json under user/__manager/cache', async () => {
  const flow = parseWorkflow({
    nodes: ['Installed', 'Missing', 'Note'].map((type, id) => ({ type, id }))
  })
  const olderIndex = { 'https://github.com/owner/Old': [['OldOnly'], {}] }
  const latestIndex = Object.fromEntries(
    ['Installed', 'Missing'].map((type) => ['https://github.com/owner/' + type, [[type], {}]])
  )
  const fs = {
    exists: vi.fn(async (path: string) =>
      [
        '/data/user/__manager/cache',
        '/data/user/__manager/cache/111_extension-node-map.json',
        '/data/user/__manager/cache/222_extension-node-map.json'
      ].includes(path)
    ),
    listDir: vi.fn(async () => [
      {
        name: '111_extension-node-map.json',
        is_dir: false,
        size: 10,
        mod_time: '2026-10-01T00:00:00Z'
      },
      {
        name: '222_extension-node-map.json',
        is_dir: false,
        size: 10,
        mod_time: '2026-12-30T00:00:00Z'
      }
    ]),
    readFile: vi.fn(async (path: string) =>
      path.includes('222_') ? JSON.stringify(latestIndex) : JSON.stringify(olderIndex)
    )
  }
  const installed: ExtensionInfo[] = [
    {
      id: 'Installed',
      name: 'Installed',
      path: '/data/custom_nodes/Installed',
      relativePath: 'custom_nodes/Installed',
      enabled: true,
      isGitRepo: false
    }
  ]
  const api = {
    extensions: { defaultScan: vi.fn().mockResolvedValue(installed) },
    fs,
    http: { getJson: vi.fn() }
  } as unknown as PluginApi
  const report = await offlineWorkflowNodes(api, app, flow)
  expect(report).toEqual({
    installed: 1,
    unknown: 0,
    issues: [{ type: 'Missing', reason: '未找到对应的节点包目录' }]
  })
  expect(fs.readFile).toHaveBeenCalledWith('/data/user/__manager/cache/222_extension-node-map.json')
})

it('checks prompt-only node types against the local index without losing UI package hints', () => {
  const flow = parseWorkflow({
    workflow: { nodes: [{ id: 1, type: 'Shared', properties: { cnr_id: 'my-pack' } }] },
    prompt: { '1': { class_type: 'Shared' }, '2': { class_type: 'PromptOnly' } }
  })
  const index = { 'https://github.com/owner/missing': [['PromptOnly'], {}] }
  expect(inspectLocalNodes(flow, [], index)).toEqual({
    installed: 0,
    unknown: 0,
    issues: [
      { type: 'Shared', reason: '未找到对应的节点包目录' },
      { type: 'PromptOnly', reason: '未找到对应的节点包目录' }
    ]
  })
})

it('reads saved workflow folders on the execution server and honors user directory overrides', async () => {
  expect(workflowDirectory(app)).toBe('/data/user/default/workflows')
  expect(workflowDirectory({ ...app, params: { userDirectory: 'profiles' } })).toBe(
    '/app/profiles/default/workflows'
  )
  const api = {
    fs: {
      exists: vi.fn().mockResolvedValue(true),
      listDir: vi.fn().mockResolvedValue([
        { name: 'z.json', is_dir: false },
        { name: 'a', is_dir: true },
        { name: 'preview.png', is_dir: false }
      ]),
      stat: vi.fn().mockResolvedValue({ size: 12 }),
      readFile: vi.fn().mockResolvedValue('{"nodes":[{"id":1,"type":"Note"}]}')
    }
  } as unknown as PluginApi
  const listing = await listWorkflowDirectory(api, workflowDirectory(app), ['Folder'])
  expect(listing.map((entry) => entry.name)).toEqual(['a', 'z.json'])
  expect((await readSavedWorkflow(api, listing[1].path, 'z.json')).name).toBe('z.json')
  expect(api.fs.readFile).toHaveBeenCalledWith('/data/user/default/workflows/Folder/z.json')
})
