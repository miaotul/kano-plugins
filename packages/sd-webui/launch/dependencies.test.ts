import { describe, expect, it } from 'vitest'
import type { LaunchFacts } from '@syncshio/kano-plugin-sdk'
import {
  DEFAULT_OPENAI_CLIP_URL,
  getSdWebuiDependencies,
  hasInstalledClipPackage,
  resolveSdWebuiClipRequirement
} from './dependencies'
import { evaluateSdWebuiRuntime } from './preflight'

function createFacts(overrides: Partial<LaunchFacts> = {}): LaunchFacts {
  return {
    app: {
      id: 'sd-1',
      name: 'SD WebUI',
      path: 'D:/apps/sd-webui',
      pluginId: 'sd-webui',
      ...(overrides.app ?? {})
    },
    params: overrides.params ?? {},
    repo: overrides.repo,
    host: overrides.host ?? {
      status: 'collected',
      os: { name: 'windows', platform: 'win32', version: '10.0', architecture: 'x64' },
      platform: {},
      cpu: { model: 'CPU', cores: 8, threads: 16 },
      memory: { total: 32_000, available: 16_000 },
      gpus: [],
      backends: {}
    },
    runtime: overrides.runtime ?? {
      status: 'collected',
      packages: [{ name: 'torch', version: '2.1.2+cu121' }]
    }
  }
}

describe('sd-webui launch dependencies', () => {
  it('declares missing OpenAI CLIP package for A1111/Forge when runtime facts are collected', () => {
    const spec = getSdWebuiDependencies(createFacts())
    expect(spec).toEqual({
      files: [{ path: 'requirements.txt', optional: true }],
      packages: [`clip @ ${DEFAULT_OPENAI_CLIP_URL}`]
    })
  })

  it('omits CLIP when clip or clip-anytorch is already installed', () => {
    const withClip = createFacts({
      runtime: {
        status: 'collected',
        packages: [
          { name: 'torch', version: '2.1.2+cu121' },
          { name: 'clip', version: '1.0' }
        ]
      }
    })
    expect(hasInstalledClipPackage(withClip.runtime)).toBe(true)
    expect(getSdWebuiDependencies(withClip)).toEqual({
      files: [{ path: 'requirements.txt', optional: true }]
    })

    const withAnytorch = createFacts({
      runtime: {
        status: 'collected',
        packages: [{ name: 'clip-anytorch', version: '2.6.0' }]
      }
    })
    expect(hasInstalledClipPackage(withAnytorch.runtime)).toBe(true)
    expect(getSdWebuiDependencies(withAnytorch)).toEqual({
      files: [{ path: 'requirements.txt', optional: true }]
    })
  })

  it('respects skipInstall, vladmandic fork, and uncollected runtime facts', () => {
    expect(getSdWebuiDependencies(createFacts({ params: { skipInstall: true } }))).toBe(false)

    expect(
      getSdWebuiDependencies(
        createFacts({
          repo: {
            commit: 'abc',
            commitShort: 'abc',
            branch: 'master',
            tags: [],
            remoteUrl: 'https://github.com/vladmandic/automatic.git',
            forkId: 'vladmandic'
          }
        })
      )
    ).toEqual({ files: [{ path: 'requirements.txt', optional: true }] })

    expect(
      getSdWebuiDependencies(
        createFacts({
          runtime: { status: 'failed' }
        })
      )
    ).toEqual({ files: [{ path: 'requirements.txt', optional: true }] })
  })

  it('honors configured CLIP_PACKAGE and inherits Git mirror from STABLE_DIFFUSION_REPO', () => {
    expect(
      resolveSdWebuiClipRequirement(
        createFacts({
          app: {
            id: 'sd-1',
            name: 'SD WebUI',
            path: 'D:/apps/sd-webui',
            pluginId: 'sd-webui',
            configuredEnv: {
              STABLE_DIFFUSION_REPO:
                'https://mirror.example/https://github.com/w-e-w/stablediffusion.git'
            }
          }
        })
      )
    ).toBe(
      'clip @ https://mirror.example/https://github.com/openai/CLIP/archive/d50d76daa670286dd6cacf3bcd80b5e4823fc8e1.zip'
    )

    expect(
      resolveSdWebuiClipRequirement(
        createFacts({
          app: {
            id: 'sd-1',
            name: 'SD WebUI',
            path: 'D:/apps/sd-webui',
            pluginId: 'sd-webui',
            configuredEnv: {
              CLIP_PACKAGE: 'https://custom.example/clip.zip'
            }
          }
        })
      )
    ).toBe('clip @ https://custom.example/clip.zip')

    expect(
      resolveSdWebuiClipRequirement(
        createFacts({
          app: {
            id: 'sd-1',
            name: 'SD WebUI',
            path: 'D:/apps/sd-webui',
            pluginId: 'sd-webui',
            configuredEnv: {
              CLIP_PACKAGE: 'clip-anytorch==2.6.0'
            }
          }
        })
      )
    ).toBe('clip-anytorch==2.6.0')

    expect(
      resolveSdWebuiClipRequirement(
        createFacts({
          app: {
            id: 'sd-1',
            name: 'SD WebUI',
            path: 'D:/apps/sd-webui',
            pluginId: 'sd-webui',
            configuredEnv: {
              CLIP_PACKAGE: '--no-deps clip-anytorch'
            }
          }
        })
      )
    ).toBeNull()
  })

  it('warns in preflight when clip is missing and suppresses warning once installed', () => {
    const candidate = {
      id: 'cuda:0',
      backend: 'cuda' as const,
      vendor: 'nvidia' as const,
      name: 'RTX 4090',
      vramMB: 24576,
      selectable: true,
      gpuId: 'gpu-0',
      gpuOrdinal: 0,
      reasons: [],
      features: {}
    }

    const missingChecks = evaluateSdWebuiRuntime(createFacts(), candidate, {})
    expect(missingChecks).toContainEqual(
      expect.objectContaining({
        id: 'sd-webui-clip-missing',
        passed: false,
        severity: 'warning'
      })
    )

    const readyChecks = evaluateSdWebuiRuntime(
      createFacts({
        runtime: {
          status: 'collected',
          packages: [
            { name: 'torch', version: '2.1.2+cu121' },
            { name: 'clip', version: '1.0' }
          ]
        }
      }),
      candidate,
      {}
    )
    expect(readyChecks.some((c) => c.id === 'sd-webui-clip-missing')).toBe(false)
  })
})
