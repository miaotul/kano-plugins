import type { CliArgument, LaunchRuleContext } from '@syncshio/kano-plugin-sdk'
import { omniEnvironment } from './omnixpu'
import { sharedModelRoots, managedModelConfig } from './shared-models'

export const DEVICE_ARGS = [
  '--cuda-device',
  '--directml',
  '--oneapi-device-selector',
  '--windows-standalone-build'
]

const DISCRETE_HIP_VRAM_THRESHOLD_MB = 4096

function shouldPinSelectedHipDevice(ctx: LaunchRuleContext): boolean {
  if (ctx.os !== 'windows') return true
  // On Windows, host HIP/DXGI enumeration and PyTorch's bundled rocm_sdk_core
  // amdhip64_7.dll can assign different ordinals when an unsupported Ryzen iGPU
  // coexists with a single discrete Radeon card. Only pin automatically when
  // multiple discrete AMD GPUs are present; otherwise let ROCm pick the GPU
  // naturally (matching official ComfyUI_windows_portable_amd).
  const discreteHipCandidates = (ctx.capabilities?.candidates ?? []).filter(
    (candidate) =>
      candidate.backend === 'hip' &&
      candidate.selectable &&
      candidate.vramMB >= DISCRETE_HIP_VRAM_THRESHOLD_MB
  )
  return discreteHipCandidates.length > 1
}

/** ComfyUI-specific device masks must also be visible to runtime probes. */
export function buildDeviceBindings(ctx: LaunchRuleContext) {
  const args: CliArgument[] = []
  const env = omniEnvironment(ctx)
  if (sharedModelRoots(ctx.params).length) {
    args.push({
      arg: '--extra-model-paths-config',
      values: [{ literal: ctx.resolvePath(managedModelConfig) }]
    })
  }
  if (ctx.getParam('omniXpu')) args.push({ arg: '--windows-standalone-build', format: 'flag' })
  if (ctx.getParam('vramMode') === 'cpu') return { args, env }
  const backend = ctx.selection?.backend
  if (backend === 'cuda' || backend === 'hip' || backend === 'zluda') {
    const devices = ctx.getParam<string>('cudaDevices')
    const defaultDevice = ctx.getParam<number | ''>('defaultDevice')
    const setVisibleDevices = (value: string) => {
      if (backend === 'hip') env.HIP_VISIBLE_DEVICES = value
      else env.CUDA_VISIBLE_DEVICES = env.HIP_VISIBLE_DEVICES = value
    }
    if (devices === 'all') args.push({ arg: '--cuda-device', values: [{ literal: 'all' }] })
    else if (devices) {
      args.push({ arg: '--cuda-device', values: [{ literal: devices }] })
      setVisibleDevices(devices)
    } else if (defaultDevice !== '') {
      const order = Array.from({ length: 32 }, (_, i) => i).filter(
        (i) => i !== Number(defaultDevice)
      )
      order.unshift(Number(defaultDevice))
      setVisibleDevices(order.join(','))
    } else if (backend !== 'hip' || shouldPinSelectedHipDevice(ctx)) {
      const selected = String(ctx.selection?.gpuOrdinal ?? 0)
      args.push({ arg: '--cuda-device', values: [{ literal: selected }] })
      setVisibleDevices(selected)
    }
  } else if (backend === 'directml') {
    args.push({ arg: '--directml', values: [{ literal: ctx.selection?.gpuOrdinal ?? -1 }] })
  } else if (backend === 'level-zero') {
    const selector =
      ctx.getParam<string>('oneapiDeviceSelector') || `level_zero:${ctx.selection?.gpuOrdinal ?? 0}`
    args.push({ arg: '--oneapi-device-selector', values: [{ literal: selector }] })
    env.ONEAPI_DEVICE_SELECTOR = selector
  }
  return { args, env }
}
