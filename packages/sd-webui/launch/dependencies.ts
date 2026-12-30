import type { LaunchFacts, PythonDependencySpec } from '@syncshio/kano-plugin-sdk'
import { getRuntimePackageVersion } from '@syncshio/kano-plugin-sdk/host'
import { isForgeNeoFork } from '../types'

const DEFAULT_OPENAI_CLIP_ARCHIVE_PATH =
  '/openai/CLIP/archive/d50d76daa670286dd6cacf3bcd80b5e4823fc8e1.zip'

export const DEFAULT_OPENAI_CLIP_URL = `https://github.com${DEFAULT_OPENAI_CLIP_ARCHIVE_PATH}`

function readEnvCaseInsensitive(
  env: Record<string, string> | undefined,
  name: string
): string | undefined {
  if (!env) return undefined
  const target = name.toUpperCase()
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() === target) {
      return value
    }
  }
  return undefined
}

function inferClipUrlFromConfiguredEnv(env: Record<string, string> | undefined): string {
  const sdRepo = readEnvCaseInsensitive(env, 'STABLE_DIFFUSION_REPO')?.trim()
  if (sdRepo) {
    const match = /^(https?:\/\/.+)\/(?:w-e-w|Stability-AI)\/stablediffusion(?:\.git)?\/?$/i.exec(
      sdRepo
    )
    if (match?.[1]) {
      return `${match[1].replace(/\/+$/, '')}${DEFAULT_OPENAI_CLIP_ARCHIVE_PATH}`
    }
  }
  return DEFAULT_OPENAI_CLIP_URL
}

/**
 * Normalizes the CLIP requirement into a PEP 508 specifier suitable for Kano's
 * protected uv dependency pipeline, honoring user CLIP_PACKAGE and Git mirrors.
 */
export function resolveSdWebuiClipRequirement(facts: LaunchFacts): string | null {
  const configured = readEnvCaseInsensitive(facts.app.configuredEnv, 'CLIP_PACKAGE')?.trim()
  if (configured) {
    if (/^skip$/i.test(configured)) {
      return null
    }
    if (/^(?:https?:\/\/|git\+|file:\/\/)/i.test(configured)) {
      if (/\s/.test(configured)) {
        return null
      }
      return `clip @ ${configured}`
    }
    // Ignore non-PEP-508 shell/pip flag overrides rather than passing raw flags as package specs.
    if (configured.startsWith('-') || /\s--?[a-z]/i.test(configured)) {
      return null
    }
    return configured
  }

  return `clip @ ${inferClipUrlFromConfiguredEnv(facts.app.configuredEnv)}`
}

export function hasInstalledClipPackage(runtime: LaunchFacts['runtime']): boolean {
  return Boolean(getRuntimePackageVersion(runtime, 'clip', 'clip-anytorch'))
}

export function shouldManageSdWebuiClip(facts: LaunchFacts): boolean {
  if (facts.params.skipInstall === true) return false
  if (facts.repo?.forkId === 'vladmandic' || isForgeNeoFork(facts.repo?.forkId)) return false
  return true
}

export function getSdWebuiDependencies(facts: LaunchFacts): PythonDependencySpec | false {
  if (facts.params.skipInstall === true) {
    return false
  }

  const files: NonNullable<PythonDependencySpec['files']> = [
    { path: 'requirements.txt', optional: true }
  ]

  if (
    shouldManageSdWebuiClip(facts) &&
    facts.runtime.status === 'collected' &&
    !hasInstalledClipPackage(facts.runtime)
  ) {
    const clipRequirement = resolveSdWebuiClipRequirement(facts)
    if (clipRequirement) {
      return { files, packages: [clipRequirement] }
    }
  }

  return { files }
}
