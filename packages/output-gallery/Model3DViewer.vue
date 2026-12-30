<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { KanoBadge, SegmentedControl } from '@syncshio/kano-plugin-sdk/host'
import { formatFileSize, type PluginFsApi } from '@syncshio/kano-plugin-sdk'
import { configureModelLoader } from './model-resources'
import PreviewStageNav from './PreviewStageNav.vue'
import {
  copyBlobImageToClipboard,
  fileExtensionBadge,
  formatCompactCount,
  sourceFormatLabel,
  type OutputFile
} from './output-gallery'

const props = defineProps<{
  item: OutputFile
  source: string
  mediaFileUrl: PluginFsApi['mediaFileUrl']
  thumbnailUrl?: string
  hasPrevious: boolean
  hasNext: boolean
  busy: boolean
  sourceFormat?: string
  hasCachedCover?: boolean
}>()

const emit = defineEmits<{
  move: [delta: number]
  captureCover: [payload: { path: string; dataBase64: string; manual: boolean }]
  toast: [payload: { level: 'success' | 'error'; title: string; message?: string }]
}>()

const hostRef = ref<HTMLDivElement>()
const loading = ref(false)
const error = ref('')
const unsupportedFormat = ref(false)

const renderMode = ref<'material' | 'wireframe' | 'normal'>('material')
const renderModes = [
  { value: 'material', label: '材质' },
  { value: 'wireframe', label: '线框' },
  { value: 'normal', label: '法线' }
]
const lightPreset = ref<'studio' | 'bright' | 'dramatic'>('studio')
const lightPresets = [
  { value: 'studio', label: '柔和' },
  { value: 'bright', label: '明亮' },
  { value: 'dramatic', label: '暗调' }
]
const showGrid = ref(true)
const autoRotate = ref(false)
const capturing = ref(false)
const statsText = ref('')

const ext = computed(() => {
  const dot = props.item.name.lastIndexOf('.')
  return dot >= 0 ? props.item.name.slice(dot).toLowerCase() : ''
})
const formatBadge = computed(
  () => props.item.mediaMeta?.format || fileExtensionBadge(props.item.name)
)
// Only show format in toolbar when it adds detail beyond the filename extension (e.g. Gaussian Splat).
const distinctFormatLabel = computed(() => {
  const fmt = props.item.mediaMeta?.format
  const rawExt = fileExtensionBadge(props.item.name)
  return fmt && fmt.toUpperCase() !== rawExt ? fmt : ''
})
const sourceLabel = computed(() => sourceFormatLabel(props.sourceFormat ?? props.item.sourceFormat))

const INTERACTIVE_EXTS = new Set(['.glb', '.gltf', '.obj', '.stl', '.ply', '.fbx', '.splat'])

let renderer: THREE.WebGLRenderer | null = null
let scene: THREE.Scene | null = null
let camera: THREE.PerspectiveCamera | null = null
let controls: OrbitControls | null = null
let gridHelper: THREE.GridHelper | null = null
let hemiLight: THREE.HemisphereLight | null = null
let keyLight: THREE.DirectionalLight | null = null
let fillLight: THREE.DirectionalLight | null = null
let currentRoot: THREE.Object3D | null = null
let mixer: THREE.AnimationMixer | null = null
let resizeObserver: ResizeObserver | undefined
let rafId = 0
let loadGen = 0
const clock = new THREE.Clock()
const originalMaterials = new WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]>()
const normalMaterial = new THREE.MeshNormalMaterial({ flatShading: false })
const defaultMeshMaterial = new THREE.MeshStandardMaterial({
  color: 0xd4d4d8,
  roughness: 0.48,
  metalness: 0.12
})

function disposeObject3D(obj: THREE.Object3D) {
  obj.traverse((child) => {
    if (
      child instanceof THREE.Mesh ||
      child instanceof THREE.Points ||
      child instanceof THREE.Line
    ) {
      child.geometry?.dispose()
      const mats = Array.isArray(child.material) ? child.material : [child.material]
      for (const m of mats) {
        if (!m || m === normalMaterial || m === defaultMeshMaterial) continue
        for (const value of Object.values(m)) {
          if (value instanceof THREE.Texture) value.dispose()
        }
        m.dispose()
      }
    }
  })
}

function clearCurrentModel() {
  if (mixer) {
    mixer.stopAllAction()
    mixer = null
  }
  if (currentRoot && scene) {
    scene.remove(currentRoot)
    disposeObject3D(currentRoot)
    currentRoot = null
  }
}

function applyLighting() {
  if (!hemiLight || !keyLight || !fillLight || !scene) return
  if (lightPreset.value === 'bright') {
    hemiLight.intensity = 1.65
    keyLight.intensity = 2.0
    fillLight.intensity = 1.1
    scene.background = new THREE.Color(0x27272a)
  } else if (lightPreset.value === 'dramatic') {
    hemiLight.intensity = 0.45
    keyLight.intensity = 2.6
    fillLight.intensity = 0.35
    scene.background = new THREE.Color(0x111114)
  } else {
    hemiLight.intensity = 1.1
    keyLight.intensity = 1.45
    fillLight.intensity = 0.65
    scene.background = new THREE.Color(0x1c1c20)
  }
}

function applyRenderMode() {
  if (!currentRoot) return
  currentRoot.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return
    if (!originalMaterials.has(child)) {
      originalMaterials.set(child, child.material)
    }
    const orig = originalMaterials.get(child)!
    if (renderMode.value === 'normal') {
      child.material = normalMaterial
    } else {
      child.material = orig
      const list = Array.isArray(orig) ? orig : [orig]
      for (const m of list) {
        if ('wireframe' in m) {
          ;(m as THREE.MeshStandardMaterial).wireframe = renderMode.value === 'wireframe'
        }
      }
    }
  })
}

function frameModel(root: THREE.Object3D) {
  if (!camera || !controls) return
  const box = new THREE.Box3().setFromObject(root)
  if (box.isEmpty()) return
  const center = box.getCenter(new THREE.Vector3())
  const size = box.getSize(new THREE.Vector3())
  const maxDim = Math.max(size.x, size.y, size.z, 0.001)
  const scale = 2.2 / maxDim
  root.scale.multiplyScalar(scale)
  root.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale)

  const fitted = new THREE.Box3().setFromObject(root)
  const fitCenter = fitted.getCenter(new THREE.Vector3())
  const fitSphere = fitted.getBoundingSphere(new THREE.Sphere())
  const radius = Math.max(fitSphere.radius, 0.5)

  camera.near = Math.max(0.01, radius / 100)
  camera.far = Math.max(100, radius * 40)
  camera.position.set(
    fitCenter.x + radius * 1.9,
    fitCenter.y + radius * 1.1,
    fitCenter.z + radius * 2.2
  )
  camera.updateProjectionMatrix()
  controls.target.copy(fitCenter)
  controls.update()
}

function resetCamera() {
  if (!currentRoot || !camera || !controls) return
  const box = new THREE.Box3().setFromObject(currentRoot)
  if (box.isEmpty()) return
  const center = box.getCenter(new THREE.Vector3())
  const sphere = box.getBoundingSphere(new THREE.Sphere())
  const radius = Math.max(sphere.radius, 0.5)
  camera.position.set(center.x + radius * 1.9, center.y + radius * 1.1, center.z + radius * 2.2)
  controls.target.copy(center)
  controls.update()
}

function computeStats(root: THREE.Object3D): string {
  let verts = 0
  let tris = 0
  let points = 0
  root.traverse((child) => {
    if (child instanceof THREE.Mesh && child.geometry) {
      const pos = child.geometry.getAttribute('position')
      if (pos) verts += pos.count
      const index = child.geometry.getIndex()
      tris += index ? Math.floor(index.count / 3) : pos ? Math.floor(pos.count / 3) : 0
    } else if (child instanceof THREE.Points && child.geometry) {
      const pos = child.geometry.getAttribute('position')
      if (pos) points += pos.count
    }
  })
  const parts: string[] = []
  if (tris > 0) parts.push(`${formatCompactCount(tris)} 面`)
  if (verts > 0) parts.push(`${formatCompactCount(verts)} 顶点`)
  if (points > 0) parts.push(`${formatCompactCount(points)} 点`)
  return parts.join(' · ')
}

// Parse standard 32-byte antimatter15 .splat binary format into a lightweight Three.js Points cloud.
async function loadSplatPoints(url: string, signal: AbortSignal): Promise<THREE.Object3D> {
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(`读取 Splat 失败（HTTP ${res.status}）`)
  const buf = await res.arrayBuffer()
  const count = Math.floor(buf.byteLength / 32)
  if (count <= 0) throw new Error('Splat 文件为空或格式无效')
  // Cap displayed points at 600k for smooth interactive FPS across GPUs.
  const maxPoints = 600_000
  const step = Math.max(1, Math.ceil(count / maxPoints))
  const outCount = Math.ceil(count / step)
  const positions = new Float32Array(outCount * 3)
  const colors = new Float32Array(outCount * 3)
  const dv = new DataView(buf)
  let outIdx = 0
  for (let i = 0; i < count && outIdx < outCount; i += step) {
    const base = i * 32
    positions[outIdx * 3] = dv.getFloat32(base, true)
    positions[outIdx * 3 + 1] = -dv.getFloat32(base + 4, true)
    positions[outIdx * 3 + 2] = -dv.getFloat32(base + 8, true)
    colors[outIdx * 3] = dv.getUint8(base + 24) / 255
    colors[outIdx * 3 + 1] = dv.getUint8(base + 25) / 255
    colors[outIdx * 3 + 2] = dv.getUint8(base + 26) / 255
    outIdx++
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  const material = new THREE.PointsMaterial({ size: 0.025, vertexColors: true })
  return new THREE.Points(geometry, material)
}

function captureSnapshot(manual: boolean) {
  if (!renderer || !scene || !camera || !currentRoot) return
  const prevGrid = gridHelper?.visible ?? false
  if (!manual && gridHelper) gridHelper.visible = false
  renderer.render(scene, camera)
  const dataUrl = renderer.domElement.toDataURL('image/jpeg', 0.86)
  if (!manual && gridHelper) {
    gridHelper.visible = prevGrid
    renderer.render(scene, camera)
  }
  emit('captureCover', { path: props.item.path, dataBase64: dataUrl, manual })
}

async function copyViewportScreenshot() {
  if (!renderer || !scene || !camera || capturing.value) return
  capturing.value = true
  try {
    renderer.render(scene, camera)
    const blob = await new Promise<Blob>((resolve, reject) =>
      renderer!.domElement.toBlob(
        (res: Blob | null) => (res ? resolve(res) : reject(new Error('3D 画面编码失败'))),
        'image/png'
      )
    )
    await copyBlobImageToClipboard(blob)
    emit('toast', { level: 'success', title: '已复制当前 3D 视角截图', message: props.item.name })
  } catch (reason) {
    emit('toast', { level: 'error', title: '截图复制失败', message: String(reason) })
  } finally {
    capturing.value = false
  }
}

function ensureRenderer(): boolean {
  const host = hostRef.value
  if (!host || typeof WebGLRenderingContext === 'undefined') return false
  if (renderer) return true

  const width = Math.max(host.clientWidth, 320)
  const height = Math.max(host.clientHeight, 240)
  renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: false })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(width, height)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  renderer.outputColorSpace = THREE.SRGBColorSpace
  host.innerHTML = ''
  host.appendChild(renderer.domElement)

  scene = new THREE.Scene()
  camera = new THREE.PerspectiveCamera(42, width / height, 0.01, 500)
  controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.08
  controls.autoRotate = autoRotate.value
  controls.autoRotateSpeed = 1.6

  hemiLight = new THREE.HemisphereLight(0xf4f4f8, 0x3b3b44, 1.1)
  scene.add(hemiLight)
  keyLight = new THREE.DirectionalLight(0xffffff, 1.45)
  keyLight.position.set(4, 7, 5)
  scene.add(keyLight)
  fillLight = new THREE.DirectionalLight(0xb8c7ff, 0.65)
  fillLight.position.set(-5, 3, -4)
  scene.add(fillLight)

  gridHelper = new THREE.GridHelper(6, 12, 0x52525b, 0x323238)
  gridHelper.visible = showGrid.value
  scene.add(gridHelper)

  applyLighting()

  const tick = () => {
    rafId = requestAnimationFrame(tick)
    const dt = clock.getDelta()
    if (mixer) mixer.update(dt)
    controls?.update()
    if (renderer && scene && camera) {
      renderer.render(scene, camera)
    }
  }
  tick()

  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      if (!renderer || !camera || !hostRef.value) return
      const w = Math.max(hostRef.value.clientWidth, 1)
      const h = Math.max(hostRef.value.clientHeight, 1)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    })
    resizeObserver.observe(host)
  }
  return true
}

let activeAbort: AbortController | null = null

async function loadModel() {
  const gen = ++loadGen
  activeAbort?.abort()
  error.value = ''
  statsText.value = ''
  unsupportedFormat.value = !INTERACTIVE_EXTS.has(ext.value)
  loading.value = false
  clearCurrentModel()
  if (unsupportedFormat.value) return

  const controller = new AbortController()
  activeAbort = controller
  loading.value = true
  try {
    await nextTick()
    if (gen !== loadGen) return
    if (!ensureRenderer()) {
      error.value = '当前环境不支持 WebGL 渲染，无法交互预览 3D 模型。'
      return
    }
    let loadedRoot: THREE.Object3D | null = null
    let animations: THREE.AnimationClip[] = []

    if (ext.value === '.glb' || ext.value === '.gltf') {
      const loader = configureModelLoader(new GLTFLoader(), props.item.path, props.mediaFileUrl)
      const gltf = await loader.loadAsync(props.source)
      loadedRoot = gltf.scene
      animations = gltf.animations ?? []
    } else if (ext.value === '.obj') {
      loadedRoot = await new OBJLoader().loadAsync(props.source)
      loadedRoot.traverse((child) => {
        if (child instanceof THREE.Mesh && !child.material) {
          child.material = defaultMeshMaterial
        }
      })
    } else if (ext.value === '.stl') {
      const geo = await new STLLoader().loadAsync(props.source)
      geo.computeVertexNormals()
      loadedRoot = new THREE.Mesh(geo, defaultMeshMaterial)
    } else if (ext.value === '.ply') {
      const geo = await new PLYLoader().loadAsync(props.source)
      const hasColors = Boolean(geo.getAttribute('color'))
      if (geo.getIndex() && geo.getIndex()!.count > 0) {
        geo.computeVertexNormals()
        loadedRoot = new THREE.Mesh(
          geo,
          new THREE.MeshStandardMaterial({
            color: hasColors ? 0xffffff : 0xd4d4d8,
            vertexColors: hasColors,
            roughness: 0.5,
            metalness: 0.1
          })
        )
      } else {
        loadedRoot = new THREE.Points(
          geo,
          new THREE.PointsMaterial({
            size: 0.03,
            vertexColors: hasColors,
            color: hasColors ? 0xffffff : 0xd4d4d8
          })
        )
      }
    } else if (ext.value === '.fbx') {
      const loader = configureModelLoader(new FBXLoader(), props.item.path, props.mediaFileUrl)
      loadedRoot = await loader.loadAsync(props.source)
    } else if (ext.value === '.splat') {
      loadedRoot = await loadSplatPoints(props.source, controller.signal)
    }

    if (gen !== loadGen || controller.signal.aborted) {
      if (loadedRoot) disposeObject3D(loadedRoot)
      return
    }
    if (!loadedRoot || !scene) return

    currentRoot = loadedRoot
    scene.add(loadedRoot)
    frameModel(loadedRoot)
    applyRenderMode()
    statsText.value = computeStats(loadedRoot)

    if (animations.length) {
      mixer = new THREE.AnimationMixer(loadedRoot)
      mixer.clipAction(animations[0]).play()
    }

    // Auto-capture a centered studio thumbnail only when no cached cover exists on disk yet,
    // preserving any manually saved cover across restarts.
    if (!props.hasCachedCover) {
      let alreadyHasCover = false
      if (props.thumbnailUrl && typeof fetch === 'function') {
        try {
          const headRes = await fetch(props.thumbnailUrl, {
            method: 'HEAD',
            signal: controller.signal
          })
          alreadyHasCover = headRes.ok && headRes.status !== 204
        } catch {
          alreadyHasCover = false
        }
      }
      if (!alreadyHasCover && gen === loadGen && !controller.signal.aborted) {
        requestAnimationFrame(() => {
          if (gen === loadGen) captureSnapshot(false)
        })
      }
    }
  } catch (reason) {
    if (gen === loadGen && !controller.signal.aborted) {
      error.value = reason instanceof Error ? reason.message : String(reason)
    }
  } finally {
    if (gen === loadGen) loading.value = false
  }
}

watch(renderMode, applyRenderMode)
watch(lightPreset, applyLighting)
watch(showGrid, (val) => {
  if (gridHelper) gridHelper.visible = val
})
watch(autoRotate, (val) => {
  if (controls) controls.autoRotate = val
})
watch(
  () => props.source,
  () => {
    renderMode.value = 'material'
    void loadModel()
  }
)

onMounted(() => {
  void loadModel()
})

onBeforeUnmount(() => {
  loadGen++
  activeAbort?.abort()
  cancelAnimationFrame(rafId)
  resizeObserver?.disconnect()
  clearCurrentModel()
  normalMaterial.dispose()
  defaultMeshMaterial.dispose()
  controls?.dispose()
  renderer?.dispose()
  renderer = null
  scene = null
  camera = null
  controls = null
})
</script>

<template>
  <div class="flex h-full min-h-0 min-w-0 flex-col gap-2">
    <div
      class="flex min-h-8 shrink-0 flex-wrap items-center gap-1.5"
      role="group"
      aria-label="3D 预览工具"
    >
      <template v-if="!unsupportedFormat">
        <SegmentedControl
          v-model="renderMode"
          :options="renderModes"
          label="渲染模式"
          variant="inline"
          size="xs"
        />
        <SegmentedControl
          v-model="lightPreset"
          :options="lightPresets"
          label="光照预设"
          variant="inline"
          size="xs"
        />
        <button
          type="button"
          class="kano-btn kano-btn-ghost kano-btn-xs kano-icon-button"
          :class="showGrid ? 'bg-bg-selected text-text-base' : ''"
          :aria-pressed="showGrid"
          aria-label="切换地面网格"
          title="切换地面网格"
          @click="showGrid = !showGrid"
        >
          <span class="i-lucide-grid-3x3 size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="kano-btn kano-btn-ghost kano-btn-xs kano-icon-button"
          :class="autoRotate ? 'bg-bg-selected text-text-base' : ''"
          :aria-pressed="autoRotate"
          aria-label="切换自动旋转"
          title="切换自动旋转"
          @click="autoRotate = !autoRotate"
        >
          <span class="i-lucide-rotate-3d size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="kano-btn kano-btn-ghost kano-btn-xs kano-icon-button"
          aria-label="重置视角"
          title="重置视角"
          @click="resetCamera"
        >
          <span class="i-lucide-focus size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="kano-btn kano-btn-ghost kano-btn-xs"
          :disabled="loading || !!error"
          title="使用当前角度更新资产卡片封面"
          @click="captureSnapshot(true)"
        >
          <span class="i-lucide-image-plus size-3.5" aria-hidden="true" />
          <span>设为封面</span>
        </button>
        <button
          type="button"
          class="kano-btn kano-btn-ghost kano-btn-xs"
          :disabled="loading || !!error || capturing"
          title="复制当前 3D 渲染截图到剪贴板"
          @click="copyViewportScreenshot"
        >
          <span class="i-lucide-camera size-3.5" aria-hidden="true" />
          <span>截图</span>
        </button>
      </template>

      <span
        class="ml-auto flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs tabular-nums text-text-secondary"
      >
        <span v-if="distinctFormatLabel">{{ distinctFormatLabel }}</span>
        <span v-if="statsText">{{ statsText }}</span>
        <span>{{ formatFileSize(item.size) }}</span>
        <KanoBadge v-if="sourceLabel" :label="sourceLabel" size="xs" />
        <slot name="toolbar" />
      </span>
    </div>

    <div
      class="relative min-h-0 flex-1 overflow-hidden rounded-lg border border-border-light"
      :class="unsupportedFormat ? 'bg-surface-subtle' : 'bg-[#1c1c20]'"
    >
      <div
        v-show="!unsupportedFormat"
        ref="hostRef"
        class="size-full cursor-grab active:cursor-grabbing"
        :title="item.name + '（左键旋转 · 滚轮缩放 · 右键平移）'"
        :aria-label="item.name + ' 3D 交互画布'"
      />

      <div
        v-if="unsupportedFormat"
        class="flex size-full flex-col items-center justify-center gap-2.5 p-6 text-center text-text-secondary"
      >
        <span class="i-lucide-box size-8 text-text-muted" aria-hidden="true" />
        <p class="text-sm text-text-base">暂不支持预览 {{ formatBadge }} 格式</p>
      </div>

      <div
        v-if="loading"
        role="status"
        class="pointer-events-none absolute inset-0 grid place-items-center bg-black/35 text-xs text-white"
      >
        正在加载 3D 模型…
      </div>

      <PreviewStageNav
        :has-previous="hasPrevious"
        :has-next="hasNext"
        :busy="busy"
        @move="emit('move', $event)"
      />
      <p
        v-if="error"
        role="alert"
        class="absolute inset-x-3 bottom-3 break-words rounded-md bg-surface-overlay/95 px-3 py-1.5 text-center text-xs text-danger shadow-sm"
      >
        3D 模型加载失败：{{ error }}
      </p>
    </div>
  </div>
</template>
