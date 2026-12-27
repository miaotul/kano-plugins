/**
 * SD-WebUI 模型提供者
 */

import type { ModelProvider } from '@syncshio/kano-plugin-sdk'

export const modelProvider: ModelProvider = {
  categories: [
    {
      id: 'checkpoint',
      marketTypes: ['checkpoint'],
      label: 'Checkpoints',
      icon: 'i-lucide-box',
      paths: ['models/Stable-diffusion'],
      extensions: ['.safetensors', '.ckpt', '.pt']
    },
    {
      id: 'lora',
      marketTypes: ['lora', 'lycoris'],
      label: 'LoRA',
      icon: 'i-lucide-layers',
      paths: ['models/Lora'],
      extensions: ['.safetensors', '.pt']
    },
    {
      id: 'vae',
      marketTypes: ['vae'],
      label: 'VAE',
      icon: 'i-lucide-paintbrush',
      paths: ['models/VAE'],
      extensions: ['.safetensors', '.pt']
    },
    {
      id: 'embedding',
      marketTypes: ['embedding'],
      label: 'Embeddings',
      icon: 'i-lucide-text',
      paths: ['embeddings'],
      extensions: ['.safetensors', '.pt', '.bin']
    },
    {
      id: 'controlnet',
      marketTypes: ['controlnet'],
      label: 'ControlNet',
      icon: 'i-lucide-move-3d',
      paths: ['extensions/sd-webui-controlnet/models', 'models/ControlNet'],
      extensions: ['.safetensors', '.pth']
    },
    {
      id: 'upscaler',
      marketTypes: ['upscaler'],
      label: 'Upscalers',
      icon: 'i-lucide-maximize-2',
      paths: ['models/ESRGAN', 'models/RealESRGAN', 'models/SwinIR'],
      extensions: ['.pth', '.pt']
    },
    {
      id: 'hypernetwork',
      marketTypes: ['hypernetwork'],
      label: 'Hypernetworks',
      icon: 'i-lucide-network',
      paths: ['models/hypernetworks'],
      extensions: ['.pt']
    },
    {
      id: 'text_encoder',
      label: '文本编码器 (Forge)',
      icon: 'i-lucide-type',
      paths: ['models/text_encoder', 'models/clip'],
      extensions: ['.safetensors', '.pt', '.bin', '.gguf']
    },
    {
      id: 'unet',
      marketTypes: ['checkpoint'],
      label: 'UNet / 扩散模型 (Forge)',
      icon: 'i-lucide-layers',
      paths: ['models/unet', 'models/diffusion_models'],
      extensions: ['.safetensors', '.pt', '.gguf']
    },
    {
      id: 'adetailer',
      label: 'ADetailer 检测模型',
      icon: 'i-lucide-scan-face',
      paths: ['models/adetailer'],
      extensions: ['.pt', '.safetensors', '.onnx']
    },
    {
      id: 'diffusers',
      label: 'Diffusers',
      icon: 'i-lucide-folder-tree',
      paths: ['models/diffusers'],
      extensions: []
    }
  ]
}
