import { describe, expect, it, vi } from 'vitest'
import type { LaunchFacts, LaunchRunContext } from '@syncshio/kano-plugin-sdk'
import { createForgeForkDetectionParticipant } from '../index'
import { detectForgeVersionFromSource, detectForkFromRemote, isForgeNeoFork } from '../types'
import { getSdWebuiDependencies } from './dependencies'
import { evaluateSdWebuiRuntime } from './preflight'

function createForgeNeoFacts(overrides: Partial<LaunchFacts> = {}): LaunchFacts {
  return {
    app: {
      id: 'forge-neo-1',
      name: 'SD WebUI Forge Neo',
      path: 'D:/apps/sd-webui-forge-neo',
      pluginId: 'sd-webui',
      ...(overrides.app ?? {})
    },
    params: overrides.params ?? {},
    repo: overrides.repo ?? {
      commit: 'd36fbbd7c826220a6a36a2234bde4c2395b98052',
      commitShort: 'd36fbbd',
      branch: 'neo',
      tags: [],
      remoteUrl: 'https://github.com/Haoming02/sd-webui-forge-classic.git',
      forkId: 'forge-neo'
    },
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
      python: {
        path: 'D:/apps/sd-webui-forge-neo/.kano/venv/Scripts/python.exe',
        version: '3.13.15'
      },
      torch: { version: '2.15.0+cu134', cudaVersion: '13.4' },
      packages: [
        { name: 'torch', version: '2.15.0+cu134' },
        { name: 'torchvision', version: '0.29.2+cu134' },
        { name: 'numpy', version: '2.3.5' },
        { name: 'gradio', version: '4.40.0' }
      ]
    }
  }
}

describe('Forge Neo fork detection and preflight', () => {
  it('distinguishes Forge Neo from Forge Classic and legacy Forge remotes', () => {
    expect(
      detectForkFromRemote({
        remoteUrl: 'https://github.com/Haoming02/sd-webui-forge-classic.git',
        branch: 'neo',
        tags: [],
        commit: 'd36fbbd'
      })
    ).toBe('forge-neo')

    // Detached HEAD on a pinned commit from Haoming02/sd-webui-forge-classic defaults to neo.
    expect(
      detectForkFromRemote({
        remoteUrl: 'https://github.com/Haoming02/sd-webui-forge-classic.git',
        branch: 'HEAD',
        tags: [],
        commit: 'd36fbbd7c826220a6a36a2234bde4c2395b98052'
      })
    ).toBe('forge-neo')

    expect(
      detectForkFromRemote({
        remoteUrl: 'https://github.com/Haoming02/sd-webui-forge-classic.git',
        branch: 'classic',
        tags: [],
        commit: '9cedffa'
      })
    ).toBe('forge')

    expect(
      detectForkFromRemote({
        remoteUrl: 'https://github.com/lllyasviel/stable-diffusion-webui-forge.git',
        branch: 'main',
        tags: [],
        commit: '1234567'
      })
    ).toBe('forge')

    expect(
      detectForkFromRemote({
        remoteUrl: 'https://mirror.example/custom/repo.git',
        branch: 'neo',
        tags: [],
        commit: 'd36fbbd'
      })
    ).toBe('forge-neo')

    expect(isForgeNeoFork('forge-neo')).toBe(true)
    expect(isForgeNeoFork('forge')).toBe(false)
    expect(detectForgeVersionFromSource('version = "neo"\nrelease = "2.34"\n')).toBe('forge-neo')
    expect(detectForgeVersionFromSource("version = 'classic'\n")).toBe('forge')
  })

  it('refines forkId from modules_forge/forge_version.py for non-git or detached installs', async () => {
    const participant = createForgeForkDetectionParticipant()
    const ctx = {
      facts: createForgeNeoFacts({
        repo: {
          commit: '',
          commitShort: '',
          branch: 'master',
          tags: [],
          remoteUrl: '',
          forkId: 'unknown'
        }
      }),
      api: {
        launch: {
          resolvePath: (root: string, rel: string) => `${root}/${rel}`
        },
        fs: {
          exists: vi.fn(async () => true),
          readFile: vi.fn(async () => 'version = "neo"\nrelease = "2.34"\n')
        }
      }
    } as unknown as LaunchRunContext

    await participant.collectFacts?.(ctx)
    expect(ctx.facts.repo?.forkId).toBe('forge-neo')

    vi.mocked(ctx.api.fs.readFile).mockResolvedValueOnce('version = "classic"\n')
    await participant.collectFacts?.(ctx)
    expect(ctx.facts.repo?.forkId).toBe('forge')
  })

  it('skips CLIP management and numpy<2 warning on Forge Neo, and validates Python/Gradio/DirectML', () => {
    const cudaCandidate = {
      id: 'cuda:0',
      backend: 'cuda' as const,
      vendor: 'nvidia' as const,
      name: 'RTX 4090',
      vramMB: 24564,
      selectable: true,
      gpuId: 'gpu-0',
      gpuOrdinal: 0,
      reasons: [],
      features: { fp16: true, bf16: true, memoryPools: true }
    }

    const healthyFacts = createForgeNeoFacts()
    expect(getSdWebuiDependencies(healthyFacts)).toEqual({
      files: [{ path: 'requirements.txt', optional: true }]
    })

    const healthyChecks = evaluateSdWebuiRuntime(healthyFacts, cudaCandidate, {})
    expect(healthyChecks.some((c) => c.id === 'sd-webui-clip-missing')).toBe(false)
    expect(healthyChecks.some((c) => c.id === 'sd-webui-numpy-major-version')).toBe(false)
    expect(healthyChecks.some((c) => c.id === 'sd-webui-forge-neo-python-version')).toBe(false)
    expect(healthyChecks.some((c) => c.id === 'sd-webui-forge-neo-gradio-version')).toBe(false)
    expect(healthyChecks.some((c) => !c.passed && c.severity === 'error')).toBe(false)

    const outdatedChecks = evaluateSdWebuiRuntime(
      createForgeNeoFacts({
        runtime: {
          status: 'collected',
          python: { path: 'D:/python311/python.exe', version: '3.11.9' },
          torch: { version: '2.15.0+cu134', cudaVersion: '13.4' },
          packages: [
            { name: 'torch', version: '2.15.0+cu134' },
            { name: 'numpy', version: '2.3.5' },
            { name: 'gradio', version: '5.12.0' }
          ]
        }
      }),
      cudaCandidate,
      {}
    )
    expect(outdatedChecks).toContainEqual(
      expect.objectContaining({
        id: 'sd-webui-forge-neo-python-version',
        severity: 'warning',
        passed: false
      })
    )
    expect(outdatedChecks).toContainEqual(
      expect.objectContaining({
        id: 'sd-webui-forge-neo-gradio-version',
        severity: 'warning',
        passed: false
      })
    )

    const dmlChecks = evaluateSdWebuiRuntime(
      healthyFacts,
      { ...cudaCandidate, backend: 'directml', vendor: 'amd', name: 'Radeon' },
      {}
    )
    expect(dmlChecks).toContainEqual(
      expect.objectContaining({
        id: 'sd-webui-forge-neo-directml-unsupported',
        severity: 'error',
        passed: false
      })
    )
  })
})
