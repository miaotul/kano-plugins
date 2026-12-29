import {
  connectOutputGallery,
  connectRecipeStudio,
  definePlugin,
  SharedModelDirectories,
  type PluginAppContribution,
  type PluginLaunchParticipant
} from '@syncshio/kano-plugin-sdk'
import { launchProvider } from './launch'
import { modelProvider } from './models'
import { extensionProvider, extensionMarketProvider } from './extensions'
import { versionProvider } from './version'
import { discoverImport } from './discover-import'
import { sdGallerySource } from './gallery-source'
import { createPortableGitLaunchParticipant } from './portable-git'
import { detectForgeVersionFromSource } from './types'

export function createForgeForkDetectionParticipant(): PluginLaunchParticipant {
  return {
    id: 'forge-fork-detect',
    order: -500,
    filter: { pluginIds: ['sd-webui'] },
    async collectFacts(ctx) {
      const versionFile = ctx.api.launch.resolvePath(
        ctx.facts.app.path,
        'modules_forge/forge_version.py'
      )
      try {
        if (!(await ctx.api.fs.exists(versionFile))) return
        const detected = detectForgeVersionFromSource(await ctx.api.fs.readFile(versionFile))
        if (!detected) return
        ctx.facts.repo = {
          commit: ctx.facts.repo?.commit ?? '',
          commitShort: ctx.facts.repo?.commitShort ?? '',
          branch: ctx.facts.repo?.branch || (detected === 'forge-neo' ? 'neo' : 'classic'),
          tags: ctx.facts.repo?.tags ?? [],
          remoteUrl: ctx.facts.repo?.remoteUrl ?? '',
          commitOrder: ctx.facts.repo?.commitOrder,
          forkId: detected
        }
      } catch {
        // Keep Git-based fork detection when the Forge version marker cannot be read.
      }
    }
  }
}

const appContribution: PluginAppContribution = {
  icon: 'i-lucide-image',
  color: '#6366f1',
  identifiers: [
    { type: 'file', pattern: 'launch.py', weight: 10 },
    { type: 'file', pattern: 'webui.py', weight: 8 },
    { type: 'folder', pattern: 'modules', weight: 5 },
    { type: 'git-remote', pattern: 'AUTOMATIC1111/stable-diffusion-webui', weight: 20 },
    { type: 'git-remote', pattern: 'vladmandic/automatic', weight: 20 },
    { type: 'git-remote', pattern: 'lllyasviel/stable-diffusion-webui-forge', weight: 20 },
    { type: 'git-remote', pattern: 'Haoming02/sd-webui-forge-classic', weight: 20 }
  ],
  async detect(path, api) {
    const entries = await api.fs.listDir(path)
    return (
      entries.some((entry) => entry.name === 'launch.py' && !entry.is_dir) &&
      entries.some((entry) => entry.name === 'models' && entry.is_dir)
    )
  },
  webview: {
    urlTemplate: 'http://127.0.0.1:{port}',
    defaultPort: 7860,
    portParamId: 'port',
    autoOpen: false
  },
  actions: [
    {
      id: 'models',
      label: '模型管理',
      icon: 'i-lucide-box',
      kind: 'tab',
      target: 'model-library',
      order: 1
    },
    {
      id: 'extensions',
      label: '扩展管理',
      icon: 'i-lucide-puzzle',
      kind: 'tab',
      target: 'extension-management',
      order: 2
    },
    {
      id: 'models-folder',
      label: '模型目录',
      icon: 'i-lucide-folder',
      kind: 'folder',
      target: 'models',
      order: 4
    },
    {
      id: 'model-market',
      label: '模型市场',
      icon: 'i-lucide-download',
      run: (app, api) => api.models.openMarket('', app.id),
      order: 5
    },
    {
      id: 'settings',
      label: '启动配置',
      icon: 'i-lucide-settings',
      kind: 'tab',
      target: 'settings',
      order: 6
    }
  ],
  python: { minVersion: '3.10', maxVersion: '3.13' },
  discoverImport,
  launchProvider,
  modelProvider,
  extensionProvider,
  extensionMarketProvider,
  versionProvider
}

export const sdWebuiPlugin = definePlugin({
  app: appContribution,
  launchParticipants: [
    createForgeForkDetectionParticipant(),
    createPortableGitLaunchParticipant('sd-webui')
  ],
  activate(api) {
    connectOutputGallery(api, sdGallerySource)
    connectRecipeStudio(api, {
      pluginId: 'sd-webui',
      listApps: () =>
        api.apps.list().map((instance) => {
          const rawPython = instance.pythonPath || instance.params?.pythonPath
          return {
            appId: instance.id,
            appName: instance.name,
            pluginId: 'sd-webui',
            appPath: instance.path,
            pythonPath: typeof rawPython === 'string' ? rawPython : '',
            extensionDirectory: 'extensions',
            extensionLabel: '扩展插件',
            defaultRemoteUrl: 'https://github.com/AUTOMATIC1111/stable-diffusion-webui.git',
            defaultTags: ['SD WebUI', '整合包'],
            icon: 'i-lucide-image',
            color: '#6366f1',
            modelDirectories: (modelProvider.categories ?? []).map((cat) => ({
              label: `${cat.id}（${cat.label}）`,
              value: cat.paths[0] || cat.id
            })),
            exportParams: instance.params
          }
        })
    })
    api.services.provide(SharedModelDirectories, {
      list: () =>
        api.apps.list().map(({ id, name, path }) => ({ appId: id, name, path, layout: 'sd-webui' }))
    })
  }
})

export default sdWebuiPlugin
