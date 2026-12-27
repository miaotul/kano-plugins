import type { LaunchProvider, ParamDefinition, ParamGroup } from '@syncshio/kano-plugin-sdk'
import { LAUNCH_CHECK_ACTION_IDS } from '@syncshio/kano-plugin-sdk'
import { buildLocalWebviewUrl, resolvePath } from '@syncshio/kano-plugin-sdk/host'

export const groups: ParamGroup[] = [
  { id: 'runtime', label: '运行环境', order: 1 },
  { id: 'server', label: '网关端口', order: 2 }
]

export const params: ParamDefinition[] = [
  {
    id: 'pythonPath',
    label: 'Python 可执行文件',
    type: 'path',
    pathKind: 'file',
    required: true,
    default: 'D:\\pycharm\\anaconda\\python.exe',
    group: 'runtime',
    description: '用于运行 gateway.py 的 Python 解释器路径'
  },
  {
    id: 'port',
    label: '网关端口',
    type: 'port',
    min: 1,
    max: 65535,
    integer: true,
    default: 8787,
    group: 'server',
    description: '手机通过 EasyTier 访问 http://10.187.234.1:8787'
  },
  {
    id: 'extraArgs',
    label: '额外参数',
    type: 'text',
    default: '',
    group: 'server'
  }
]

export function serverUrl(p: Record<string, unknown>): string {
  return buildLocalWebviewUrl({ port: p.port, defaultPort: 8787 })
}

export const launchProvider: LaunchProvider = {
  entry: { type: 'binary', path: { param: 'pythonPath' } },
  dependencies: false,
  groups,
  params,
  extraArgs: { param: 'extraArgs', target: 'argv' },
  getWebViewUrl: serverUrl,
  strategy: {
    requirements: {},
    async compile(facts, api) {
      const draft = await api.launch.compileLaunchProvider(facts, launchProvider)
      const script = resolvePath(facts.app.path, 'gateway.py')
      return {
        ...draft,
        args: [script, ...draft.args],
        env: {
          ...draft.env,
          PYTHONUNBUFFERED: '1',
          NO_PROXY: 'localhost,127.0.0.1'
        }
      }
    },
    async preflight(facts, api) {
      const pythonPath = String(facts.params.pythonPath || '')
      const checks = await api.launch.checkPaths([
        {
          id: 'mobile-gateway-script',
          paths: [resolvePath(facts.app.path, 'gateway.py')],
          successMessage: '已找到 gateway.py',
          failureMessage: '未找到 gateway.py，请确认导入的是「手机生图」目录'
        },
        ...(pythonPath
          ? [
              {
                id: 'mobile-gateway-python',
                paths: [pythonPath],
                successMessage: '已找到 Python 解释器',
                failureMessage: `未找到 Python 解释器：${pythonPath}`,
                actions: [{ id: LAUNCH_CHECK_ACTION_IDS.OpenLaunchSettings, label: '启动参数' }]
              }
            ]
          : [])
      ])
      const port = Number(facts.params.port || 8787)
      checks.push(...(await api.launch.checkHttpPort(port, 'mobile-gateway-port')))
      return checks
    }
  }
}
