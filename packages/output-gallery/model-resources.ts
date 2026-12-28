import type { PluginFsApi } from '@syncshio/kano-plugin-sdk'
import { LoadingManager, type Loader } from 'three'

// The host serves files by query parameter. Three's URL base would otherwise
// resolve external buffers and textures relative to the HTTP media endpoint.
const resourceBase = 'kano-model-resource:/'

function siblingPath(modelPath: string, reference: string) {
  const separator = modelPath.includes('\\') ? '\\' : '/'
  const parts = modelPath.replaceAll('\\', '/').split('/')
  parts.pop()
  const rootDepth = modelPath.startsWith('\\\\') || modelPath.startsWith('//') ? 4 : 1
  for (const part of reference.replaceAll('\\', '/').split('/')) {
    if (part === '..') {
      if (parts.length > rootDepth) parts.pop()
    } else if (part && part !== '.') {
      parts.push(part)
    }
  }
  return parts.join(separator)
}

export function configureModelLoader<T extends Loader>(
  loader: T,
  modelPath: string,
  mediaFileUrl: PluginFsApi['mediaFileUrl']
): T {
  loader.setResourcePath(resourceBase)
  loader.manager = new LoadingManager().setURLModifier((url) => {
    if (!url.startsWith(resourceBase)) return url
    const reference = url.slice(resourceBase.length)
    if (/^(?:data:|blob:|https?:|\/\/)/i.test(reference)) return reference
    let path = reference.split(/[?#]/, 1)[0]
    try {
      path = decodeURIComponent(path)
    } catch {
      // File names exported by some tools contain literal percent signs.
    }
    return mediaFileUrl(siblingPath(modelPath, path))
  })
  return loader
}
