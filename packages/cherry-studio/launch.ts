import type { LaunchProvider, ParamDefinition, ParamGroup } from '@syncshio/kano-plugin-sdk'
import { LAUNCH_CHECK_ACTION_IDS } from '@syncshio/kano-plugin-sdk'
import { resolvePath } from '@syncshio/kano-plugin-sdk/host'

export const groups: ParamGroup[] = [
  { id: 'app', label: '程序与代理', order: 1 },
  { id: 'advanced', label: '高级参数', order: 2, collapsed: true }
]

export const params: ParamDefinition[] = [
  {
    id: 'executable',
    label: 'Cherry Studio 可执行文件',
    type: 'path',
    pathKind: 'file',
    required: true,
    default: 'Cherry-Studio-Portable.exe',
    group: 'app',
    description: '便携版默认为 Cherry-Studio-Portable.exe，安装版可改为 Cherry Studio.exe'
  },
  {
    id: 'noProxyLocal',
    label: '本机模型请求绕过代理',
    description: '注入 NO_PROXY=localhost,127.0.0.1，避免调用本地 Ollama / Forge 时报错',
    type: 'boolean',
    default: true,
    group: 'app',
    env: (value) => (value ? { NO_PROXY: 'localhost,127.0.0.1' } : {})
  },
  {
    id: 'proxyServer',
    label: '指定代理服务器（可选）',
    type: 'string',
    default: '',
    placeholder: 'http://127.0.0.1:7897',
    group: 'advanced',
    cli: { arg: '--proxy-server', format: 'equals', when: 'truthy' }
  },
  {
    id: 'extraArgs',
    label: '额外启动参数',
    type: 'text',
    default: '',
    group: 'advanced'
  }
]

export const launchProvider: LaunchProvider = {
  entry: { type: 'binary', path: { param: 'executable' } },
  dependencies: false,
  groups,
  params,
  extraArgs: { param: 'extraArgs', target: 'argv' },
  strategy: {
    requirements: {},
    async preflight(facts, api) {
      const exe = String(facts.params.executable || 'Cherry-Studio-Portable.exe')
      return api.launch.checkPaths([
        {
          id: 'cherry-studio-executable',
          paths: [resolvePath(facts.app.path, exe)],
          successMessage: '已找到 Cherry Studio 程序',
          failureMessage: `未找到 Cherry Studio 可执行文件：${exe}`,
          actions: [{ id: LAUNCH_CHECK_ACTION_IDS.OpenLaunchSettings, label: '启动参数' }]
        }
      ])
    }
  }
}
