import { nextTick, reactive } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanupMountedPluginComponents, HostNode, mount } from '@syncshio/kano-plugin-sdk/testing'
import { LoaderUtils } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import Model3DViewer from './Model3DViewer.vue'
import { configureModelLoader } from './model-resources'

vi.mock('three', async (load) => ({
  ...(await load<typeof import('three')>()),
  WebGLRenderer: class {
    domElement = {}
    setPixelRatio() {}
    setSize() {}
    render() {}
    dispose() {}
  }
}))
vi.mock('three/examples/jsm/controls/OrbitControls.js', () => ({
  OrbitControls: class {
    update() {}
    dispose() {}
  }
}))

afterEach(() => {
  cleanupMountedPluginComponents()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(HostNode.prototype, 'appendChild')
})

function mediaFileUrl(path: string) {
  return 'http://127.0.0.1/media/file?path=' + encodeURIComponent(path)
}

it.each([
  ['/data/model/a.gltf', './mesh%201.bin', '/data/model/mesh 1.bin'],
  ['D:\\设计\\模型\\a.glb', '../纹理/blue%23sky.png?v=1', 'D:\\设计\\纹理\\blue#sky.png'],
  [
    '\\\\server\\share\\model\\a.fbx',
    'textures\\base.png',
    '\\\\server\\share\\model\\textures\\base.png'
  ]
])('serves related files beside %s through the host', (model, reference, expected) => {
  const loader = configureModelLoader(
    model.endsWith('.fbx') ? new FBXLoader() : new GLTFLoader(),
    model,
    mediaFileUrl
  )
  const resolve = (url: string) =>
    loader.manager.resolveURL(LoaderUtils.resolveURL(url, loader.resourcePath))
  expect(resolve(reference)).toBe(mediaFileUrl(expected))
  for (const url of [
    mediaFileUrl(model),
    'data:application/octet-stream;base64,AQ==',
    'blob:local-test',
    'https://example.org/t.png'
  ]) {
    expect(resolve(url)).toBe(url)
  }
})

it('loads a glTF whose vertex positions are in an external buffer', async () => {
  const loader = configureModelLoader(new GLTFLoader(), '/art/mesh.gltf', mediaFileUrl)
  const requests: string[] = []
  vi.stubGlobal('ProgressEvent', class {})
  vi.stubGlobal('fetch', async (request: Request) => {
    requests.push(request.url)
    return new Response(new Float32Array([1, 2, 3]).buffer)
  })
  const json = {
    asset: { version: '2.0' },
    buffers: [{ uri: 'data/mesh.bin', byteLength: 12 }],
    bufferViews: [{ buffer: 0, byteLength: 12 }],
    accessors: [
      { bufferView: 0, count: 1, componentType: 5126, type: 'VEC3', min: [1, 2, 3], max: [1, 2, 3] }
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 0 }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
    scene: 0
  }
  const result = await loader.parseAsync(JSON.stringify(json), loader.resourcePath)
  expect(requests).toEqual([mediaFileUrl('/art/data/mesh.bin')])
  expect(result.scene.children).toHaveLength(1)
})

it('reuses the canvas when moving from USDZ to GLB and back during a load', async () => {
  const appendChild = vi.fn()
  Object.defineProperty(HostNode.prototype, 'appendChild', {
    configurable: true,
    value: appendChild
  })
  vi.stubGlobal('WebGLRenderingContext', class {})
  vi.stubGlobal('window', { devicePixelRatio: 1 })
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  const load = vi
    .spyOn(GLTFLoader.prototype, 'loadAsync')
    .mockImplementation(() => new Promise(() => {}))
  const asset = (name: string) => ({
    item: { name, path: '/art/' + name, size: 512, kind: 'model3d' },
    source: mediaFileUrl('/art/' + name)
  })
  const props = reactive({
    ...asset('a.usdz'),
    mediaFileUrl,
    hasPrevious: true,
    hasNext: true,
    busy: false
  })
  const root = mount(Model3DViewer, props)
  await nextTick()
  expect(root.content).toContain('暂不支持预览')
  const canvas = () => root.find((node) => String(node.props['aria-label']).endsWith('3D 交互画布'))
  const original = canvas()
  expect(original).toBeDefined()
  for (const name of ['first.glb', 'second.glb']) {
    Object.assign(props, asset(name))
    await vi.waitFor(() => expect(load).toHaveBeenCalledWith(props.source))
    expect(canvas()).toBe(original)
    expect(root.content).not.toContain('加载失败')
    Object.assign(props, asset('a.usdz'))
    await nextTick()
    expect(root.content).not.toContain('正在加载')
  }
  expect(appendChild).toHaveBeenCalledOnce()
})
