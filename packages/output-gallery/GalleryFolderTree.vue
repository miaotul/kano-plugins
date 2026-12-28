<script setup lang="ts">
import { KanoIcon } from '@syncshio/kano-plugin-sdk/host'
import type { GalleryRpcFolderSummary } from './gallery-rpc'

export interface SidebarTreeRow extends GalleryRpcFolderSummary {
  depth: number
}

defineProps<{
  rows: readonly SidebarTreeRow[]
  collapsed: ReadonlySet<string>
  isCurrent: (path: string) => boolean
  busy: boolean
  label: string
}>()

const emit = defineEmits<{
  toggle: [relPath: string]
  select: [path: string]
}>()
</script>

<template>
  <ul class="space-y-0.5 pl-2" :aria-label="label">
    <li v-for="folder in rows" :key="folder.path">
      <div
        class="flex items-center gap-0.5"
        :style="{ paddingLeft: `${Math.min(folder.depth, 4) * 12}px` }"
      >
        <button
          v-if="folder.has_children"
          type="button"
          class="kano-icon-button grid size-5 shrink-0 place-items-center rounded text-text-muted hover:text-text-base"
          :aria-label="(collapsed.has(folder.rel_path) ? '展开 ' : '折叠 ') + folder.name"
          @click="emit('toggle', folder.rel_path)"
        >
          <span
            class="i-lucide-chevron-right size-3.5 transition-transform"
            :class="!collapsed.has(folder.rel_path) && 'rotate-90'"
            aria-hidden="true"
          />
        </button>
        <span v-else class="w-5 shrink-0" aria-hidden="true" />
        <button
          type="button"
          class="kano-nav-item flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs"
          :class="isCurrent(folder.path) ? 'font-medium' : ''"
          :title="folder.path"
          :aria-current="isCurrent(folder.path) ? 'page' : undefined"
          :disabled="busy"
          @click="emit('select', folder.path)"
        >
          <KanoIcon
            name="i-lucide-folder"
            size="xs"
            class="shrink-0"
            :class="isCurrent(folder.path) ? 'text-text-base' : 'text-text-muted'"
          />
          <span class="min-w-0 flex-1 truncate">{{ folder.name }}</span>
          <span
            v-if="folder.recursive_count > 0"
            class="shrink-0 text-[11px] tabular-nums text-text-muted"
          >
            {{ folder.recursive_count }}
          </span>
        </button>
      </div>
    </li>
  </ul>
</template>
