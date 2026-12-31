export type OfficialMirrorCategory = 'comfyui' | 'sd-webui' | 'shared'

export const OFFICIAL_MIRROR_CATEGORY_LABELS: Readonly<Record<OfficialMirrorCategory, string>> = {
  comfyui: 'ComfyUI',
  'sd-webui': 'SD WebUI',
  shared: '通用依赖'
}

export interface OfficialRepoMirror {
  readonly id: string
  readonly label: string
  readonly name: string
  readonly category: OfficialMirrorCategory
  readonly source: string
  readonly sourceAliases?: readonly string[]
  readonly mirror: string
  readonly provider: string
}

/**
 * Curated official repository mirrors synced and maintained for Kano users.
 * Matches canonical upstream repositories and rewrites transport URLs only
 * (local `.git/config` keeps the upstream `origin`).
 */
export const OFFICIAL_REPO_MIRRORS: readonly OfficialRepoMirror[] = [
  {
    id: 'comfyui-jihulab',
    label: 'ComfyUI（极狐镜像）',
    name: 'ComfyUI',
    category: 'comfyui',
    source: 'https://github.com/comfyanonymous/ComfyUI',
    sourceAliases: ['https://github.com/Comfy-Org/ComfyUI'],
    mirror: 'https://jihulab.com/hanamizuki/comfyui.git',
    provider: '极狐 GitLab'
  },
  {
    id: 'comfyui-manager-jihulab',
    label: 'ComfyUI-Manager（极狐镜像）',
    name: 'ComfyUI-Manager',
    category: 'comfyui',
    source: 'https://github.com/Comfy-Org/ComfyUI-Manager',
    sourceAliases: ['https://github.com/ltdrdata/ComfyUI-Manager'],
    mirror: 'https://jihulab.com/hunter0726/comfyui-manager.git',
    provider: '极狐 GitLab'
  },
  {
    id: 'comfyui-controlnet-aux-jihulab',
    label: 'comfyui_controlnet_aux（极狐镜像）',
    name: 'comfyui_controlnet_aux',
    category: 'comfyui',
    source: 'https://github.com/Fannovel16/comfyui_controlnet_aux',
    mirror: 'https://jihulab.com/hunter0726/comfyui_controlnet_aux.git',
    provider: '极狐 GitLab'
  },
  {
    id: 'sd-webui-jihulab',
    label: 'Stable Diffusion WebUI（极狐镜像）',
    name: 'Stable Diffusion WebUI',
    category: 'sd-webui',
    source: 'https://github.com/AUTOMATIC1111/stable-diffusion-webui',
    mirror: 'https://jihulab.com/hanamizuki/stable-diffusion-webui.git',
    provider: '极狐 GitLab'
  },
  {
    id: 'sd-webui-assets-jihulab',
    label: 'SD WebUI Assets（极狐镜像）',
    name: 'SD WebUI Assets',
    category: 'sd-webui',
    source: 'https://github.com/AUTOMATIC1111/stable-diffusion-webui-assets',
    mirror: 'https://jihulab.com/hanamizuki/stable-diffusion-webui-assets.git',
    provider: '极狐 GitLab'
  },
  {
    id: 'sd-webui-forge-classic-jihulab',
    label: 'SD WebUI Forge Classic / Neo（极狐镜像）',
    name: 'SD WebUI Forge Classic / Neo',
    category: 'sd-webui',
    source: 'https://github.com/Haoming02/sd-webui-forge-classic',
    mirror: 'https://jihulab.com/hanamizuki/sd-webui-forge-classic.git',
    provider: '极狐 GitLab'
  },
  {
    id: 'sd-webui-forge-jihulab',
    label: 'SD WebUI Forge（极狐镜像）',
    name: 'SD WebUI Forge',
    category: 'sd-webui',
    source: 'https://github.com/lllyasviel/stable-diffusion-webui-forge',
    mirror: 'https://jihulab.com/hanamizuki/stable-diffusion-webui-forge.git',
    provider: '极狐 GitLab'
  },
  {
    id: 'stablediffusion-jihulab',
    label: 'Stable Diffusion（极狐镜像）',
    name: 'Stable Diffusion',
    category: 'sd-webui',
    source: 'https://github.com/w-e-w/stablediffusion',
    sourceAliases: ['https://github.com/Stability-AI/stablediffusion'],
    mirror: 'https://jihulab.com/hunter0726/stablediffusion.git',
    provider: '极狐 GitLab'
  },
  {
    id: 'k-diffusion-jihulab',
    label: 'k-diffusion（极狐镜像）',
    name: 'k-diffusion',
    category: 'sd-webui',
    source: 'https://github.com/crowsonkb/k-diffusion',
    mirror: 'https://jihulab.com/hunter0726/k-diffusion.git',
    provider: '极狐 GitLab'
  },
  {
    id: 'blip-jihulab',
    label: 'BLIP（极狐镜像）',
    name: 'BLIP',
    category: 'sd-webui',
    source: 'https://github.com/salesforce/BLIP',
    mirror: 'https://jihulab.com/hunter0726/BLIP.git',
    provider: '极狐 GitLab'
  },
  {
    id: 'clip-jihulab',
    label: 'OpenAI CLIP（极狐镜像）',
    name: 'OpenAI CLIP',
    category: 'shared',
    source: 'https://github.com/openai/CLIP',
    mirror: 'https://jihulab.com/hunter0726/CLIP.git',
    provider: '极狐 GitLab'
  },
  {
    id: 'open-clip-jihulab',
    label: 'OpenCLIP（极狐镜像）',
    name: 'OpenCLIP',
    category: 'shared',
    source: 'https://github.com/mlfoundations/open_clip',
    mirror: 'https://jihulab.com/hunter0726/open_clip.git',
    provider: '极狐 GitLab'
  }
]
