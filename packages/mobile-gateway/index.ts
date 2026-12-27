import { definePlugin } from '@syncshio/kano-plugin-sdk'
import { launchProvider } from './launch'

export default definePlugin({
  app: {
    icon: 'i-lucide-smartphone',
    color: '#0ea5e9',
    identifiers: [
      { type: 'file', pattern: 'gateway.py', weight: 30 },
      { type: 'file', pattern: 'native_apps.py', weight: 20 },
      { type: 'file', pattern: 'start-easytier.ps1', weight: 20 }
    ],
    async detect(path, api) {
      const entries = await api.fs.listDir(path)
      return (
        entries.some((entry) => entry.name === 'gateway.py' && !entry.is_dir) &&
        entries.some((entry) => entry.name === 'native_apps.py' && !entry.is_dir)
      )
    },
    async discoverImport() {
      return {
        suggestedName: '手机 AI 联动网关'
      }
    },
    webview: {
      urlTemplate: 'http://127.0.0.1:{port}',
      defaultPort: 8787,
      portParamId: 'port',
      autoOpen: false
    },
    actions: [
      {
        id: 'portal',
        label: '手机门户预览',
        icon: 'i-lucide-smartphone',
        kind: 'tab',
        target: 'webview',
        order: 1
      },
      {
        id: 'data-folder',
        label: 'EasyTier 配置与日志',
        icon: 'i-lucide-folder',
        kind: 'folder',
        target: 'data',
        order: 2
      },
      {
        id: 'settings',
        label: '启动参数',
        icon: 'i-lucide-settings',
        kind: 'tab',
        target: 'settings',
        order: 3
      }
    ],
    launchProvider
  }
})
