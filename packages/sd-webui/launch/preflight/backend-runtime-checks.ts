import type {
  LaunchCheckResult,
  LaunchFacts,
  LaunchResolvedBackendCandidate
} from '@syncshio/kano-plugin-sdk'
import { createLaunchCheck } from '@syncshio/kano-plugin-sdk/host'

import { getPythonProbeDetails as getProbeDetails } from '@syncshio/kano-plugin-sdk/host'

import type { PythonProbeResult } from '@syncshio/kano-plugin-sdk'

import { getRuntimePackageVersion } from '@syncshio/kano-plugin-sdk/host'

import { CudaAllocatorBackend, isForgeNeoFork, XAttnOptimization } from '../../types'
import {
  applyLaunchParamAction,
  openPythonSettingsAction,
  switchToCpuBackendAction
} from './actions'
import { parseMajorVersion, readProbeBoolean, readProbeString } from './probe-values'
import { cudaRuntimeIssue } from '../../../../shared/cuda-runtime'

export type RuntimeProbes = Partial<
  Record<
    'torch-runtime' | 'onnxruntime-cuda' | 'cuda-malloc-async' | 'xformers-flash-attn' | 'sdp',
    PythonProbeResult
  >
>

function readTorchInitReason(
  details: Record<string, unknown> | undefined,
  stderr?: string,
  includeHipErrors = false
): string {
  const probeError = readProbeString(details, 'error')?.trim()
  if (probeError) return probeError.length > 160 ? `${probeError.slice(0, 159)}…` : probeError

  if (includeHipErrors) {
    const hipErrorName = readProbeString(details, 'hip_error_name')?.trim()
    const hipErrorString = readProbeString(details, 'hip_error_string')?.trim()
    if (hipErrorName || hipErrorString) {
      const reason = `${hipErrorName || hipErrorString}${hipErrorString && hipErrorName && hipErrorString !== hipErrorName ? `: ${hipErrorString}` : ''}`
      return reason.length > 160 ? `${reason.slice(0, 159)}…` : reason
    }
  }

  const rawWarnings = Array.isArray(details?.cuda_warnings) ? details.cuda_warnings : []
  const firstWarning = rawWarnings.find(
    (item): item is string => typeof item === 'string' && item.trim().length > 0
  )
  const stderrLine = stderr
    ?.split(/\r?\n/)
    .map((item) => item.trim())
    .find((item) => /hip|rocm|cuda|driver|device|error|warning/i.test(item))
  const detailReason = firstWarning || stderrLine || ''
  return detailReason.length > 160 ? `${detailReason.slice(0, 159)}…` : detailReason
}

function checkCudaRuntime(
  facts: LaunchFacts,
  candidate: LaunchResolvedBackendCandidate,
  probes: RuntimeProbes
): LaunchCheckResult[] {
  const runtimeKnown = facts.runtime.status === 'collected'
  const torchProbeDetails = getProbeDetails(probes['torch-runtime'])
  const onnxProbeDetails = getProbeDetails(probes['onnxruntime-cuda'])
  const torchCudaVersion =
    torchProbeDetails?.cuda_version === null
      ? undefined
      : readProbeString(torchProbeDetails, 'cuda_version') || facts.runtime.torch?.cudaVersion
  const onnxUseCuda =
    readProbeBoolean(onnxProbeDetails, 'use_cuda') ?? facts.runtime.onnxruntime?.useCuda ?? false
  const hasIncompleteCudaProbe = Boolean(
    (probes['torch-runtime'] && !torchProbeDetails) ||
    (probes['onnxruntime-cuda'] && !onnxProbeDetails)
  )
  const checks: LaunchCheckResult[] = []
  const cudaAvailable = readProbeBoolean(torchProbeDetails, 'cuda_available')
  const hasCudaRuntimeEvidence = Boolean(torchProbeDetails || onnxProbeDetails || runtimeKnown)
  const hasPrimaryCudaEvidence = Boolean(torchProbeDetails || runtimeKnown)
  const cudaRuntimeReady = cudaAvailable === true || Boolean(torchCudaVersion) || onnxUseCuda

  const issue = cudaRuntimeIssue(facts, candidate, torchProbeDetails, torchCudaVersion)
  if (issue) {
    checks.push(
      createLaunchCheck(
        issue.kind === 'driver' ? 'sd-webui-cuda-driver-version' : 'sd-webui-cuda-architecture',
        'runtime',
        false,
        'error',
        issue.message,
        issue.suggestion,
        [openPythonSettingsAction(), switchToCpuBackendAction()]
      )
    )
  } else if (cudaAvailable === false && torchCudaVersion) {
    const unmaskedAvailable = readProbeBoolean(torchProbeDetails, 'unmasked_cuda_available')
    const clippedReason = readTorchInitReason(torchProbeDetails, probes['torch-runtime']?.stderr)
    checks.push(
      createLaunchCheck(
        'sd-webui-cuda-runtime-missing',
        'runtime',
        false,
        'error',
        unmaskedAvailable
          ? '当前设备序号限制导致 PyTorch 无法识别 NVIDIA GPU'
          : `已检测到 CUDA ${torchCudaVersion} 版 PyTorch，但未能初始化 NVIDIA GPU${clippedReason ? `（${clippedReason}）` : ''}`,
        unmaskedAvailable
          ? '请移除环境变量中的设备限制，或检查 CUDA 设备序号配置'
          : `请确认 NVIDIA 显卡驱动与 CUDA ${torchCudaVersion} 兼容并重启，或在 Python 管理中切换到匹配的 PyTorch 环境`,
        [openPythonSettingsAction(), switchToCpuBackendAction()]
      )
    )
  } else if (cudaAvailable === false || (hasPrimaryCudaEvidence && !cudaRuntimeReady)) {
    checks.push(
      createLaunchCheck(
        'sd-webui-cuda-runtime-missing',
        'runtime',
        false,
        'error',
        '当前 Python 环境未检测到 CUDA 版 torch/onnxruntime，CUDA backend 无法完成闭环',
        '请确认该环境已安装 CUDA 版 PyTorch，或切换到 CPU 后端',
        [openPythonSettingsAction(), switchToCpuBackendAction()]
      )
    )
  } else if (hasCudaRuntimeEvidence && cudaRuntimeReady) {
    checks.push(
      createLaunchCheck(
        'sd-webui-cuda-runtime-ready',
        'runtime',
        true,
        'info',
        '已检测到 CUDA 版 Python 包'
      )
    )
  } else if (hasIncompleteCudaProbe) {
    checks.push(
      createLaunchCheck(
        'sd-webui-cuda-runtime-probe-incomplete',
        'runtime',
        false,
        'warning',
        'CUDA runtime 探测未返回可解析详情，暂不能提前确认 torch/onnxruntime 状态',
        '请重新探测当前 Python 环境；如果仍失败，再检查 Python 依赖或切换后端',
        [openPythonSettingsAction()]
      )
    )
  }

  const torchCudaMajor = parseMajorVersion(torchCudaVersion)
  const onnxCudaMajor = parseMajorVersion(
    readProbeString(onnxProbeDetails, 'cuda_version') || facts.runtime.onnxruntime?.cudaVersion
  )
  if (
    onnxUseCuda &&
    torchCudaMajor !== undefined &&
    onnxCudaMajor !== undefined &&
    torchCudaMajor !== onnxCudaMajor
  ) {
    checks.push(
      createLaunchCheck(
        'sd-webui-onnxruntime-cuda-mismatch',
        'runtime',
        false,
        'warning',
        `torch CUDA ${torchCudaMajor} 与 onnxruntime CUDA ${onnxCudaMajor} 主版本不一致，可能导致部分扩展或推理链路异常`,
        '建议统一安装同一 CUDA 主版本构建的 torch 与 onnxruntime-gpu',
        [openPythonSettingsAction()]
      )
    )
  }

  const allocator = facts.params['cudaAllocatorBackend'] as CudaAllocatorBackend | undefined

  if (allocator === CudaAllocatorBackend.CudaMallocAsync && !candidate.features.memoryPools) {
    checks.push(
      createLaunchCheck(
        'sd-webui-cuda-allocator-unsupported',
        'runtime',
        false,
        'error',
        '当前 GPU/CUDA runtime 不支持 cudaMallocAsync，但参数里已经选择了该分配器',
        '请将 CUDA 内存分配器改回原生分配器',
        [
          applyLaunchParamAction(
            'cudaAllocatorBackend',
            CudaAllocatorBackend.Native,
            '改回原生分配器'
          )
        ]
      )
    )
  } else if (allocator === CudaAllocatorBackend.CudaMallocAsync) {
    const allocatorProbeDetails = getProbeDetails(probes['cuda-malloc-async'])
    const allocatorCudaAvailable = readProbeBoolean(allocatorProbeDetails, 'cuda_available')
    if (allocatorProbeDetails && allocatorCudaAvailable === false) {
      checks.push(
        createLaunchCheck(
          'sd-webui-cuda-allocator-runtime',
          'runtime',
          false,
          'error',
          '当前 Python 环境未通过 CUDA runtime 实探，不能安全启用 cudaMallocAsync',
          '请先确认 CUDA 版 torch 可用，或将 CUDA 内存分配器改回原生分配器',
          [
            openPythonSettingsAction(),
            applyLaunchParamAction(
              'cudaAllocatorBackend',
              CudaAllocatorBackend.Native,
              '改回原生分配器'
            )
          ]
        )
      )
    }
  }

  return checks
}

function checkHipRuntime(
  facts: LaunchFacts,
  backend: 'hip' | 'zluda',
  probes: RuntimeProbes
): LaunchCheckResult[] {
  const runtimeKnown = facts.runtime.status === 'collected'
  const torchProbeDetails = getProbeDetails(probes['torch-runtime'])
  const torchCudaVersion =
    readProbeString(torchProbeDetails, 'cuda_version') || facts.runtime.torch?.cudaVersion
  const torchHipVersion =
    readProbeString(torchProbeDetails, 'hip_version') || facts.runtime.torch?.hipVersion
  const checks: LaunchCheckResult[] = []
  const hostHipMajor = parseMajorVersion(facts.host.backends.hip?.version)
  const torchHipMajor = parseMajorVersion(torchHipVersion)
  const torchCudaMajor = parseMajorVersion(torchCudaVersion)
  const hipRuntimeReady = backend === 'zluda' ? Boolean(torchCudaVersion) : Boolean(torchHipVersion)
  const cudaAvailable = readProbeBoolean(torchProbeDetails, 'cuda_available')

  if ((torchProbeDetails || runtimeKnown) && !hipRuntimeReady) {
    checks.push(
      createLaunchCheck(
        backend === 'zluda' ? 'sd-webui-zluda-runtime-missing' : 'sd-webui-hip-runtime-missing',
        'runtime',
        false,
        'error',
        backend === 'zluda'
          ? '当前 Python 环境未检测到 CUDA 版 PyTorch runtime，ZLUDA backend 无法完成闭环'
          : '当前 Python 环境未检测到 ROCm/HIP 版 PyTorch runtime，HIP backend 无法完成闭环',
        backend === 'zluda'
          ? '请切换到 CUDA 版 PyTorch，或改用 ROCm / DirectML / CPU'
          : '请切换到 ROCm 版 PyTorch，或改用 DirectML / CPU',
        [openPythonSettingsAction(), switchToCpuBackendAction()]
      )
    )
  } else if (backend === 'hip' && hipRuntimeReady && cudaAvailable === false) {
    const isWindows = /win/i.test(facts.host.os.platform || facts.host.os.name)
    const clippedReason = readTorchInitReason(
      torchProbeDetails,
      probes['torch-runtime']?.stderr,
      true
    )
    const unmaskedAvailable = readProbeBoolean(torchProbeDetails, 'unmasked_cuda_available')
    checks.push(
      createLaunchCheck(
        'sd-webui-hip-runtime-unavailable',
        'runtime',
        false,
        'error',
        unmaskedAvailable
          ? '当前设备序号限制导致 PyTorch 无法识别 AMD GPU'
          : `已检测到 ROCm 版 PyTorch，但未能初始化 AMD GPU${clippedReason ? `（${clippedReason}）` : ''}`,
        unmaskedAvailable
          ? '未限制设备序号时 PyTorch 可检测到 AMD GPU；请检查多卡/核显配置或改用自动设备选择'
          : isWindows
            ? '请确认显卡支持当前 ROCm 版本并安装匹配的 AMD Adrenalin 驱动后重启，或改用 DirectML / CPU'
            : '请确认显卡支持当前 ROCm 版本、内核 amdgpu/kfd 驱动正常且当前用户具备 render/video 权限',
        [openPythonSettingsAction(), switchToCpuBackendAction()]
      )
    )
  }

  if (
    backend === 'hip' &&
    hostHipMajor !== undefined &&
    torchHipMajor !== undefined &&
    hostHipMajor < torchHipMajor
  ) {
    checks.push(
      createLaunchCheck(
        'sd-webui-hip-driver-version',
        'runtime',
        false,
        'warning',
        `宿主 ROCm/HIP 版本主号 ${hostHipMajor} 低于当前 torch 运行时要求的 ${torchHipMajor}`,
        '请升级 HIP/ROCm 运行时，或改用与当前系统版本匹配的 Python 环境',
        [openPythonSettingsAction()]
      )
    )
  }

  if (backend === 'zluda' && facts.host.os.name === 'windows' && torchCudaMajor === undefined) {
    checks.push(
      createLaunchCheck(
        'sd-webui-zluda-cuda-runtime',
        'runtime',
        false,
        'warning',
        '当前 ZLUDA 选择没有检测到 CUDA 版 torch 元数据，兼容层可能无法正常挂接',
        '建议改用明确的 CUDA 版 PyTorch 环境，或回退到 ROCm / DirectML'
      )
    )
  }

  return checks
}

function checkDirectmlRuntime(facts: LaunchFacts, probes: RuntimeProbes): LaunchCheckResult[] {
  if (isForgeNeoFork(facts.repo?.forkId)) {
    return [
      createLaunchCheck(
        'sd-webui-forge-neo-directml-unsupported',
        'runtime',
        false,
        'error',
        'Forge Neo 已移除 DirectML 支持，无法使用 DirectML 后端启动',
        '请切换到 CUDA、ROCm/HIP 或 CPU 后端',
        [switchToCpuBackendAction()]
      )
    ]
  }
  const runtimeKnown = facts.runtime.status === 'collected'
  const torchProbeDetails = getProbeDetails(probes['torch-runtime'])
  const torchSupportsDirectML =
    readProbeBoolean(torchProbeDetails, 'supports_directml') ??
    facts.runtime.torch?.supportsDirectML ??
    false
  if (
    (torchProbeDetails || runtimeKnown) &&
    !(
      torchSupportsDirectML ||
      Boolean(getRuntimePackageVersion(facts.runtime, 'torch-directml', 'torch_directml'))
    )
  ) {
    return [
      createLaunchCheck(
        'sd-webui-directml-runtime-missing',
        'runtime',
        false,
        'error',
        '当前 Python 环境未检测到 DirectML 版运行时，DirectML backend 不能正常启动',
        '请安装 torch-directml，或切换到其它后端',
        [openPythonSettingsAction(), switchToCpuBackendAction()]
      )
    ]
  }

  return []
}

function checkLevelZeroRuntime(facts: LaunchFacts, probes: RuntimeProbes): LaunchCheckResult[] {
  const runtimeKnown = facts.runtime.status === 'collected'
  const torchProbeDetails = getProbeDetails(probes['torch-runtime'])
  const torchSupportsIpex =
    readProbeBoolean(torchProbeDetails, 'supports_ipex') ??
    facts.runtime.torch?.supportsIpex ??
    false
  const torchXpuVersion =
    readProbeString(torchProbeDetails, 'xpu_version') || facts.runtime.torch?.xpuVersion
  if (
    (torchProbeDetails || runtimeKnown) &&
    !(
      torchSupportsIpex ||
      Boolean(torchXpuVersion) ||
      Boolean(
        getRuntimePackageVersion(
          facts.runtime,
          'intel-extension-for-pytorch',
          'intel_extension_for_pytorch'
        )
      )
    )
  ) {
    return [
      createLaunchCheck(
        'sd-webui-level-zero-runtime-missing',
        'runtime',
        false,
        'error',
        '当前 Python 环境未检测到 IPEX/XPU 运行时，Level Zero backend 不能正常启动',
        '请安装 intel-extension-for-pytorch / XPU 版 torch，或切换到其它后端',
        [openPythonSettingsAction(), switchToCpuBackendAction()]
      )
    ]
  }

  return []
}

function checkMpsRuntime(probes: RuntimeProbes): LaunchCheckResult[] {
  const torchProbeDetails = getProbeDetails(probes['torch-runtime'])
  if (readProbeBoolean(torchProbeDetails, 'mps_available') === false) {
    return [
      createLaunchCheck(
        'sd-webui-mps-runtime-missing',
        'runtime',
        false,
        'error',
        '当前 Python 环境未检测到可用的 MPS runtime，MPS backend 无法启动',
        '请改用支持 MPS 的 PyTorch 环境，或切换到 CPU',
        [openPythonSettingsAction(), switchToCpuBackendAction()]
      )
    ]
  }

  return []
}

/** All backend rules below this boundary only read the collected observations. */
export function runBackendRuntimeChecks(
  facts: LaunchFacts,
  candidate: LaunchResolvedBackendCandidate,
  probes: RuntimeProbes
): LaunchCheckResult[] {
  switch (candidate.backend) {
    case 'cuda':
      return checkCudaRuntime(facts, candidate, probes)
    case 'hip':
    case 'zluda':
      return checkHipRuntime(facts, candidate.backend, probes)
    case 'directml':
      return checkDirectmlRuntime(facts, probes)
    case 'level-zero':
      return checkLevelZeroRuntime(facts, probes)
    case 'mps':
      return checkMpsRuntime(probes)
    default:
      return []
  }
}

export function runAttentionRuntimeChecks(
  facts: LaunchFacts,
  probes: RuntimeProbes
): LaunchCheckResult[] {
  const checks: LaunchCheckResult[] = []
  const xattnOptimization = facts.params['xattnOptimization'] as XAttnOptimization | undefined
  if (
    xattnOptimization === XAttnOptimization.ForceXformers ||
    xattnOptimization === XAttnOptimization.XformersFlashAttention
  ) {
    const xformersDetails = getProbeDetails(probes['xformers-flash-attn'])

    if (
      xattnOptimization === XAttnOptimization.ForceXformers &&
      readProbeBoolean(xformersDetails, 'xformers') !== true
    ) {
      checks.push(
        createLaunchCheck(
          'sd-webui-xformers-runtime-missing',
          'runtime',
          false,
          'error',
          '当前 Python 环境未检测到 xformers，但启动参数强制启用了 xformers',
          '请安装 xformers，或将注意力优化改回自动/其它模式',
          [
            openPythonSettingsAction(),
            applyLaunchParamAction('xattnOptimization', XAttnOptimization.Auto, '改回自动注意力')
          ]
        )
      )
    }

    if (
      xattnOptimization === XAttnOptimization.XformersFlashAttention &&
      (readProbeBoolean(xformersDetails, 'xformers') !== true ||
        readProbeBoolean(xformersDetails, 'flash_attn') !== true)
    ) {
      checks.push(
        createLaunchCheck(
          'sd-webui-flash-attn-runtime-missing',
          'runtime',
          false,
          'error',
          '当前 Python 环境缺少 xformers 或 flash-attn，但启动参数要求启用 xformers flash attention',
          '请补齐 xformers / flash-attn，或改回其它注意力优化模式',
          [
            openPythonSettingsAction(),
            applyLaunchParamAction('xattnOptimization', XAttnOptimization.Auto, '改回自动注意力')
          ]
        )
      )
    }
  }

  if (
    xattnOptimization === XAttnOptimization.ScaledDotProduct ||
    xattnOptimization === XAttnOptimization.ScaledDotProductNoMem
  ) {
    if (readProbeBoolean(getProbeDetails(probes.sdp), 'sdp_available') !== true) {
      checks.push(
        createLaunchCheck(
          'sd-webui-sdp-runtime-missing',
          'runtime',
          false,
          'error',
          '当前 Python 环境未检测到 Scaled Dot Product Attention 支持',
          '请升级到支持 SDP 的 torch，或改用其它注意力优化模式',
          [
            openPythonSettingsAction(),
            applyLaunchParamAction('xattnOptimization', XAttnOptimization.Auto, '改回自动注意力')
          ]
        )
      )
    }
  }

  return checks
}
