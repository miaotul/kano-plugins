import { definePlugin, LlmEndpoints } from '@syncshio/kano-plugin-sdk'
import { launchProvider, serverUrl } from './launch'

export default definePlugin({
  app: {
    icon: 'i-lucide-brain-circuit',
    color: '#10b981',
    identifiers: [
      { type: 'file', pattern: 'ollama.exe', weight: 40 },
      { type: 'file', pattern: 'ollama', weight: 40 }
    ],
    async discoverImport(path, api) {
      const modelsSibling = api.launch.resolvePath(path, '../Ollama_Models')
      const hasSiblingModels = await api.fs.exists(modelsSibling)
      return {
        suggestedName: 'Ollama 本地大模型',
        initialParams: {
          executable: api.launch.isWindowsPlatform() ? 'ollama.exe' : 'ollama',
          ...(hasSiblingModels ? { modelsDir: '../Ollama_Models' } : {})
        }
      }
    },
    actions: [
      {
        id: 'settings',
        label: '模型与显存配置',
        icon: 'i-lucide-settings',
        kind: 'tab',
        target: 'settings',
        order: 1
      }
    ],
    launchProvider
  },
  activate(api) {
    api.services.provide(LlmEndpoints, {
      providerId: api.meta.getPluginId(),
      list: () =>
        api.apps.list().map((app) => ({
          id: app.id,
          name: app.name,
          status: app.status,
          baseURL: new URL('/v1', app.webUrl || serverUrl(app.params)).href,
          requiresApiKey: false
        })),
      getApiKey: () => undefined
    })
  }
})
