import type { LaunchProvider, ParamDefinition, ParamGroup } from '@syncshio/kano-plugin-sdk'
import { LAUNCH_CHECK_ACTION_IDS } from '@syncshio/kano-plugin-sdk'
import { buildLocalWebviewUrl, resolvePath } from '@syncshio/kano-plugin-sdk/host'

export const groups: ParamGroup[] = [
  { id: 'runtime', label: '程序与模型目录', order: 1 },
  { id: 'vram', label: '显存与并发策略', order: 2 },
  { id: 'server', label: '服务地址', order: 3 }
]

export const params: ParamDefinition[] = [
  {
    id: 'executable',
    label: 'Ollama 可执行文件',
    type: 'path',
    pathKind: 'file',
    required: true,
    group: 'runtime',
    defaultFn: (ctx) => (ctx.os === 'windows' ? 'ollama.exe' : 'ollama'),
    description: '支持相对应用目录路径或绝对路径'
  },
  {
    id: 'modelsDir',
    label: '模型存储目录 (OLLAMA_MODELS)',
    type: 'path',
    pathKind: 'directory',
    default: '../Ollama_Models',
    group: 'runtime',
    description: '固定指向 D 盘模型库，避免占用 C 盘空间'
  },
  {
    id: 'keepAlive',
    label: '空闲显存保留时长',
    type: 'select',
    default: '2m',
    group: 'vram',
    options: [
      { value: '0', label: '用完立即释放 (0)' },
      { value: '2m', label: '2 分钟（8GB 显存推荐）' },
      { value: '5m', label: '5 分钟（默认）' },
      { value: '15m', label: '15 分钟' },
      { value: '30m', label: '30 分钟' }
    ],
    description: '生图前可减少文字模型常驻显存的时间'
  },
  {
    id: 'maxLoadedModels',
    label: '最大同时加载模型数',
    type: 'number',
    min: 1,
    max: 4,
    integer: true,
    default: 1,
    group: 'vram'
  },
  {
    id: 'numParallel',
    label: '单模型并发数',
    type: 'number',
    min: 1,
    max: 8,
    integer: true,
    default: 1,
    group: 'vram'
  },
  {
    id: 'flashAttention',
    label: '启用 Flash Attention',
    type: 'boolean',
    default: true,
    group: 'vram',
    description: '降低长上下文（如 32K）显存占用'
  },
  {
    id: 'host',
    label: '监听地址',
    type: 'string',
    default: '127.0.0.1',
    required: true,
    group: 'server'
  },
  {
    id: 'port',
    label: '监听端口',
    type: 'port',
    min: 1,
    max: 65535,
    integer: true,
    default: 11434,
    group: 'server'
  }
]

export function serverUrl(p: Record<string, unknown>): string {
  return buildLocalWebviewUrl({ host: p.host, port: p.port, defaultPort: 11434 })
}

export const launchProvider: LaunchProvider = {
  entry: { type: 'binary', path: { param: 'executable' } },
  dependencies: false,
  groups,
  params,
  presets: [
    {
      id: 'vram-8gb',
      name: '8GB 显存省显存预设',
      description: '单模型、空闲 2 分钟自动释放显存并开启 Flash Attention',
      icon: 'i-lucide-cpu',
      isDefault: true,
      params: {
        keepAlive: '2m',
        maxLoadedModels: 1,
        numParallel: 1,
        flashAttention: true
      }
    },
    {
      id: 'resident',
      name: '长对话常驻模式',
      description: '空闲保留 30 分钟，适合连续使用 Cherry Studio / 酒馆',
      icon: 'i-lucide-zap',
      params: {
        keepAlive: '30m',
        maxLoadedModels: 1,
        numParallel: 1,
        flashAttention: true
      }
    }
  ],
  getWebViewUrl: serverUrl,
  strategy: {
    requirements: {},
    async compile(facts, api) {
      const draft = await api.launch.compileLaunchProvider(facts, launchProvider)
      const host = String(facts.params.host || '127.0.0.1').trim() || '127.0.0.1'
      const port = Number(facts.params.port || 11434)
      const modelsDirRaw = String(facts.params.modelsDir ?? '').trim()
      const env: Record<string, string> = {
        ...draft.env,
        OLLAMA_HOST: `${host}:${port}`,
        OLLAMA_KEEP_ALIVE: String(facts.params.keepAlive ?? '2m'),
        OLLAMA_MAX_LOADED_MODELS: String(facts.params.maxLoadedModels ?? 1),
        OLLAMA_NUM_PARALLEL: String(facts.params.numParallel ?? 1),
        NO_PROXY: 'localhost,127.0.0.1'
      }
      if (modelsDirRaw) {
        env.OLLAMA_MODELS = resolvePath(facts.app.path, modelsDirRaw)
      }
      if (facts.params.flashAttention !== false) {
        env.OLLAMA_FLASH_ATTENTION = '1'
      }
      return {
        ...draft,
        args: ['serve', ...draft.args],
        env
      }
    },
    async preflight(facts, api) {
      const exe = String(facts.params.executable || 'ollama.exe')
      const checks = await api.launch.checkPaths([
        {
          id: 'ollama-executable',
          paths: [resolvePath(facts.app.path, exe)],
          successMessage: '已找到 Ollama 可执行文件',
          failureMessage: `未找到 Ollama 可执行文件：${exe}`,
          actions: [{ id: LAUNCH_CHECK_ACTION_IDS.OpenLaunchSettings, label: '启动参数' }]
        }
      ])
      const url = new URL(serverUrl(facts.params))
      checks.push(
        ...(await api.launch.checkHttpPort(
          Number(url.port),
          'ollama-port',
          url.hostname.replace(/^\[|\]$/g, '')
        ))
      )
      return checks
    }
  }
}
