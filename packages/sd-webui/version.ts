/**
 * SD-WebUI 版本提供者
 */

import type { VersionProvider, VersionPreset } from '@syncshio/kano-plugin-sdk'

/**
 * 自定义版本预设
 * 插件可以定义一些推荐的稳定版本
 */
const VERSION_PRESETS: VersionPreset[] = [
  {
    id: 'stable-1.9',
    name: 'Stable 1.9.4',
    description: '推荐的稳定版本',
    branch: 'master',
    commit: 'v1.9.4',
    isRecommended: true
  },
  {
    id: 'stable-1.8',
    name: 'Stable 1.8.0',
    description: '旧版稳定版本',
    branch: 'master',
    commit: 'v1.8.0'
  }
]

export const versionProvider: VersionProvider = {
  kind: 'git',
  presets: VERSION_PRESETS,

  /**
   * 推荐的远程仓库
   */
  recommendedRemotes: [
    {
      id: 'automatic1111',
      name: 'Automatic1111 (官方)',
      url: 'https://github.com/AUTOMATIC1111/stable-diffusion-webui.git',
      description: '官方仓库',
      isDefault: true
    },
    {
      id: 'vladmandic',
      name: 'Vladmandic (SD.Next)',
      url: 'https://github.com/vladmandic/automatic.git',
      description: '更多后端支持和优化'
    },
    {
      id: 'forge-neo',
      name: 'Forge Neo (Haoming02)',
      url: 'https://github.com/Haoming02/sd-webui-forge-classic.git',
      description: '支持最新模型与 Gradio 4 的 Forge Neo 分支（默认 neo 分支）'
    },
    {
      id: 'forge',
      name: 'Forge (lllyasviel)',
      url: 'https://github.com/lllyasviel/stable-diffusion-webui-forge.git',
      description: 'ControlNet 作者维护的原版 Forge 分支'
    }
  ],

  /**
   * 默认分支
   */
  defaultBranch: 'master'
}
