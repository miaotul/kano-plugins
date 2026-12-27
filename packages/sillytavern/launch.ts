import type { LaunchProvider, ParamDefinition, ParamGroup } from '@syncshio/kano-plugin-sdk'
import { LAUNCH_CHECK_ACTION_IDS } from '@syncshio/kano-plugin-sdk'
import { buildLocalWebviewUrl, resolvePath } from '@syncshio/kano-plugin-sdk/host'

export const groups: ParamGroup[] = [
  { id: 'server', label: '服务与网络', order: 1 },
  { id: 'storage', label: '数据与代理', order: 2 },
  { id: 'advanced', label: '高级参数', order: 3, collapsed: true }
]

export const params: ParamDefinition[] = [
  {
    id: 'port',
    label: '监听端口',
    type: 'port',
    min: 1,
    max: 65535,
    integer: true,
    default: 8000,
    group: 'server',
    cli: { arg: '--port', format: 'value', when: 'changed' }
  },
  {
    id: 'listen',
    label: '允许局域网/组网访问',
    description: '监听 0.0.0.0，方便手机通过 EasyTier 或局域网连接酒馆',
    type: 'boolean',
    default: false,
    group: 'server',
    cli: '--listen'
  },
  {
    id: 'dataRoot',
    label: '数据目录 (dataRoot)',
    description: '留空使用 SillyTavern 默认 data 目录',
    type: 'path',
    pathKind: 'directory',
    default: '',
    group: 'storage',
    cli: { arg: '--dataRoot', format: 'value', resolvePath: true, when: 'truthy' }
  },
  {
    id: 'noProxyLocal',
    label: '本机请求绕过系统代理',
    description: '设置 NO_PROXY=localhost,127.0.0.1，避免连接本地 Ollama 时走代理失败',
    type: 'boolean',
    default: true,
    group: 'storage',
    env: (value) => (value ? { NO_PROXY: 'localhost,127.0.0.1' } : {})
  },
  {
    id: 'extraArgs',
    label: '额外启动参数',
    type: 'text',
    default: '',
    group: 'advanced',
    placeholder: '--disableCsrf'
  }
]

export function serverUrl(p: Record<string, unknown>): string {
  return buildLocalWebviewUrl({ port: p.port, defaultPort: 8000 })
}

export const launchProvider: LaunchProvider = {
  entry: {
    type: 'node',
    script: 'server.js'
  },
  dependencies: false,
  groups,
  params,
  extraArgs: { param: 'extraArgs', target: 'argv' },
  getWebViewUrl: serverUrl,
  strategy: {
    requirements: {},
    async preflight(facts, api) {
      const checks = await api.launch.checkPaths([
        {
          id: 'sillytavern-server',
          paths: [resolvePath(facts.app.path, 'server.js')],
          successMessage: '已找到 server.js',
          failureMessage: '未找到 SillyTavern 入口文件 server.js，请确认导入的是酒馆根目录',
          actions: [{ id: LAUNCH_CHECK_ACTION_IDS.OpenLaunchSettings, label: '启动参数' }]
        }
      ])
      const port = Number(facts.params.port || 8000)
      checks.push(...(await api.launch.checkHttpPort(port, 'sillytavern-port')))
      return checks
    }
  }
}
