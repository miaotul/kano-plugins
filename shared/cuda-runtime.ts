import type { LaunchFacts, LaunchResolvedBackendCandidate } from '@syncshio/kano-plugin-sdk'

function version(value?: string) {
  const match = value?.trim().match(/^(\d+)(?:\.(\d+))?/)
  return match ? { major: Number(match[1]), minor: Number(match[2] ?? 0) } : undefined
}

export function cudaRuntimeIssue(
  facts: LaunchFacts,
  candidate: LaunchResolvedBackendCandidate,
  details: Record<string, unknown> | undefined,
  torchCuda: string | undefined
): { kind: 'architecture' | 'driver'; message: string; suggestion: string } | undefined {
  const build = version(torchCuda)
  if (!build || details?.torch === false || details?.unmasked_cuda_available === true) return

  // The effective first device can differ from the saved GPU after visibility overrides.
  const ordinal = facts.execution?.env?.CUDA_VISIBLE_DEVICES?.split(',')[0].trim()
  const gpu = facts.host.gpus.find(
    (item) =>
      item.vendor === 'nvidia' &&
      (ordinal !== undefined
        ? String(item.ordinal) === ordinal
        : candidate.gpuId
          ? item.id === candidate.gpuId
          : item.ordinal === candidate.gpuOrdinal)
  )
  const capability =
    typeof details?.cuda_compute_capability === 'string'
      ? details.cuda_compute_capability
      : gpu?.computeCapability
  const cc = version(capability)
  // Device enumeration can succeed even when the wheel lacks compatible kernels.
  if (cc && build.major >= 13 && (cc.major < 7 || (cc.major === 7 && cc.minor < 5))) {
    return {
      kind: 'architecture',
      message: `当前显卡架构（算力 ${capability}）不受 CUDA ${torchCuda} 支持`,
      suggestion:
        'CUDA 13 起需要算力 7.5 及以上的显卡。请切换到支持当前显卡的 CUDA 12.6 版 PyTorch 环境，或改用 CPU'
    }
  }
  const blackwell = cc && cc.major >= 10
  if (blackwell && (build.major < 12 || (build.major === 12 && build.minor < 8))) {
    return {
      kind: 'architecture',
      message: `当前显卡（算力 ${capability}）无法使用 CUDA ${torchCuda} 版 PyTorch`,
      suggestion: '请切换到支持当前显卡的 CUDA 12.8 或更高版本的 PyTorch 环境，并安装匹配的驱动'
    }
  }

  // CUDA supports minor version compatibility. A successful probe also wins over
  // a stale host snapshot or a forward-compatibility driver in the app environment.
  const cuda = facts.host.backends.cuda
  const driver = version(cuda?.driverSupportedVersion)
  if (!driver || driver.major >= build.major || details?.cuda_available === true) return
  const driverLabel = cuda?.driverVersion?.trim() ? ` ${cuda.driverVersion.trim()} ` : ''
  const upgrade = build.major === 13 && build.minor === 0 ? '（580 或更高）' : ''
  const alternative =
    !blackwell && build.major >= 13 && driver.major === 12
      ? '或切换到兼容的 CUDA 12.6 版 PyTorch 环境'
      : '或改用 CPU'
  return {
    kind: 'driver',
    message: `当前 NVIDIA 驱动${driverLabel}支持 CUDA ${cuda?.driverSupportedVersion}，低于 PyTorch 使用的 CUDA ${torchCuda}`,
    suggestion: `请升级至支持 CUDA ${torchCuda} 的 NVIDIA 驱动${upgrade}后重启，${alternative}`
  }
}
