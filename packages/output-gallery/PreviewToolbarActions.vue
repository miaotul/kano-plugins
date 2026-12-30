<script setup lang="ts">
import { computed } from 'vue'
import { ActionMenu, type HostMenuItem } from '@syncshio/kano-plugin-sdk/host'
import FavoriteStarIcon from './FavoriteStarIcon.vue'

const props = defineProps<{
  useRpc: boolean
  favorite: boolean
  hasFilmstrip: boolean
  showFilmstrip: boolean
  showInspector: boolean
}>()

const emit = defineEmits<{
  toggleFavorite: []
  toggleFilmstrip: []
  toggleInspector: []
}>()

const viewMenuItems = computed<HostMenuItem[]>(() => {
  const items: HostMenuItem[] = [
    {
      id: 'toggle-inspector',
      label: props.showInspector ? '隐藏信息栏' : '显示信息栏',
      icon: 'i-lucide-panel-right',
      checked: props.showInspector,
      shortcut: 'I'
    }
  ]
  if (props.hasFilmstrip) {
    items.push({
      id: 'toggle-filmstrip',
      label: props.showFilmstrip ? '隐藏缩略图条' : '显示缩略图条',
      icon: 'i-lucide-gallery-horizontal',
      checked: props.showFilmstrip
    })
  }
  return items
})

function handleViewSelect(item: HostMenuItem) {
  if (item.id === 'toggle-inspector') emit('toggleInspector')
  else if (item.id === 'toggle-filmstrip') emit('toggleFilmstrip')
}
</script>

<template>
  <span class="flex items-center gap-1 pl-1">
    <button
      v-if="useRpc"
      type="button"
      class="kano-gallery-fav-btn kano-btn kano-btn-xs"
      :class="favorite ? 'kano-gallery-fav-btn--active' : 'kano-btn-ghost'"
      :aria-label="favorite ? '取消收藏' : '收藏'"
      :aria-pressed="favorite"
      :title="favorite ? '已收藏（F）' : '收藏（F）'"
      @click="emit('toggleFavorite')"
    >
      <FavoriteStarIcon :filled="favorite" size-class="size-3.5" />
      <span v-if="favorite" class="text-xs">已收藏</span>
    </button>
    <ActionMenu
      :items="viewMenuItems"
      icon="i-lucide-more-horizontal"
      icon-only
      text
      size="xs"
      label="视图选项"
      @select="handleViewSelect"
    />
  </span>
</template>

<style>
.kano-gallery-fav-btn {
  gap: 0.25rem;
}
.kano-gallery-fav-btn--active {
  background-color: rgb(245 158 11 / 16%);
  border: 1px solid rgb(245 158 11 / 38%);
  color: #d97706;
}
.dark .kano-gallery-fav-btn--active {
  background-color: rgb(251 191 36 / 16%);
  border-color: rgb(251 191 36 / 38%);
  color: #fbbf24;
}
</style>
