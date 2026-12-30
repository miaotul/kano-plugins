import { afterEach, expect, it, vi } from 'vitest'
import {
  button,
  cleanupMountedPluginComponents,
  click,
  mount
} from '@syncshio/kano-plugin-sdk/testing'
import OutputPreview from './OutputPreview.vue'
import type { OutputFile } from './output-gallery'

const imgA: OutputFile = {
  id: '/out/a.png',
  name: 'a.png',
  path: '/out/a.png',
  size: 102400,
  modified: '2026-12-28T10:00:00Z',
  modifiedTime: 1798452000000,
  kind: 'image',
  width: 1920,
  height: 1080,
  favorite: false
}

const imgB: OutputFile = {
  id: '/out/b.png',
  name: 'b.png',
  path: '/out/b.png',
  size: 204800,
  modified: '2026-12-28T11:00:00Z',
  modifiedTime: 1798455600000,
  kind: 'image',
  width: 1024,
  height: 1536,
  favorite: false
}

afterEach(() => {
  cleanupMountedPluginComponents()
})

it('places UI panel toggles in top menu, image/file ops in footer menu, and exposes direct Compare with A button', async () => {
  const onSetCompareA = vi.fn()
  const onCompareWithA = vi.fn()
  const onCompareNext = vi.fn()
  const onRename = vi.fn()

  const api = {
    gallery: {
      scan: vi.fn(),
      getDetail: vi.fn(async (path: string) => ({
        file: path === imgA.path ? imgA : imgB,
        metadata: { source_format: 'comfyui' }
      }))
    },
    fs: {
      mediaFileUrl: (path: string) => `http://127.0.0.1/media/file?path=${encodeURIComponent(path)}`
    },
    shell: { showItemInFolder: vi.fn() },
    ui: { toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), exception: vi.fn() } }
  }

  // Case 1: no Compare A pinned yet -> footer shows "设为对比 A", menus contain expected items.
  const rootA = mount(OutputPreview, {
    api,
    instanceId: 'comfy',
    gallerySource: { root: '/out', describe: () => ({}) },
    item: imgA,
    items: [imgA, imgB],
    currentIndex: 0,
    hasPrevious: false,
    hasNext: true,
    rpcAvailable: true,
    comparePin: null,
    onSetCompareA,
    onCompareWithA,
    onCompareNext,
    onRename
  })

  const viewMenu = rootA.find((n) => n.props['aria-label'] === '视图选项')!
  expect(viewMenu.content).toContain('隐藏信息栏')
  expect(viewMenu.content).toContain('隐藏缩略图条')

  // Toggling UI panels through the top secondary menu hides inspector and filmstrip.
  await click(button(viewMenu, '隐藏信息栏'))
  expect(
    rootA.find((n) => n.tag === 'aside' && n.props['aria-label'] === '资产信息')
  ).toBeUndefined()
  await click(button(viewMenu, '隐藏缩略图条'))
  expect(rootA.find((n) => n.props['aria-label'] === '附近资产')).toBeUndefined()

  const footerMenu = rootA.find((n) => n.props['aria-label'] === '更多操作')!
  expect(footerMenu.content).toContain('复制图片')
  expect(footerMenu.content).toContain('与下一张对比')
  expect(footerMenu.content).toContain('重命名…')
  expect(footerMenu.content).toContain('移动到目录…')
  await click(button(footerMenu, '与下一张对比'))
  expect(onCompareNext).toHaveBeenCalledTimes(1)
  await click(button(footerMenu, '重命名…'))
  expect(onRename).toHaveBeenCalledWith(imgA)

  await click(button(rootA, '设为对比 A'))
  expect(onSetCompareA).toHaveBeenCalledWith(imgA)

  cleanupMountedPluginComponents()

  // Case 2: imgA is already pinned as Compare A and preview is on imgB -> direct "与 A 对比" button appears.
  const rootB = mount(OutputPreview, {
    api,
    instanceId: 'comfy',
    gallerySource: { root: '/out', describe: () => ({}) },
    item: imgB,
    items: [imgA, imgB],
    currentIndex: 1,
    hasPrevious: true,
    hasNext: false,
    rpcAvailable: true,
    comparePin: imgA,
    onSetCompareA,
    onCompareWithA,
    onCompareNext,
    onRename
  })

  await click(button(rootB, '与 A 对比'))
  expect(onCompareWithA).toHaveBeenCalledWith(imgB)
  const footerMenuB = rootB.find((n) => n.props['aria-label'] === '更多操作')!
  expect(footerMenuB.content).toContain('设为新的对比 A')
  expect(footerMenuB.content).toContain('清除对比 A')
})
