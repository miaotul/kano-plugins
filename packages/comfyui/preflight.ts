import type { PluginApi } from '@syncshio/kano-plugin-sdk'
import type { LaunchCheckResult, LaunchFacts } from '@syncshio/kano-plugin-sdk'
import { LAUNCH_CHECK_ACTION_IDS } from '@syncshio/kano-plugin-sdk'
import {
  createLaunchCheck,
  getPythonProbeDetails,
  getRuntimePackageVersion,
  resolvePath,
  selectLaunchCapability
} from '@syncshio/kano-plugin-sdk/host'

import { cudaRuntimeIssue } from '../../shared/cuda-runtime'
import { getWebViewUrl, isManagerEnabled, settingsCheck } from './configuration'
import { MANAGED_ARGS, lines } from './params'
import { VramMode } from './types'
import { isOmniXpuEnabled } from './omnixpu'
import { sharedModelRoots } from './shared-models'

export const OPEN_ACCELERATOR_ACTION_ID = 'comfyui:open-accelerator'

function backendDisplayName(backend: string): string {
  switch (backend) {
    case 'hip':
      return 'AMD ROCm'
    case 'level-zero':
      return 'Intel XPU'
    case 'directml':
      return 'DirectML'
    case 'mps':
      return 'Apple MPS'
    default:
      return backend.toUpperCase()
  }
}

function clipDiagnostic(value: string, maxLen = 160): string {
  const singleLine = value.replace(/\s+/g, ' ').trim()
  return singleLine.length > maxLen ? `${singleLine.slice(0, maxLen - 1)}…` : singleLine
}

type GpuRuntimeDiagnostics = {
  unmaskedAvailable: boolean
  unmaskedDevicesText: string
  activeMaskText: string
  reason: string
}

function readGpuRuntimeDiagnostics(
  details: Record<string, unknown> | undefined,
  stderr?: string
): GpuRuntimeDiagnostics {
  const unmaskedAvailable = details?.unmasked_cuda_available === true
  const rawDevices = Array.isArray(details?.unmasked_devices) ? details.unmasked_devices : []
  const unmaskedDevicesText = rawDevices
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return ''
      const record = entry as Record<string, unknown>
      const idx = typeof record.index === 'number' ? record.index : undefined
      const name = typeof record.name === 'string' ? record.name.trim() : ''
      const arch = typeof record.gcn_arch === 'string' ? record.gcn_arch.trim() : ''
      if (!name) return ''
      return `${idx !== undefined ? `${idx}: ` : ''}${name}${arch ? ` (${arch})` : ''}`
    })
    .filter(Boolean)
    .join('、')

  const rawEnv =
    details?.visible_devices_env && typeof details.visible_devices_env === 'object'
      ? (details.visible_devices_env as Record<string, unknown>)
      : undefined
  const activeMaskText = ['HIP_VISIBLE_DEVICES', 'CUDA_VISIBLE_DEVICES', 'ROCR_VISIBLE_DEVICES']
    .map((key) => (typeof rawEnv?.[key] === 'string' ? `${key}=${rawEnv[key] || '""'}` : ''))
    .filter(Boolean)
    .join(', ')

  const hipErrorName =
    typeof details?.hip_error_name === 'string' ? details.hip_error_name.trim() : ''
  const hipErrorString =
    typeof details?.hip_error_string === 'string' ? details.hip_error_string.trim() : ''
  const hipErrorCode =
    typeof details?.hip_error_code === 'number' ? details.hip_error_code : undefined
  let reason = ''
  if (hipErrorName || hipErrorString) {
    const codePart = hipErrorCode !== undefined ? ` (${hipErrorCode})` : ''
    const detailPart =
      hipErrorString && hipErrorString !== hipErrorName ? `: ${hipErrorString}` : ''
    reason = clipDiagnostic(`${hipErrorName || hipErrorString}${codePart}${detailPart}`)
  } else if (Array.isArray(details?.cuda_warnings)) {
    const firstWarning = details.cuda_warnings.find(
      (item): item is string => typeof item === 'string' && item.trim().length > 0
    )
    if (firstWarning) reason = clipDiagnostic(firstWarning)
  } else if (stderr) {
    const line = stderr
      .split(/\r?\n/)
      .map((item) => item.trim())
      .find((item) => /hip|rocm|cuda|driver|device|error|warning/i.test(item))
    if (line) reason = clipDiagnostic(line)
  }

  return { unmaskedAvailable, unmaskedDevicesText, activeMaskText, reason }
}

function buildUnmaskedDeviceCheck(
  gpuLabel: 'AMD' | 'NVIDIA',
  diag: GpuRuntimeDiagnostics,
  pythonActions: LaunchCheckResult['actions']
): LaunchCheckResult {
  return createLaunchCheck(
    'comfyui-backend-runtime',
    'runtime',
    false,
    'error',
    `当前设备序号限制导致 PyTorch 无法识别 ${gpuLabel} GPU${diag.activeMaskText ? `（${diag.activeMaskText}）` : ''}`,
    `${diag.unmaskedDevicesText ? `未限制设备序号时检测到：${diag.unmaskedDevicesText}。` : ''}请移除环境变量中的设备限制，或在启动参数中将可见设备设为 all 或正确的设备序号`,
    [
      { id: LAUNCH_CHECK_ACTION_IDS.OpenLaunchSettings, label: '启动参数' },
      ...(pythonActions ?? [])
    ]
  )
}

function buildCudaRuntimeFailureCheck(
  facts: LaunchFacts,
  torchCudaVersion: string | undefined,
  details: Record<string, unknown> | undefined,
  diag: GpuRuntimeDiagnostics,
  pythonActions: LaunchCheckResult['actions']
): LaunchCheckResult {
  const hasHipTorch = Boolean(details?.hip_version || facts.runtime.torch?.hipVersion)
  const torchVersion =
    (typeof details?.version === 'string' && details.version.trim()) ||
    facts.runtime.torch?.version?.trim() ||
    ''

  if (torchCudaVersion && diag.unmaskedAvailable) {
    return buildUnmaskedDeviceCheck('NVIDIA', diag, pythonActions)
  }

  if (!torchCudaVersion) {
    return createLaunchCheck(
      'comfyui-backend-runtime',
      'runtime',
      false,
      'error',
      hasHipTorch
        ? `当前 Python 环境安装的是 AMD ROCm 版 PyTorch${torchVersion ? `（${torchVersion}）` : ''}，无法使用 CUDA 后端`
        : `当前 Python 环境未安装 CUDA 版 PyTorch${torchVersion ? `（当前为 ${torchVersion}）` : ''}，无法使用 CUDA 后端`,
      hasHipTorch
        ? '请在应用市场重新选择 CUDA 计算版本应用，或在 Python 管理中切换到 CUDA 版 PyTorch 环境'
        : '请在 Python 管理中切换到带 CUDA 的 PyTorch 环境，或在应用市场选择 CUDA 计算版本重新配置',
      pythonActions
    )
  }

  return createLaunchCheck(
    'comfyui-backend-runtime',
    'runtime',
    false,
    'error',
    `当前 Python 环境无法使用 CUDA 后端${diag.reason ? `：${diag.reason}` : ''}`,
    `已检测到 CUDA ${torchCudaVersion} 版 PyTorch${torchVersion ? `（${torchVersion}）` : ''}，但未能初始化 NVIDIA GPU；请确认 NVIDIA 显卡驱动正常（CUDA ${torchCudaVersion} 需匹配驱动）后重启，并检查是否有环境变量或启动参数屏蔽了 GPU`,
    pythonActions
  )
}

async function checkConfiguredPaths(
  facts: LaunchFacts,
  api: PluginApi
): Promise<LaunchCheckResult[]> {
  const checks: LaunchCheckResult[] = []
  const requirements: Array<[string, string, boolean]> = [['core', 'comfy', true]]
  for (const id of ['userDirectory', 'modelsDirectory', 'frontEndRoot']) {
    if (facts.params[id]) requirements.push([id, String(facts.params[id]), true])
  }
  for (const id of ['tlsKeyfile', 'tlsCertfile']) {
    if (facts.params[id]) requirements.push([id, String(facts.params[id]), false])
  }
  lines(facts.params.extraModelPathsConfig).forEach((path, i) =>
    requirements.push([`model-config-${i}`, path, false])
  )
  await Promise.all(
    requirements.map(async ([id, path, directory]) => {
      const fullPath = resolvePath(facts.app.path, path)
      try {
        const stat = await api.fs.stat(fullPath)
        const passed = stat.is_dir === directory
        checks.push(
          createLaunchCheck(
            `comfyui-path-${id}`,
            'host',
            passed,
            passed ? 'info' : 'error',
            passed
              ? `已找到${directory ? '目录' : '文件'}：${fullPath}`
              : `路径类型不正确：${fullPath}`,
            passed ? undefined : `请选择${directory ? '目录' : '文件'}`
          )
        )
      } catch {
        checks.push(
          createLaunchCheck(
            `comfyui-path-${id}`,
            'host',
            false,
            'error',
            `路径不存在或无法读取：${fullPath}`,
            '请检查路径和读取权限',
            [
              {
                id:
                  id === 'core'
                    ? LAUNCH_CHECK_ACTION_IDS.OpenVersionManagement
                    : LAUNCH_CHECK_ACTION_IDS.OpenLaunchSettings,
                label: id === 'core' ? '版本管理' : '启动参数'
              }
            ]
          )
        )
      }
    })
  )

  // ComfyUI removes the whole temp directory on startup and shutdown.
  const normalize = (path: string) => {
    const parts: string[] = []
    for (const part of resolvePath(facts.app.path, path).replace(/\\/g, '/').split('/')) {
      if (part === '..') parts.pop()
      else if (part !== '.') parts.push(part)
    }
    const full = parts.join('/').replace(/\/$/, '')
    return /win/i.test(facts.host.os.name) ? full.toLowerCase() : full
  }
  const base = resolvePath(facts.app.path, String(facts.params.baseDirectory || facts.app.path))
  const temp = normalize(resolvePath(String(facts.params.tempDirectory || base), 'temp'))
  const protectedPaths = [
    facts.app.path,
    ...sharedModelRoots(facts.params).map((root) => root.path),
    ...['input', 'output', 'user', 'models'].map((name) =>
      String(facts.params[`${name}Directory`] || resolvePath(base, name))
    )
  ]
  if (
    protectedPaths.some((path) => {
      const target = normalize(path)
      return target === temp || target.startsWith(`${temp}/`)
    })
  ) {
    checks.push(
      settingsCheck(
        'temp-directory-overlap',
        'ComfyUI 会清空临时目录；当前临时目录包含应用、模型、输入、输出或用户目录，请改用独立目录'
      )
    )
  }
  return checks
}

async function checkLegacyManagerConflict(
  facts: LaunchFacts,
  api: PluginApi
): Promise<LaunchCheckResult | undefined> {
  if (!isManagerEnabled(facts.params) || !api.fs.listDir) return undefined
  const base = resolvePath(facts.app.path, String(facts.params.baseDirectory || facts.app.path))
  const entries = await api.fs.listDir(resolvePath(base, 'custom_nodes')).catch(() => [])
  const whitelist = facts.params.disableAllCustomNodes
    ? new Set(lines(facts.params.whitelistCustomNodes).map((name) => name.toLowerCase()))
    : undefined
  const legacy = entries.filter(
    (entry) =>
      entry.is_dir &&
      entry.name.toLowerCase() === 'comfyui-manager' &&
      (!whitelist || whitelist.has(entry.name.toLowerCase()))
  )
  if (!legacy.length) return undefined
  return createLaunchCheck(
    'comfyui-manager-legacy-conflict',
    'host',
    false,
    'warning',
    `已启用 ComfyUI-Manager（V4），但 custom_nodes 中仍存在未禁用的旧版目录（${legacy.map((e) => e.name).join('、')}）`,
    '两套管理器并存可能导致节点冲突或界面异常，建议在自定义节点页禁用或移除旧版 ComfyUI-Manager',
    [{ id: LAUNCH_CHECK_ACTION_IDS.OpenExtensionManagement, label: '自定义节点' }]
  )
}

export async function runComfyuiPreflight(
  facts: LaunchFacts,
  api: PluginApi
): Promise<LaunchCheckResult[]> {
  const candidate = selectLaunchCapability(facts)
  const cpu = facts.params.vramMode === VramMode.CPU || candidate?.backend === 'cpu'
  const omni = isOmniXpuEnabled(facts)
  const xpu = candidate?.backend === 'level-zero'
  const configurationChecks: LaunchCheckResult[] = []
  if (xpu && !cpu) {
    if (facts.params.cudaMalloc === 'enabled')
      configurationChecks.push(
        settingsCheck('xpu-cuda-malloc', 'Intel XPU 不能启用 CUDA 内存分配器')
      )
    if (
      facts.params.cudaDevices ||
      (facts.params.defaultDevice !== '' && facts.params.defaultDevice != null)
    ) {
      configurationChecks.push(
        settingsCheck(
          'xpu-device-options',
          'Intel XPU 请使用生成引擎或 oneAPI 设备选择器，清空 CUDA 设备和默认设备序号'
        )
      )
    }
  }
  if (omni && facts.params.disableAllCustomNodes) {
    const allowed = lines(facts.params.whitelistCustomNodes)
    if (
      !allowed.includes('ComfyUI-OmniXPU') ||
      (facts.params.omniSolAttention !== false && !allowed.includes('ComfyUI-SolAttn'))
    ) {
      configurationChecks.push(
        settingsCheck(
          'omnixpu-node-disabled',
          'Omni XPU 和已启用的 Sol-Attn 节点必须加入自定义节点白名单'
        )
      )
    }
  }
  if (
    omni &&
    !Object.keys(facts.app.configuredEnv ?? {}).some((key) => key.toUpperCase() === 'PATH') &&
    typeof facts.runtime.metadata?.path_env !== 'string'
  ) {
    configurationChecks.push(
      settingsCheck('omnixpu-path-env', '未能读取执行端 PATH，请更新后端并重新检测 Python 环境')
    )
  }
  let url: URL
  try {
    url = new URL(getWebViewUrl(facts.params))
  } catch {
    return [settingsCheck('listen-address', '监听地址无法生成有效的 WebUI 地址')]
  }
  const [paths, ports, legacyManagerConflict, probe] = await Promise.all([
    checkConfiguredPaths(facts, api),
    api.launch.checkHttpPort(
      Number(facts.params.port ?? 8188),
      'comfyui-port',
      url.hostname,
      'port',
      url.protocol === 'https:' ? 'https' : 'http'
    ),
    checkLegacyManagerConflict(facts, api),
    candidate?.selectable && !cpu && !configurationChecks.length
      ? api.launch.runRuntimeProbe(
          facts,
          omni ? 'omnixpu-runtime' : xpu ? 'xpu-runtime' : 'torch-runtime',
          {
            timeoutMs: 30000
          }
        )
      : undefined
  ])
  const checks = [
    ...configurationChecks,
    ...paths,
    ...ports,
    ...(legacyManagerConflict ? [legacyManagerConflict] : [])
  ]
  if (omni && facts.params.omniSolAttention !== false) {
    const base = resolvePath(facts.app.path, String(facts.params.baseDirectory || facts.app.path))
    try {
      const node = await api.fs.stat(resolvePath(base, 'custom_nodes/ComfyUI-SolAttn/__init__.py'))
      if (node.is_dir) throw new Error('not a file')
    } catch {
      checks.push(
        settingsCheck(
          'omnixpu-solattn-node',
          '未找到 ComfyUI-SolAttn 节点，请按整合包文档准备节点或关闭 Sol-Attn'
        )
      )
    }
  }
  if (facts.execution) {
    try {
      const source = await api.fs.readFile(resolvePath(facts.app.path, 'comfy/cli_args.py'))
      const declared = new Set(
        [...source.matchAll(/\.add_argument\(\s*['"](--[\w-]+)['"]/g)].map((match) => match[1])
      )
      if (declared.size) {
        const unsupported = [
          ...new Set(
            facts.execution.args.filter((arg) => MANAGED_ARGS.includes(arg) && !declared.has(arg))
          )
        ]
        if (unsupported.length)
          checks.push(
            createLaunchCheck(
              'comfyui-unsupported-args',
              'compile',
              false,
              'error',
              `当前 ComfyUI 源码不支持：${unsupported.join('、')}`,
              '请更新 ComfyUI，或关闭对应选项',
              [
                { id: LAUNCH_CHECK_ACTION_IDS.OpenVersionManagement, label: '版本管理' },
                { id: LAUNCH_CHECK_ACTION_IDS.OpenLaunchSettings, label: '启动参数' }
              ]
            )
          )
      }
    } catch {
      checks.push(
        createLaunchCheck(
          'comfyui-cli-source',
          'compile',
          false,
          'warning',
          '无法读取 comfy/cli_args.py，未能核对当前安装支持的参数',
          '请检查安装目录和读取权限'
        )
      )
    }
  }
  if (!cpu && (!candidate || !candidate.selectable)) {
    checks.push(
      createLaunchCheck(
        'comfyui-selection-missing',
        'selection',
        false,
        'error',
        '未找到可用的生成引擎',
        '请重新选择设备或切换到 CPU',
        [
          { id: LAUNCH_CHECK_ACTION_IDS.RefreshHostCapabilities, label: '重新探测' },
          {
            id: LAUNCH_CHECK_ACTION_IDS.ApplyBackendSelection,
            label: '切到 CPU',
            payload: { backend: 'cpu' },
            confirm: false
          }
        ]
      )
    )
    return checks
  }
  checks.push(
    createLaunchCheck(
      'comfyui-selection-resolved',
      'selection',
      true,
      'info',
      `将使用 ${cpu ? 'CPU' : `${backendDisplayName(candidate!.backend)} (${candidate!.name})`}`
    )
  )
  if (cpu) {
    checks.push(
      createLaunchCheck(
        'comfyui-cpu-mode',
        'selection',
        false,
        'warning',
        '当前使用 CPU 生成，速度可能明显下降'
      )
    )
    if (
      facts.params.vramMode &&
      ![VramMode.Normal, VramMode.CPU].includes(facts.params.vramMode as VramMode)
    ) {
      checks.push(
        settingsCheck('cpu-vram-mode', '生成引擎选择了 CPU，GPU 显存模式不会生效', 'warning')
      )
    }
  }

  const pythonActions = [{ id: LAUNCH_CHECK_ACTION_IDS.OpenPythonSettings, label: 'Python 管理' }]
  const runtimeKnown = facts.runtime.status === 'collected'
  const details = getPythonProbeDetails(probe)
  if (omni && !configurationChecks.length) {
    const passed = details?.omnixpu_available === true
    checks.push(
      createLaunchCheck(
        'comfyui-omnixpu-runtime',
        'runtime',
        passed,
        passed ? 'info' : 'error',
        passed
          ? 'Omni XPU 内核和 Kitchen / AIMDO provider 检查通过'
          : typeof details?.omnixpu_error === 'string'
            ? `Omni XPU 启动检查失败：${details.omnixpu_error}`
            : '未能完成 Omni XPU 启动检查，请重新检测',
        passed
          ? undefined
          : '请按 Omni Windows Portable 文档修复所选环境；Kano 不会自动替换其 Torch 依赖',
        passed ? undefined : pythonActions
      )
    )
  }
  if (!runtimeKnown) {
    checks.push(
      createLaunchCheck(
        'comfyui-runtime-unknown',
        'runtime',
        false,
        'warning',
        '未能完整读取 Python 环境，无法确认可选依赖',
        '请重新检查 Python 环境',
        pythonActions
      )
    )
  } else {
    const version = facts.runtime.python?.version?.match(/(\d+)\.(\d+)/)
    if (
      version &&
      (Number(version[1]) < 3 || (Number(version[1]) === 3 && Number(version[2]) < 10))
    ) {
      checks.push(
        createLaunchCheck(
          'comfyui-python-version',
          'runtime',
          false,
          'error',
          'ComfyUI 需要 Python 3.10 或更高版本',
          '请选择符合要求的 Python 环境',
          pythonActions
        )
      )
    }
    if (!facts.runtime.torch?.version) {
      checks.push(
        createLaunchCheck(
          'comfyui-torch-missing',
          'runtime',
          false,
          'error',
          '当前 Python 环境未检测到 PyTorch',
          '请准备应用依赖',
          pythonActions
        )
      )
    }
    const isWindowsHost = /win/i.test(facts.host.os.platform || facts.host.os.name)
    const isLinuxHost = /linux/i.test(facts.host.os.platform || facts.host.os.name)
    const isCudaBackend = !cpu && candidate?.backend === 'cuda'

    if (facts.params.attention === 'sage') {
      const hasSage = Boolean(getRuntimePackageVersion(facts.runtime, 'sageattention'))
      const tritonPkgName = isWindowsHost ? 'triton-windows' : 'triton'
      const hasPlatformTriton = isWindowsHost
        ? Boolean(getRuntimePackageVersion(facts.runtime, 'triton-windows'))
        : isLinuxHost
          ? Boolean(getRuntimePackageVersion(facts.runtime, 'triton'))
          : Boolean(getRuntimePackageVersion(facts.runtime, 'triton', 'triton-windows'))
      const needsTritonHint = isCudaBackend && (isWindowsHost || isLinuxHost) && !hasPlatformTriton

      if (!hasSage) {
        checks.push(
          createLaunchCheck(
            'comfyui-package-sageattention',
            'runtime',
            false,
            'error',
            '当前设置需要 sageattention，但 Python 环境尚未安装',
            needsTritonHint
              ? `当前环境同时缺少 ${tritonPkgName}，需一并安装对应 Triton 与 SageAttention，或将该选项改回自动`
              : '安装 SageAttention，或将该选项改回自动',
            [
              {
                id: OPEN_ACCELERATOR_ACTION_ID,
                label: '安装 SageAttention',
                confirm: false,
                payload: { acceleratorId: 'sageattention' }
              }
            ]
          )
        )
      } else if (needsTritonHint) {
        checks.push(
          createLaunchCheck(
            'comfyui-sageattention-triton',
            'runtime',
            false,
            'warning',
            `已启用 SageAttention，但当前环境尚未安装 ${tritonPkgName}`,
            `SageAttention 运行依赖 ${tritonPkgName}，建议一并安装对应 Triton`,
            [
              {
                id: OPEN_ACCELERATOR_ACTION_ID,
                label: '安装 Triton',
                confirm: false,
                payload: { acceleratorId: 'triton' }
              }
            ]
          )
        )
      }
    }

    if (
      facts.params.attention === 'flash' &&
      !getRuntimePackageVersion(facts.runtime, 'flash-attn')
    ) {
      checks.push(
        createLaunchCheck(
          'comfyui-package-flash-attn',
          'runtime',
          false,
          'error',
          '当前设置需要 flash-attn，但 Python 环境尚未安装',
          '在加速组件向导中一键安装预编译 FlashAttention，或将该选项改回自动',
          [
            {
              id: OPEN_ACCELERATOR_ACTION_ID,
              label: '安装 FlashAttention',
              confirm: false,
              payload: { acceleratorId: 'flash-attn' }
            }
          ]
        )
      )
    }

    if (
      facts.params.tritonBackend === 'enabled' &&
      !getRuntimePackageVersion(facts.runtime, 'triton', 'triton-windows', 'pytorch-triton-rocm')
    ) {
      const expectedTriton = isWindowsHost ? 'triton-windows' : 'triton'
      checks.push(
        createLaunchCheck(
          'comfyui-package-triton',
          'runtime',
          false,
          'error',
          `当前设置需要 ${expectedTriton}，但 Python 环境尚未安装`,
          '安装对应 Triton 预编译组件，或将该选项改回自动',
          [
            {
              id: OPEN_ACCELERATOR_ACTION_ID,
              label: '安装 Triton',
              confirm: false,
              payload: { acceleratorId: 'triton' }
            }
          ]
        )
      )
    }

    if (
      isWindowsHost &&
      (facts.params.attention === 'sage' || facts.params.tritonBackend === 'enabled') &&
      facts.runtime.metadata?.has_dev_headers === false
    ) {
      checks.push(
        createLaunchCheck(
          'comfyui-python-dev-headers',
          'runtime',
          false,
          'warning',
          '当前便携版 Python 缺少 include/Python.h 与 libs/ 开发文件，可能导致 Triton / SageAttention 运行期编译失败回退',
          '建议在 Python 管理中切换完整 Python 环境，或创建 Kano 托管虚拟环境',
          pythonActions
        )
      )
    }
  }
  if (!cpu && candidate) {
    const backend = candidate.backend
    const backendLabel = backendDisplayName(backend)
    const signal = ['cuda', 'hip', 'zluda'].includes(backend)
      ? 'cuda_available'
      : backend === 'mps'
        ? 'mps_available'
        : backend === 'level-zero'
          ? 'xpu_available'
          : 'supports_directml'
    const torchCudaVersion =
      typeof details?.cuda_version === 'string'
        ? details.cuda_version.trim()
        : details?.cuda_version === null
          ? undefined
          : facts.runtime.torch?.cudaVersion?.trim()
    const issue =
      backend === 'cuda' && typeof details?.cuda_available === 'boolean' && !details.error
        ? cudaRuntimeIssue(facts, candidate, details, torchCudaVersion)
        : undefined
    if (issue) {
      checks.push(
        createLaunchCheck(
          'comfyui-backend-runtime',
          'runtime',
          false,
          'error',
          issue.message,
          issue.suggestion,
          pythonActions
        )
      )
    } else if (
      details?.[signal] === false ||
      details?.torch === false ||
      (xpu && details?.xpu_error)
    ) {
      const probeError =
        typeof details?.xpu_error === 'string' && details.xpu_error
          ? details.xpu_error
          : typeof details?.error === 'string' && details.error
            ? details.error
            : ''
      const hasHipTorch = Boolean(details?.hip_version || facts.runtime.torch?.hipVersion)
      const isWinHost = /win/i.test(facts.host.os.platform || facts.host.os.name)
      const gpuDiag =
        backend === 'hip' || backend === 'cuda'
          ? readGpuRuntimeDiagnostics(details, probe?.stderr)
          : undefined
      if (backend === 'hip' && hasHipTorch && gpuDiag?.unmaskedAvailable) {
        checks.push(buildUnmaskedDeviceCheck('AMD', gpuDiag, pythonActions))
      } else if (backend === 'cuda' && details?.torch !== false && !probeError && gpuDiag) {
        checks.push(
          buildCudaRuntimeFailureCheck(facts, torchCudaVersion, details, gpuDiag, pythonActions)
        )
      } else {
        const displayReason = probeError || (backend === 'hip' ? gpuDiag?.reason || '' : '')
        const suggestion =
          backend === 'hip'
            ? hasHipTorch
              ? isWinHost
                ? '已检测到 ROCm 版 PyTorch，但未能初始化 AMD GPU；请确认显卡支持 ROCm 7.2（如 RX 7000 / 9000 系列）并安装匹配的 AMD Adrenalin 驱动后重启；若同时启用了核显，可在启动参数中将「CUDA 设备」设为 all 排查'
                : '已检测到 ROCm 版 PyTorch，但未能初始化 AMD GPU；请确认显卡支持当前 ROCm 版本、内核 amdgpu/kfd 驱动正常且当前用户具备 render/video 权限'
              : '当前环境未安装 ROCm 版 PyTorch，请切换到 ROCm 环境或改用 CPU'
            : '请选择匹配的 PyTorch 环境或生成引擎'
        checks.push(
          createLaunchCheck(
            'comfyui-backend-runtime',
            'runtime',
            false,
            'error',
            `当前 Python 环境无法使用 ${backendLabel} 后端${displayReason ? `：${displayReason}` : ''}`,
            suggestion,
            pythonActions
          )
        )
      }
    } else if (details?.[signal] !== true) {
      checks.push(
        createLaunchCheck(
          'comfyui-backend-unverified',
          'runtime',
          false,
          'warning',
          `未能实测确认 ${backendLabel} 后端可用`,
          '请检查 Python 环境后重试',
          pythonActions
        )
      )
    }
    if (backend === 'hip' && details?.cuda_available === true && !details.hip_version) {
      checks.push(
        createLaunchCheck(
          'comfyui-hip-runtime',
          'runtime',
          false,
          'error',
          '选择了 ROCm，但当前 PyTorch 不是 HIP 构建',
          '请选择 ROCm 版 PyTorch',
          pythonActions
        )
      )
    }
    if (backend === 'directml')
      checks.push(
        settingsCheck(
          'directml-support',
          '参考 ComfyUI 已提示 DirectML 支持有限且速度较慢，可优先考虑其他可用后端',
          'warning'
        )
      )
    if (facts.params.cudaMalloc === 'enabled' && candidate.features.memoryPools === false) {
      checks.push(
        settingsCheck(
          'cuda-malloc-support',
          '当前设备不支持异步内存池，请将 CUDA 内存分配器改为自动或关闭'
        )
      )
    }
  }
  if (facts.params.vramMode === VramMode.Low && facts.params.dynamicVram !== 'disabled') {
    checks.push(
      settingsCheck(
        'lowvram-dynamic',
        '动态显存启用时 --lowvram 不生效；需要传统低显存模式时请关闭动态显存',
        'warning'
      )
    )
  }
  if (facts.params.dynamicVram === 'enabled' && cpu) {
    checks.push(settingsCheck('dynamic-vram-cpu', 'CPU 模式不能强制启用动态显存'))
  }
  const torchVersion = facts.runtime.torch?.version?.match(/^(\d+)\.(\d+)/)
  if (
    facts.params.dynamicVram === 'enabled' &&
    torchVersion &&
    Number(torchVersion[1]) === 2 &&
    Number(torchVersion[2]) < 8
  ) {
    checks.push(
      settingsCheck(
        'dynamic-vram-torch',
        '动态显存需要 PyTorch 2.8 或更高版本，请更新环境或改为自动'
      )
    )
  }
  if (
    ['split', 'quad'].includes(String(facts.params.attention)) &&
    !facts.params.disableXformers &&
    getRuntimePackageVersion(facts.runtime, 'xformers')
  ) {
    checks.push(
      settingsCheck(
        'attention-xformers',
        '已安装的 xformers 会优先于 Split / Quad 注意力，请禁用 xformers 以使用所选实现',
        'warning'
      )
    )
  }
  return checks
}
