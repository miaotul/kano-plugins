import { h, nextTick, reactive, type SetupContext } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AppInstance,
  LaunchSessionEvent,
  LaunchSessionState,
  PluginApi
} from '@syncshio/kano-plugin-sdk'
import { cleanupMountedPluginComponents, mount } from '@syncshio/kano-plugin-sdk/testing'
import RuntimeControls from './RuntimeControls.vue'

vi.mock('@syncshio/kano-plugin-sdk/host', async (load) => ({
  ...(await load<typeof import('@syncshio/kano-plugin-sdk/host')>()),
  Button: {
    props: ['label'],
    setup:
      (p: { label?: string }, { slots }: SetupContext) =>
      () =>
        h('button', slots.default?.() ?? p.label)
  },
  CapacityMeter: {
    props: ['label', 'percent', 'description'],
    setup: (p: { label: string }) => () => h('div', { role: 'meter', 'aria-label': p.label })
  },
  ConfirmDialog: { render: () => null },
  DataList: { render: () => null },
  DataRow: { render: () => null },
  EmptyState: { render: () => null },
  InspectorDrawer: { render: () => null },
  KanoBadge: {
    props: ['label'],
    setup: (p: { label: string }) => () => h('span', p.label)
  },
  KanoIcon: { render: () => h('span') },
  ProgressBar: { render: () => h('div') }
}))

function createMockSession(initialPhase: LaunchSessionState['phase']) {
  let state: LaunchSessionState = {
    phase: initialPhase,
    submitted: true,
    status: 'running',
    logs: []
  }
  const listeners = new Set<(event: LaunchSessionEvent) => void>()
  return {
    handle: {
      id: 'comfy',
      getState: () => state,
      events: {
        on(handler: (event: LaunchSessionEvent) => void) {
          listeners.add(handler)
          return {
            dispose: () => {
              listeners.delete(handler)
            }
          }
        },
        snapshot: () => []
      }
    },
    setPhase(phase: LaunchSessionState['phase']) {
      const previousPhase = state.phase
      state = { ...state, phase }
      for (const listener of listeners) {
        listener({ type: 'phase', phase, previousPhase })
      }
    }
  }
}

beforeEach(() => {
  vi.stubGlobal('document', {
    visibilityState: 'visible',
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  })
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private readonly callback: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() {
        this.callback([{ isIntersecting: true }])
      }
      disconnect() {}
    }
  )
})

afterEach(() => {
  cleanupMountedPluginComponents()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('ComfyUI RuntimeControls startup state', () => {
  it('shows startup waiting state without polling or error while probing service readiness, then polls once ready', async () => {
    const session = createMockSession('probing-ready')
    const getJson = vi
      .fn()
      .mockResolvedValueOnce({
        devices: [
          {
            type: 'cuda',
            name: 'RTX 4090',
            vram_total: 24 * 1024 ** 3,
            vram_free: 22 * 1024 ** 3
          }
        ]
      })
      .mockResolvedValueOnce({ queue_running: [], queue_pending: [] })
    const websocket = vi.fn(() => new Promise<void>(() => {}))
    const app = reactive({
      id: 'comfy',
      name: 'ComfyUI',
      pluginId: 'comfyui',
      path: '/comfy',
      params: { port: 8188 },
      status: 'running' as const,
      executionId: 'exec-1',
      webUrl: 'http://127.0.0.1:8188'
    }) as AppInstance
    const api = {
      http: { getJson, postJson: vi.fn(), websocket },
      sessions: { launch: { get: () => session.handle } },
      ui: {
        notifyDesktop: vi.fn(),
        toast: { success: vi.fn(), error: vi.fn(), exception: vi.fn() }
      }
    } as unknown as PluginApi

    const root = mount(RuntimeControls, { app, api })
    await nextTick()

    expect(root.content).toContain('等待服务启动…')
    expect(root.content).not.toContain('状态读取失败')
    expect(root.content).not.toContain('释放显存')
    expect(getJson).not.toHaveBeenCalled()
    expect(websocket).not.toHaveBeenCalled()

    session.setPhase('ready')
    await vi.waitFor(() => {
      expect(getJson).toHaveBeenCalledWith('http://127.0.0.1:8188/system_stats')
      expect(getJson).toHaveBeenCalledWith('http://127.0.0.1:8188/queue')
      expect(root.content).toContain('运行中 0 · 排队 0')
      expect(root.content).toContain('释放显存')
      expect(root.content).not.toContain('等待服务启动…')
    })
  })

  it('shows a calm waiting message instead of a raw network error when readiness probe timed out before first snapshot', async () => {
    const session = createMockSession('readiness-failed')
    const getJson = vi.fn().mockRejectedValue(new Error('执行端未能完成网络请求'))
    const app = reactive({
      id: 'comfy',
      name: 'ComfyUI',
      pluginId: 'comfyui',
      path: '/comfy',
      params: { port: 8188 },
      status: 'running' as const,
      executionId: 'exec-2',
      webUrl: 'http://127.0.0.1:8188'
    }) as AppInstance
    const api = {
      http: { getJson, postJson: vi.fn(), websocket: vi.fn(() => new Promise<void>(() => {})) },
      sessions: { launch: { get: () => session.handle } },
      ui: {
        notifyDesktop: vi.fn(),
        toast: { success: vi.fn(), error: vi.fn(), exception: vi.fn() }
      }
    } as unknown as PluginApi

    const root = mount(RuntimeControls, { app, api })
    await nextTick()
    await Promise.resolve()
    await nextTick()

    expect(root.content).toContain('服务尚未就绪，连接建立后自动更新…')
    expect(root.content).not.toContain('状态读取失败')
    expect(root.content).not.toContain('释放显存')
  })
})
