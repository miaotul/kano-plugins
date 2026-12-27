import { definePlugin } from '@syncshio/kano-plugin-sdk'
import { launchProvider } from './launch'

export default definePlugin({
  app: {
    icon: 'i-lucide-sparkles',
    color: '#ec4899',
    identifiers: [
      { type: 'file', pattern: 'Cherry-Studio-Portable.exe', weight: 40 },
      { type: 'file', pattern: 'Cherry Studio.exe', weight: 40 }
    ],
    async discoverImport(path, api) {
      const portable = api.launch.resolvePath(path, 'Cherry-Studio-Portable.exe')
      const installed = api.launch.resolvePath(path, 'Cherry Studio.exe')
      const executable = (await api.fs.exists(portable))
        ? 'Cherry-Studio-Portable.exe'
        : (await api.fs.exists(installed))
          ? 'Cherry Studio.exe'
          : 'Cherry-Studio-Portable.exe'
      return {
        suggestedName: 'Cherry Studio',
        initialParams: { executable }
      }
    },
    actions: [
      {
        id: 'data-folder',
        label: '本地数据目录',
        icon: 'i-lucide-folder',
        kind: 'folder',
        target: 'data',
        order: 1
      },
      {
        id: 'settings',
        label: '启动参数',
        icon: 'i-lucide-settings',
        kind: 'tab',
        target: 'settings',
        order: 2
      }
    ],
    launchProvider
  }
})
