<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import type {
  GalleryOpenTarget,
  GallerySourceProvider,
  PluginApi,
  RegisteredGalleryInstance
} from '@syncshio/kano-plugin-sdk'
import { Button } from '@syncshio/kano-plugin-sdk/host'
import { loadRecentCreations, sameRecentCreations, type RecentCreation } from './recent-creations'
import { assetKindIcon, assetKindLabel, fileExtensionBadge, formatDuration } from './output-gallery'

const props = defineProps<{
  api: PluginApi
  providers: readonly GallerySourceProvider[]
  revision: Ref<number>
  onOpenFile: (target: GalleryOpenTarget) => Promise<void>
}>()

const recentCreations = ref<RecentCreation[]>([])
const failedThumbs = ref(new Set<string>())
const hiding = ref(false)
let recentSeq = 0
let lastRefreshAt = 0

const instances = computed<RegisteredGalleryInstance[]>(() => {
  void props.revision.value
  const list: RegisteredGalleryInstance[] = []
  for (const provider of props.providers) {
    try {
      list.push(...provider.list())
    } catch {
      /* Skip disposed provider cleanly. */
    }
  }
  return list
})

const sourcesSignature = computed(() =>
  instances.value
    .map((inst) =>
      [
        inst.appId,
        inst.appName,
        inst.pluginId,
        inst.source.root || '',
        inst.source.configPath || ''
      ].join(':')
    )
    .sort()
    .join('|')
)

const canHide = computed(() => typeof props.api.settings?.set === 'function')
const canOpenLibrary = computed(() => typeof props.api.ui?.openPage === 'function')

async function refresh() {
  const seq = ++recentSeq
  lastRefreshAt = Date.now()
  await loadRecentCreations({
    api: props.api,
    instances: instances.value,
    limit: 6,
    isStale: () => seq !== recentSeq,
    onUpdate: (items) => {
      if (!sameRecentCreations(recentCreations.value, items)) {
        recentCreations.value = items
        failedThumbs.value = new Set()
      }
    }
  })
}

watch(
  sourcesSignature,
  () => {
    void refresh()
  },
  { immediate: true }
)

function refreshOnReturn() {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  if (Date.now() - lastRefreshAt < 3000) return
  void refresh()
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', refreshOnReturn)
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', refreshOnReturn)
  }
})

onBeforeUnmount(() => {
  recentSeq++
  if (typeof window !== 'undefined') {
    window.removeEventListener('focus', refreshOnReturn)
  }
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', refreshOnReturn)
  }
})

function markThumbFailed(path: string) {
  const next = new Set(failedThumbs.value)
  next.add(path)
  failedThumbs.value = next
}

function openCreation(item: RecentCreation) {
  void props
    .onOpenFile({
      appId: item.appId,
      pluginId: item.pluginId,
      path: item.path,
      rootPath: item.rootPath
    })
    .catch((reason) => {
      props.api.ui?.toast?.exception('无法打开资产库', reason)
    })
}

function openLibrary() {
  void props.api.ui?.openPage?.('library').catch((reason) => {
    props.api.ui?.toast?.exception('无法打开资产库', reason)
  })
}

async function hideSection() {
  if (hiding.value || typeof props.api.settings?.set !== 'function') return
  hiding.value = true
  try {
    await props.api.settings.set('showRecentOnHome', false)
    props.api.ui?.toast?.info('已隐藏主页最近创作', '可在插件中心 → 资产库设置中重新开启', {
      action: {
        label: '撤销',
        onClick: () => props.api.settings.set('showRecentOnHome', true)
      }
    })
  } catch (reason) {
    props.api.ui?.toast?.exception('保存设置失败', reason)
  } finally {
    hiding.value = false
  }
}
</script>

<template>
  <section v-if="recentCreations.length" aria-labelledby="home-recent-creations-title" class="mt-8">
    <div class="mb-3 flex items-center justify-between gap-2">
      <h2 id="home-recent-creations-title" class="kano-page-title">最近创作</h2>
      <div class="flex items-center gap-1">
        <Button
          v-if="canOpenLibrary"
          size="small"
          text
          severity="secondary"
          label="资产库"
          icon="i-lucide-boxes"
          @click="openLibrary"
        />
        <Button
          v-if="canHide"
          size="small"
          text
          severity="secondary"
          icon="i-lucide-eye-off"
          aria-label="在主页隐藏最近创作"
          title="在主页隐藏最近创作（可在资产库插件设置中重新开启）"
          :disabled="hiding"
          @click="hideSection"
        />
      </div>
    </div>
    <div class="grid grid-cols-3 gap-2.5 sm:grid-cols-6">
      <button
        v-for="item in recentCreations"
        :key="item.path"
        type="button"
        class="group relative aspect-square overflow-hidden rounded-xl border border-border-light bg-surface-subtle text-left transition-all hover:border-border-hover"
        :title="`${item.appName} · ${item.name}`"
        @click="openCreation(item)"
      >
        <img
          v-if="item.thumbUrl && !failedThumbs.has(item.path)"
          :src="item.thumbUrl"
          :alt="item.name"
          loading="lazy"
          class="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
          @error="markThumbFailed(item.path)"
        />
        <span
          v-else
          class="flex h-full w-full flex-col items-center justify-center gap-1.5 px-2 text-center text-text-muted"
        >
          <span :class="assetKindIcon(item.kind)" class="size-7" aria-hidden="true" />
          <span class="max-w-full truncate text-[11px] font-medium text-text-secondary">
            {{ fileExtensionBadge(item.name) || assetKindLabel(item.kind) }}
          </span>
        </span>
        <span
          v-if="
            item.kind !== 'image' &&
            (item.durationMs || (item.thumbUrl && !failedThumbs.has(item.path)))
          "
          class="pointer-events-none absolute left-1.5 top-1.5 rounded-md bg-zinc-950/75 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-white"
        >
          {{ item.durationMs ? formatDuration(item.durationMs) : assetKindLabel(item.kind) }}
        </span>
        <span
          class="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/65 to-transparent px-2 pb-1.5 pt-4 text-[11px] text-white opacity-0 transition-opacity group-hover:opacity-100"
        >
          {{ item.appName }}
        </span>
      </button>
    </div>
  </section>
</template>
