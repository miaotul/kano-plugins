<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button, CopyButton, InputText, KanoBadge } from '@syncshio/kano-plugin-sdk/host'
import { formatFileSize } from '@syncshio/kano-plugin-sdk'
import PreviewStageNav from './PreviewStageNav.vue'
import { fileExtensionBadge, sourceFormatLabel, type OutputFile } from './output-gallery'

const props = defineProps<{
  item: OutputFile
  content: string
  truncated?: boolean
  loading?: boolean
  hasPrevious: boolean
  hasNext: boolean
  busy: boolean
  sourceFormat?: string
}>()

const emit = defineEmits<{ move: [delta: number] }>()

const prettyJson = ref(true)
const findQuery = ref('')

const isJson = computed(() => /\.json$/i.test(props.item.name))
const distinctFormatLabel = computed(() => {
  const fmt = props.item.mediaMeta?.format
  const rawExt = fileExtensionBadge(props.item.name)
  return fmt && fmt.toUpperCase() !== rawExt ? fmt : ''
})
const sourceLabel = computed(() => sourceFormatLabel(props.sourceFormat ?? props.item.sourceFormat))

const displayedText = computed(() => {
  if (!props.content) return ''
  if (isJson.value && prettyJson.value && !props.truncated) {
    try {
      return JSON.stringify(JSON.parse(props.content), null, 2)
    } catch {
      return props.content
    }
  }
  return props.content
})

const lines = computed(() => {
  const all = displayedText.value.split(/\r?\n/)
  const q = findQuery.value.trim().toLowerCase()
  if (!q) return all.map((text, idx) => ({ num: idx + 1, text, match: false }))
  return all
    .map((text, idx) => ({ num: idx + 1, text, match: text.toLowerCase().includes(q) }))
    .filter((row) => row.match)
})
</script>

<template>
  <div class="flex h-full min-h-0 min-w-0 flex-col gap-2">
    <div class="flex min-h-8 shrink-0 flex-wrap items-center gap-2 text-xs text-text-secondary">
      <InputText
        v-model="findQuery"
        size="small"
        class="w-48 max-w-full"
        placeholder="过滤行内容…"
        aria-label="在文本中过滤"
      />
      <Button
        v-if="isJson && !truncated"
        size="small"
        text
        severity="secondary"
        :label="prettyJson ? '原始文本' : '格式化 JSON'"
        @click="prettyJson = !prettyJson"
      />
      <CopyButton v-if="displayedText" label="复制全文" :text="displayedText" />
      <span class="ml-auto flex flex-wrap items-center gap-2 tabular-nums">
        <span v-if="distinctFormatLabel">{{ distinctFormatLabel }}</span>
        <span v-if="item.mediaMeta?.line_count">{{ item.mediaMeta.line_count }} 行</span>
        <span>{{ formatFileSize(item.size) }}</span>
        <KanoBadge v-if="sourceLabel" :label="sourceLabel" size="xs" />
        <slot name="toolbar" />
      </span>
    </div>

    <div
      class="relative min-h-0 flex-1 overflow-hidden rounded-lg border border-border-light bg-surface-subtle"
    >
      <div class="size-full overflow-auto font-mono text-xs">
        <p v-if="loading" role="status" class="p-4 text-text-secondary">正在读取文件内容…</p>
        <div v-else-if="lines.length" class="min-w-full py-2">
          <div
            v-for="row in lines"
            :key="row.num"
            class="flex gap-3 px-3 py-0.5 hover:bg-bg-hover"
            :class="row.match ? 'bg-accent/10' : ''"
          >
            <span class="w-10 shrink-0 select-none text-right tabular-nums text-text-muted">
              {{ row.num }}
            </span>
            <span class="min-w-0 flex-1 whitespace-pre-wrap break-words text-text-base">{{
              row.text
            }}</span>
          </div>
        </div>
        <div v-else class="flex items-center gap-2 p-4 text-text-secondary">
          <span>{{ findQuery.trim() ? '无匹配行' : '空文件' }}</span>
          <Button
            v-if="findQuery.trim()"
            size="small"
            text
            severity="secondary"
            label="清空过滤"
            @click="findQuery = ''"
          />
        </div>
      </div>

      <PreviewStageNav
        :has-previous="hasPrevious"
        :has-next="hasNext"
        :busy="busy"
        @move="emit('move', $event)"
      />
      <p
        v-if="truncated"
        class="pointer-events-none absolute bottom-2 right-3 rounded bg-surface-overlay/90 px-2 py-0.5 text-[11px] text-text-secondary shadow-sm"
      >
        仅显示前 512 KiB
      </p>
    </div>
  </div>
</template>
