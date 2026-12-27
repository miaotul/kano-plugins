import { definePlugin } from '@syncshio/kano-plugin-sdk'
import { launchProvider } from './launch'

export default definePlugin({
  app: {
    icon: 'i-lucide-book-open',
    color: '#d97706',
    identifiers: [
      { type: 'file', pattern: 'server.js', weight: 15 },
      { type: 'file', pattern: 'config.yaml', weight: 10 },
      { type: 'folder', pattern: 'public', weight: 5 },
      { type: 'git-remote', pattern: 'SillyTavern/SillyTavern', weight: 25 }
    ],
    async detect(path, api) {
      const entries = await api.fs.listDir(path)
      return (
        entries.some((entry) => entry.name === 'server.js' && !entry.is_dir) &&
        entries.some((entry) => entry.name === 'public' && entry.is_dir)
      )
    },
    async discoverImport() {
      return { suggestedName: 'SillyTavern 酒馆' }
    },
    webview: {
      urlTemplate: 'http://127.0.0.1:{port}',
      defaultPort: 8000,
      portParamId: 'port',
      autoOpen: false
    },
    actions: [
      {
        id: 'webui',
        label: '打开酒馆',
        icon: 'i-lucide-globe',
        kind: 'tab',
        target: 'webview',
        order: 1
      },
      {
        id: 'data-folder',
        label: '角色与对话目录',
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
