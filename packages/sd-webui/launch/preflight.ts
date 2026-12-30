import type { PluginApi } from '@syncshio/kano-plugin-sdk'
import type {
  LaunchCheckResult,
  LaunchFacts,
  LaunchResolvedBackendCandidate
} from '@syncshio/kano-plugin-sdk'
import { createLaunchCheck } from '@syncshio/kano-plugin-sdk/host'

import { selectLaunchCapability } from '@syncshio/kano-plugin-sdk/host'

import { getRuntimePackageVersion } from '@syncshio/kano-plugin-sdk/host'

import {
  openPythonSettingsAction,
  refreshHostCapabilitiesAction,
  switchToCpuBackendAction
} from './preflight/actions'
import {
  runAttentionRuntimeChecks,
  runBackendRuntimeChecks,
  type RuntimeProbes
} from './preflight/backend-runtime-checks'
import { CudaAllocatorBackend, isForgeNeoFork, XAttnOptimization } from '../types'
import { hasInstalledClipPackage, shouldManageSdWebuiClip } from './dependencies'
import { readNumberParam } from './preflight/params'
import { getRuntimeFactsWarning, parseMajorVersion } from './preflight/probe-values'

/** Select all required Python observations here; rules never start additional probes. */
async function collectRuntimeProbes(
  facts: LaunchFacts,
  candidate: LaunchResolvedBackendCandidate | undefined,
  api: PluginApi
): Promise<RuntimeProbes> {
  const probes: RuntimeProbes = {}
  if (!candidate?.selectable) return probes

  const requests: Array<[keyof RuntimeProbes, number]> = []
  // CPU rules do not consume torch-runtime; automatic xformers does not consume its probe either.
  if (candidate.backend !== 'cpu') requests.push(['torch-runtime', 30_000])
  if (candidate.backend === 'cuda') {
    requests.push(['onnxruntime-cuda', 10_000])
    if (
      facts.params.cudaAllocatorBackend === CudaAllocatorBackend.CudaMallocAsync &&
      candidate.features.memoryPools
    ) {
      requests.push(['cuda-malloc-async', 5_000])
    }
  }
  switch (facts.params.xattnOptimization) {
    case XAttnOptimization.ForceXformers:
    case XAttnOptimization.XformersFlashAttention:
      requests.push(['xformers-flash-attn', 4_000])
      break
    case XAttnOptimization.ScaledDotProduct:
    case XAttnOptimization.ScaledDotProductNoMem:
      requests.push(['sdp', 4_000])
  }
  // Keep Python imports serial to avoid multiplying memory/GPU pressure. Host I/O runs alongside.
  for (const [probe, timeoutMs] of requests) {
    probes[probe] = await api.launch.runRuntimeProbe(facts, probe, { timeoutMs })
  }
  return probes
}

export async function runSdWebuiPreflight(
  facts: LaunchFacts,
  api: PluginApi
): Promise<LaunchCheckResult[]> {
  const candidate = selectLaunchCapability(facts)
  const hipPath =
    candidate?.selectable &&
    (candidate.backend === 'hip' || candidate.backend === 'zluda') &&
    facts.host.os.name === 'windows'
      ? facts.host.backends.hip?.path
      : undefined
  const [vcChecks, portChecks, extensionChecks, hipChecks, probes] = await Promise.all([
    facts.host.os.name === 'windows' ? api.launch.checkVCRuntime('sd-webui-vc-runtime') : [],
    api.launch.checkHttpPort(readNumberParam(facts.params.port, 7860), 'sd-webui-port'),
    api.launch.checkDuplicateExtensions(facts),
    hipPath
      ? api.launch.checkPaths([
          {
            id: 'sd-webui-rocblas-runtime',
            stage: 'runtime',
            paths: [`${hipPath}/bin/rocblas.dll`, `${hipPath}/rocblas/bin/rocblas.dll`],
            successMessage: '已检测到 rocblas.dll',
            failureMessage: '未检测到 rocblas.dll，HIP / ZLUDA 运行时可能无法正常启动',
            suggestion: '请确认 ROCm/HIP SDK 安装完整，或补齐兼容包后再启动'
          }
        ])
      : [],
    collectRuntimeProbes(facts, candidate, api)
  ])
  return [
    ...vcChecks,
    ...portChecks,
    ...extensionChecks,
    ...hipChecks,
    ...evaluateSdWebuiRuntime(facts, candidate, probes)
  ]
}

/** Pure evaluation of one collected snapshot, including selection and parameter diagnostics. */
export function evaluateSdWebuiRuntime(
  facts: LaunchFacts,
  candidate: LaunchResolvedBackendCandidate | undefined,
  probes: RuntimeProbes
): LaunchCheckResult[] {
  const checks: LaunchCheckResult[] = []
  const runtimeKnown = facts.runtime.status === 'collected'
  if (!candidate) {
    checks.push(
      createLaunchCheck(
        'sd-webui-selection-missing',
        'selection',
        false,
        'error',
        '未能根据当前宿主事实解析出有效的启动后端',
        '请检查 GPU 检测结果或切换到 CPU 作为兜底后端',
        [refreshHostCapabilitiesAction(), switchToCpuBackendAction()]
      )
    )
    return checks
  }

  if (!candidate.selectable) {
    checks.push(
      createLaunchCheck(
        'sd-webui-selection-unavailable',
        'selection',
        false,
        'error',
        candidate.reasons[0] || '当前选择的后端在宿主机上不可用',
        '请检查宿主探测结果，或切换其它后端',
        [refreshHostCapabilitiesAction(), switchToCpuBackendAction()]
      )
    )
    return checks
  }

  checks.push(
    createLaunchCheck(
      'sd-webui-selection-resolved',
      'selection',
      true,
      'info',
      `已选择 ${candidate.backend.toUpperCase()} backend${candidate.gpuId ? ` (${candidate.name})` : ''}`
    )
  )

  const backend = candidate.backend
  if (!runtimeKnown) {
    const runtimeWarning = getRuntimeFactsWarning(facts.runtime.status)
    checks.push(
      createLaunchCheck(
        'sd-webui-runtime-unknown',
        'runtime',
        false,
        'warning',
        runtimeWarning.message,
        runtimeWarning.suggestion,
        [openPythonSettingsAction()]
      )
    )
  }

  checks.push(
    ...runBackendRuntimeChecks(facts, candidate, probes),
    ...runAttentionRuntimeChecks(facts, probes)
  )

  const isForgeNeo = isForgeNeoFork(facts.repo?.forkId)
  const numpyVersion = getRuntimePackageVersion(facts.runtime, 'numpy')
  if (!isForgeNeo && (parseMajorVersion(numpyVersion) || 0) >= 2) {
    checks.push(
      createLaunchCheck(
        'sd-webui-numpy-major-version',
        'runtime',
        false,
        'warning',
        `当前环境中的 numpy 版本为 ${numpyVersion}，部分 SD-WebUI 分支和扩展仍要求 numpy < 2`,
        '如遇到启动或扩展加载异常，建议先将 numpy 降级到 2 以下',
        [openPythonSettingsAction()]
      )
    )
  }

  if (isForgeNeo && runtimeKnown) {
    const pythonVersion = facts.runtime.python?.version
    const pyMatch = pythonVersion ? /^(\d+)\.(\d+)/.exec(pythonVersion.trim()) : null
    if (pyMatch) {
      const pyMajor = Number.parseInt(pyMatch[1], 10)
      const pyMinor = Number.parseInt(pyMatch[2], 10)
      if (pyMajor < 3 || (pyMajor === 3 && pyMinor < 13)) {
        checks.push(
          createLaunchCheck(
            'sd-webui-forge-neo-python-version',
            'runtime',
            false,
            'warning',
            `Forge Neo 推荐使用 Python 3.13，当前环境为 Python ${pythonVersion}`,
            '如遇到依赖安装或运行异常，建议在 Python 管理中切换到 Python 3.13 环境',
            [openPythonSettingsAction()]
          )
        )
      }
    }

    const gradioVersion = getRuntimePackageVersion(facts.runtime, 'gradio')
    if (gradioVersion && !gradioVersion.startsWith('4.40.')) {
      checks.push(
        createLaunchCheck(
          'sd-webui-forge-neo-gradio-version',
          'runtime',
          false,
          'warning',
          `Forge Neo 基于 Gradio 4.40.0 构建，当前环境版本为 ${gradioVersion}`,
          '如遇到界面加载或组件异常，建议安装 gradio==4.40.0',
          [openPythonSettingsAction()]
        )
      )
    }
  }

  if (runtimeKnown && shouldManageSdWebuiClip(facts) && !hasInstalledClipPackage(facts.runtime)) {
    checks.push(
      createLaunchCheck(
        'sd-webui-clip-missing',
        'runtime',
        false,
        'warning',
        '当前环境未检测到 clip（OpenAI CLIP），由 WebUI 启动脚本直接调用内置 pip 构建旧版源码包可能因新版 setuptools 移除 pkg_resources 而失败',
        '建议在「Python 与依赖」中关闭「跳过启动前依赖准备」由 Kano 自动补装，或手动安装 clip 后再启动',
        [openPythonSettingsAction()]
      )
    )
  }

  if (backend === 'cpu') {
    checks.push(
      createLaunchCheck(
        'sd-webui-cpu-fallback',
        'selection',
        false,
        'warning',
        '当前将以 CPU 模式启动，生成速度会显著降低',
        '若期望使用 GPU，请检查 CUDA runtime 或重新选择可用后端',
        [refreshHostCapabilitiesAction()]
      )
    )
  }

  if (!facts.repo?.forkId || facts.repo.forkId === 'unknown') {
    checks.push(
      createLaunchCheck(
        'sd-webui-fork-unknown',
        'runtime',
        true,
        'info',
        '未识别具体分支类型，将使用通用兼容参数启动'
      )
    )
  }

  return checks
}
