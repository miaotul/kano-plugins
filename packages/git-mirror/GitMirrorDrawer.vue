<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import {
  Button,
  CopyButton,
  Disclosure,
  FilterChip,
  InfoTooltip,
  InputText,
  InspectorDrawer,
  KanoBadge,
  SearchInput,
  SettingsSection,
  ToggleSwitch
} from '@syncshio/kano-plugin-sdk/host'
import {
  OFFICIAL_MIRROR_CATEGORY_LABELS,
  OFFICIAL_REPO_MIRRORS,
  type OfficialMirrorCategory
} from './catalog'
import { isPrefixRuleSource, resolveGitUrlWithConfig, resolveRawUrlWithConfig } from './resolver'
import type { GitMirrorController, MirrorProbeState } from './state'

const props = defineProps<{
  controller: GitMirrorController
}>()

const {
  visible,
  enabled,
  useOfficialCatalog,
  fallbackToOrigin,
  githubMirrorPrefix,
  rawMirrorPrefix,
  disabledOfficialIds,
  customRules,
  config
} = props.controller

const officialCollapsed = ref(true)
const officialQuery = ref('')
const officialCategory = ref<'all' | OfficialMirrorCategory>('all')
const expandedOfficialIds = reactive<Record<string, boolean>>({})
const expandedCustomIds = reactive<Record<string, boolean>>({})

const githubPrefixDraft = ref(githubMirrorPrefix.value)
const rawPrefixDraft = ref(rawMirrorPrefix.value)
const savingPrefixes = ref(false)
const prefixSaved = ref(false)
const prefixError = ref('')

watch(githubMirrorPrefix, (val) => {
  githubPrefixDraft.value = val
})
watch(rawMirrorPrefix, (val) => {
  rawPrefixDraft.value = val
})
watch([githubPrefixDraft, rawPrefixDraft], () => {
  prefixError.value = ''
  prefixSaved.value = false
})
watch(visible, (open) => {
  if (!open) {
    prefixError.value = ''
    prefixSaved.value = false
  }
})

const prefixesDirty = computed(
  () =>
    githubPrefixDraft.value.trim() !== githubMirrorPrefix.value.trim() ||
    rawPrefixDraft.value.trim() !== rawMirrorPrefix.value.trim()
)

async function handleSavePrefixes() {
  savingPrefixes.value = true
  prefixSaved.value = false
  prefixError.value = ''
  try {
    const error = await props.controller.savePrefixes(githubPrefixDraft.value, rawPrefixDraft.value)
    if (error) {
      prefixError.value = error
      return
    }
    prefixSaved.value = true
  } catch (error) {
    props.controller.api.ui.toast.exception('保存失败', error, '无法保存加速前缀')
  } finally {
    savingPrefixes.value = false
  }
}

function discardPrefixDraft() {
  githubPrefixDraft.value = githubMirrorPrefix.value
  rawPrefixDraft.value = rawMirrorPrefix.value
  prefixSaved.value = false
  prefixError.value = ''
}

const newRuleLabel = ref('')
const newRuleSource = ref('')
const newRuleMirror = ref('')
const newRuleError = ref('')
const addingRule = ref(false)
const showAddForm = ref(false)

async function handleAddRule() {
  newRuleError.value = ''
  addingRule.value = true
  try {
    const error = await props.controller.addCustomRule({
      label: newRuleLabel.value,
      source: newRuleSource.value,
      mirror: newRuleMirror.value
    })
    if (error) {
      newRuleError.value = error
      return
    }
    newRuleLabel.value = ''
    newRuleSource.value = ''
    newRuleMirror.value = ''
    showAddForm.value = false
  } catch (error) {
    newRuleError.value = error instanceof Error ? error.message : String(error)
  } finally {
    addingRule.value = false
  }
}

function isOfficialEnabled(id: string): boolean {
  return !disabledOfficialIds.value.includes(id)
}

const enabledOfficialCount = computed(
  () => OFFICIAL_REPO_MIRRORS.filter((entry) => isOfficialEnabled(entry.id)).length
)

const hasMultipleOfficialProviders = computed(
  () => new Set(OFFICIAL_REPO_MIRRORS.map((entry) => entry.provider)).size > 1
)

const officialCategoryOptions = computed(() => {
  const counts: Record<OfficialMirrorCategory, number> = {
    comfyui: 0,
    'sd-webui': 0,
    shared: 0
  }
  for (const entry of OFFICIAL_REPO_MIRRORS) {
    counts[entry.category] += 1
  }
  return [
    { value: 'all' as const, label: '全部', count: OFFICIAL_REPO_MIRRORS.length },
    ...(['comfyui', 'sd-webui', 'shared'] as const)
      .filter((key) => counts[key] > 0)
      .map((key) => ({
        value: key,
        label: OFFICIAL_MIRROR_CATEGORY_LABELS[key],
        count: counts[key]
      }))
  ]
})

const filteredOfficialMirrors = computed(() => {
  const keyword = officialQuery.value.trim().toLowerCase()
  return OFFICIAL_REPO_MIRRORS.filter((entry) => {
    if (officialCategory.value !== 'all' && entry.category !== officialCategory.value) {
      return false
    }
    if (!keyword) return true
    const haystack = [
      entry.name,
      entry.label,
      entry.source,
      ...(entry.sourceAliases ?? []),
      entry.mirror,
      entry.provider
    ]
      .join(' ')
      .toLowerCase()
    return haystack.includes(keyword)
  })
})

function resetOfficialFilters() {
  officialQuery.value = ''
  officialCategory.value = 'all'
}

function toggleOfficialDetail(id: string) {
  expandedOfficialIds[id] = !expandedOfficialIds[id]
}

function toggleCustomDetail(id: string) {
  expandedCustomIds[id] = !expandedCustomIds[id]
}

function formatCompactRepoRef(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim())
    const path = parsed.pathname.replace(/^\/+/, '').replace(/\.git$/i, '')
    if (parsed.hostname.toLowerCase() === 'github.com' && path) {
      return path
    }
    if (parsed.hostname.toLowerCase() === 'jihulab.com' && path) {
      return path
    }
    return path ? `${parsed.host}/${path}` : parsed.host
  } catch {
    return rawUrl.trim()
  }
}

const probeStates = reactive<Record<string, MirrorProbeState>>({})

async function handleProbe(key: string, url: string, kind: 'repo' | 'prefix' = 'repo') {
  probeStates[key] = { testing: true }
  probeStates[key] = await props.controller.probeMirror(url, kind)
}

const previewInput = ref('https://github.com/AUTOMATIC1111/stable-diffusion-webui.git')
const previewResult = computed(() => {
  const input = previewInput.value.trim()
  if (!input) return null
  if (/raw\.githubusercontent\.com/i.test(input)) {
    return resolveRawUrlWithConfig(input, config.value)
  }
  return resolveGitUrlWithConfig(input, config.value, OFFICIAL_REPO_MIRRORS)
})
</script>

<template>
  <InspectorDrawer
    v-model:visible="visible"
    modal
    title="Git 镜像加速"
    width-class="!w-[min(36rem,calc(100vw-2rem))]"
  >
    <div class="space-y-6">
      <div class="kano-settings-group">
        <div class="kano-settings-row flex items-center justify-between gap-4">
          <div class="flex min-w-0 items-center gap-1">
            <label for="git-mirror-enabled" class="kano-field-label">启用 Git 传输层镜像</label>
            <InfoTooltip
              label="传输层镜像说明"
              text="类似 git url.<mirror>.insteadOf：克隆、拉取与更新时经由镜像传输，本地仓库 origin 仍保持原始上游地址，不影响整合包校验、扩展市场识别与随时切换。"
              description-id="git-mirror-enabled-hint"
            />
          </div>
          <ToggleSwitch
            :model-value="enabled"
            input-id="git-mirror-enabled"
            :pt="{ input: { 'aria-describedby': 'git-mirror-enabled-hint' } }"
            class="shrink-0"
            @update:model-value="controller.setEnabled(!!$event)"
          />
        </div>
        <div class="kano-settings-row flex items-center justify-between gap-4">
          <div class="flex min-w-0 items-center gap-1">
            <label for="git-mirror-fallback" class="kano-field-label">
              镜像失败或同步滞后时回退上游
            </label>
            <InfoTooltip
              label="自动回退说明"
              text="镜像不可达，或配方固定检出的标签/提交尚未同步到镜像时，自动回退到原始仓库补拉。"
              description-id="git-mirror-fallback-hint"
            />
          </div>
          <ToggleSwitch
            :model-value="fallbackToOrigin"
            input-id="git-mirror-fallback"
            :pt="{ input: { 'aria-describedby': 'git-mirror-fallback-hint' } }"
            :disabled="!enabled"
            class="shrink-0"
            @update:model-value="controller.setFallbackToOrigin(!!$event)"
          />
        </div>
      </div>

      <SettingsSection
        title="官方同步镜像"
        :collapsible="true"
        :collapsed="officialCollapsed"
        :count="OFFICIAL_REPO_MIRRORS.length"
        help="内置由极狐 GitLab 同步维护的 ComfyUI、SD WebUI 及常用依赖镜像，展开后可按分类筛选、单独启停或测试连通性。"
        @toggle="officialCollapsed = !officialCollapsed"
      >
        <template #actions>
          <div class="flex items-center gap-2.5">
            <span
              v-if="useOfficialCatalog && enabledOfficialCount < OFFICIAL_REPO_MIRRORS.length"
              class="text-xs tabular-nums text-text-description"
            >
              已启用 {{ enabledOfficialCount }}/{{ OFFICIAL_REPO_MIRRORS.length }}
            </span>
            <ToggleSwitch
              :model-value="useOfficialCatalog"
              aria-label="启用官方同步镜像目录"
              :disabled="!enabled"
              @update:model-value="controller.setUseOfficialCatalog(!!$event)"
            />
          </div>
        </template>
        <div class="kano-settings-group" :class="{ 'opacity-60': !enabled || !useOfficialCatalog }">
          <div class="kano-settings-row space-y-2.5">
            <SearchInput
              v-model="officialQuery"
              size="xs"
              width="w-full"
              placeholder="搜索仓库名称或地址…"
              aria-label="搜索官方同步镜像"
            />
            <div class="flex flex-wrap items-center gap-1.5">
              <FilterChip
                v-for="cat in officialCategoryOptions"
                :key="cat.value"
                size="xs"
                :label="cat.label"
                :count="cat.count"
                :active="officialCategory === cat.value"
                @click="officialCategory = cat.value"
              />
            </div>
          </div>

          <div
            v-if="!filteredOfficialMirrors.length"
            class="kano-settings-row flex items-center justify-between gap-3"
          >
            <p class="kano-field-hint">没有匹配的官方镜像</p>
            <Button
              label="清空筛选"
              size="small"
              severity="secondary"
              @click="resetOfficialFilters"
            />
          </div>

          <div v-else class="max-h-72 overflow-y-auto divide-y divide-border-light">
            <div
              v-for="entry in filteredOfficialMirrors"
              :key="entry.id"
              class="px-3.5 py-2.5 transition-colors"
              :class="{ 'opacity-60': !isOfficialEnabled(entry.id) }"
            >
              <div class="flex items-center gap-2">
                <Button
                  type="button"
                  text
                  size="small"
                  severity="secondary"
                  class="!size-6 !min-h-0 shrink-0 !p-0"
                  :icon="
                    expandedOfficialIds[entry.id]
                      ? 'i-lucide-chevron-down'
                      : 'i-lucide-chevron-right'
                  "
                  :aria-expanded="Boolean(expandedOfficialIds[entry.id])"
                  :aria-label="`${expandedOfficialIds[entry.id] ? '收起' : '展开'} ${entry.name} 地址详情`"
                  @click="toggleOfficialDetail(entry.id)"
                />
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-2">
                    <span class="truncate text-sm font-medium text-text-base">{{
                      entry.name
                    }}</span>
                    <KanoBadge
                      v-if="hasMultipleOfficialProviders"
                      :label="entry.provider"
                      size="xs"
                    />
                    <span
                      v-if="
                        probeStates[entry.id] &&
                        !probeStates[entry.id].testing &&
                        probeStates[entry.id].ok
                      "
                      class="shrink-0 text-xs tabular-nums text-success"
                      role="status"
                    >
                      {{ probeStates[entry.id].latencyMs }} ms
                    </span>
                  </div>
                  <p
                    class="truncate font-mono text-xs text-text-secondary"
                    :title="`${entry.source} → ${entry.mirror}`"
                  >
                    {{ formatCompactRepoRef(entry.source) }} →
                    {{ formatCompactRepoRef(entry.mirror) }}
                  </p>
                </div>
                <div class="flex shrink-0 items-center gap-1.5">
                  <Button
                    label="测试"
                    text
                    size="small"
                    severity="secondary"
                    :loading="probeStates[entry.id]?.testing"
                    @click="handleProbe(entry.id, entry.mirror)"
                  />
                  <ToggleSwitch
                    :model-value="isOfficialEnabled(entry.id)"
                    :aria-label="`启用 ${entry.name}`"
                    :disabled="!enabled || !useOfficialCatalog"
                    @update:model-value="controller.toggleOfficialMirror(entry.id, !!$event)"
                  />
                </div>
              </div>

              <p
                v-if="
                  probeStates[entry.id] &&
                  !probeStates[entry.id].testing &&
                  !probeStates[entry.id].ok
                "
                class="mt-1.5 pl-8 text-xs text-danger"
                role="status"
              >
                连通失败：{{ probeStates[entry.id].error }}
              </p>

              <div
                v-if="expandedOfficialIds[entry.id]"
                class="mt-2 ml-8 rounded-lg bg-surface-subtle/75 px-3 py-2 text-xs"
              >
                <dl class="space-y-1.5">
                  <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0 flex-1">
                      <dt class="text-text-muted">上游</dt>
                      <dd class="break-all font-mono text-text-secondary">{{ entry.source }}</dd>
                    </div>
                    <CopyButton :text="entry.source" :label="`复制 ${entry.name} 上游地址`" />
                  </div>
                  <div v-if="entry.sourceAliases?.length" class="min-w-0">
                    <dt class="text-text-muted">兼容别名</dt>
                    <dd
                      v-for="alias in entry.sourceAliases"
                      :key="alias"
                      class="break-all font-mono text-text-secondary"
                    >
                      {{ alias }}
                    </dd>
                  </div>
                  <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0 flex-1">
                      <dt class="text-text-muted">镜像（{{ entry.provider }}）</dt>
                      <dd class="break-all font-mono text-text-base">{{ entry.mirror }}</dd>
                    </div>
                    <CopyButton :text="entry.mirror" :label="`复制 ${entry.name} 镜像地址`" />
                  </div>
                </dl>
              </div>
            </div>
          </div>
        </div>
      </SettingsSection>

      <SettingsSection
        title="自定义镜像规则"
        :count="customRules.length || undefined"
        help="支持单仓库精确映射（如 https://github.com/owner/repo）或以 / 结尾的组织与域名前缀映射（insteadOf）。优先级高于官方目录。"
      >
        <template #actions>
          <Button
            :label="showAddForm ? '收起' : '添加规则'"
            size="small"
            severity="secondary"
            @click="showAddForm = !showAddForm"
          />
        </template>
        <div class="kano-settings-group">
          <div v-if="showAddForm" class="kano-settings-row space-y-3">
            <div class="space-y-1.5">
              <label for="git-mirror-rule-source" class="kano-field-label block">
                源仓库或前缀地址
              </label>
              <InputText
                id="git-mirror-rule-source"
                v-model="newRuleSource"
                class="w-full font-mono"
                placeholder="https://github.com/owner/repo 或 https://github.com/myorg/"
                :disabled="addingRule"
              />
            </div>
            <div class="space-y-1.5">
              <label for="git-mirror-rule-mirror" class="kano-field-label block">镜像地址</label>
              <InputText
                id="git-mirror-rule-mirror"
                v-model="newRuleMirror"
                class="w-full font-mono"
                placeholder="https://jihulab.com/org/repo.git 或 https://git.internal/myorg/"
                :disabled="addingRule"
              />
            </div>
            <div class="space-y-1.5">
              <label for="git-mirror-rule-label" class="kano-field-label block">名称（可选）</label>
              <InputText
                id="git-mirror-rule-label"
                v-model="newRuleLabel"
                class="w-full"
                placeholder="例如：内网 GitLab 同步源"
                :disabled="addingRule"
              />
            </div>
            <p v-if="newRuleError" class="text-xs text-danger" role="alert">{{ newRuleError }}</p>
            <div class="flex justify-end gap-2">
              <Button
                label="取消"
                severity="secondary"
                size="small"
                :disabled="addingRule"
                @click="
                  () => {
                    showAddForm = false
                    newRuleError = ''
                  }
                "
              />
              <Button label="添加" size="small" :loading="addingRule" @click="handleAddRule" />
            </div>
          </div>

          <div v-if="!customRules.length && !showAddForm" class="kano-settings-row">
            <p class="kano-field-hint">尚未添加自定义规则</p>
          </div>

          <div
            v-if="customRules.length"
            class="max-h-64 overflow-y-auto divide-y divide-border-light"
          >
            <div
              v-for="rule in customRules"
              :key="rule.id"
              class="px-3.5 py-2.5 transition-colors"
              :class="{ 'opacity-60': !enabled || !rule.enabled }"
            >
              <div class="flex items-center gap-2">
                <Button
                  type="button"
                  text
                  size="small"
                  severity="secondary"
                  class="!size-6 !min-h-0 shrink-0 !p-0"
                  :icon="
                    expandedCustomIds[rule.id] ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'
                  "
                  :aria-expanded="Boolean(expandedCustomIds[rule.id])"
                  :aria-label="`${expandedCustomIds[rule.id] ? '收起' : '展开'} ${rule.label || rule.source} 地址详情`"
                  @click="toggleCustomDetail(rule.id)"
                />
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-2">
                    <span class="truncate text-sm font-medium text-text-base">
                      {{
                        rule.label || (isPrefixRuleSource(rule.source) ? '前缀映射' : '仓库映射')
                      }}
                    </span>
                    <KanoBadge v-if="isPrefixRuleSource(rule.source)" label="前缀" size="xs" />
                    <span
                      v-if="
                        probeStates[rule.id] &&
                        !probeStates[rule.id].testing &&
                        probeStates[rule.id].ok
                      "
                      class="shrink-0 text-xs tabular-nums text-success"
                      role="status"
                    >
                      {{ probeStates[rule.id].latencyMs }} ms
                    </span>
                  </div>
                  <p
                    class="truncate font-mono text-xs text-text-secondary"
                    :title="`${rule.source} → ${rule.mirror}`"
                  >
                    {{ formatCompactRepoRef(rule.source) }} →
                    {{ formatCompactRepoRef(rule.mirror) }}
                  </p>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <Button
                    label="测试"
                    text
                    size="small"
                    severity="secondary"
                    :loading="probeStates[rule.id]?.testing"
                    @click="
                      handleProbe(
                        rule.id,
                        rule.mirror,
                        isPrefixRuleSource(rule.source) ? 'prefix' : 'repo'
                      )
                    "
                  />
                  <ToggleSwitch
                    :model-value="rule.enabled"
                    :aria-label="`启用规则 ${rule.label || rule.source}`"
                    :disabled="!enabled"
                    @update:model-value="controller.toggleCustomRule(rule.id, !!$event)"
                  />
                  <Button
                    icon="i-lucide-trash-2"
                    text
                    size="small"
                    severity="danger"
                    :aria-label="`删除规则 ${rule.label || rule.source}`"
                    @click="controller.removeCustomRule(rule.id)"
                  />
                </div>
              </div>

              <p
                v-if="
                  probeStates[rule.id] && !probeStates[rule.id].testing && !probeStates[rule.id].ok
                "
                class="mt-1.5 pl-8 text-xs text-danger"
                role="status"
              >
                连通失败：{{ probeStates[rule.id].error }}
              </p>

              <div
                v-if="expandedCustomIds[rule.id]"
                class="mt-2 ml-8 rounded-lg bg-surface-subtle/75 px-3 py-2 text-xs"
              >
                <dl class="space-y-1.5">
                  <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0 flex-1">
                      <dt class="text-text-muted">上游</dt>
                      <dd class="break-all font-mono text-text-secondary">{{ rule.source }}</dd>
                    </div>
                    <CopyButton :text="rule.source" label="复制源地址" />
                  </div>
                  <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0 flex-1">
                      <dt class="text-text-muted">镜像</dt>
                      <dd class="break-all font-mono text-text-base">{{ rule.mirror }}</dd>
                    </div>
                    <CopyButton :text="rule.mirror" label="复制镜像地址" />
                  </div>
                </dl>
              </div>
            </div>
          </div>
        </div>
      </SettingsSection>

      <SettingsSection
        title="通用 GitHub 加速"
        help="用于兜底未收录在精确镜像表里的 GitHub 仓库与自定义节点。"
      >
        <div class="kano-settings-group">
          <div class="kano-settings-row space-y-2">
            <div class="flex items-center gap-1">
              <label for="git-mirror-gh-prefix" class="kano-field-label">
                GitHub 仓库加速前缀
              </label>
              <InfoTooltip
                label="GitHub 加速前缀格式"
                text="支持反代前缀（如 https://ghfast.top）或镜像域名（如 https://kkgithub.com）；留空则未命中精确规则时直连 GitHub。"
                description-id="git-mirror-gh-prefix-hint"
              />
            </div>
            <InputText
              id="git-mirror-gh-prefix"
              v-model="githubPrefixDraft"
              class="w-full font-mono"
              placeholder="https://ghfast.top"
              aria-describedby="git-mirror-gh-prefix-hint"
              :disabled="!enabled || savingPrefixes"
            />
          </div>
          <div class="kano-settings-row space-y-2">
            <div class="flex items-center gap-1">
              <label for="git-mirror-raw-prefix" class="kano-field-label">
                Raw 文件加速前缀（可选）
              </label>
              <InfoTooltip
                label="Raw 文件加速说明"
                text="加速 ComfyUI Manager 节点列表等 raw.githubusercontent.com 请求；留空时自动复用反代型 GitHub 加速前缀。"
                description-id="git-mirror-raw-prefix-hint"
              />
            </div>
            <InputText
              id="git-mirror-raw-prefix"
              v-model="rawPrefixDraft"
              class="w-full font-mono"
              placeholder="留空则复用 GitHub 反代前缀"
              aria-describedby="git-mirror-raw-prefix-hint"
              :disabled="!enabled || savingPrefixes"
            />
          </div>
          <div class="kano-settings-row flex flex-wrap items-center gap-3">
            <span v-if="prefixError" class="text-xs text-danger" role="alert">
              {{ prefixError }}
            </span>
            <span v-else-if="prefixesDirty" class="text-xs text-warning" role="status">
              有未保存的更改
            </span>
            <span v-else-if="prefixSaved" class="text-xs text-success" role="status">已保存</span>
            <div class="ml-auto flex items-center gap-2">
              <Button
                v-if="prefixesDirty"
                label="放弃"
                size="small"
                severity="secondary"
                :disabled="savingPrefixes"
                @click="discardPrefixDraft"
              />
              <Button
                label="保存前缀"
                size="small"
                :loading="savingPrefixes"
                :disabled="!prefixesDirty || savingPrefixes"
                @click="handleSavePrefixes"
              />
            </div>
          </div>
        </div>
      </SettingsSection>

      <Disclosure title="测试规则匹配">
        <div class="space-y-3">
          <div class="space-y-1.5">
            <label for="git-mirror-preview-url" class="kano-field-label block">输入仓库地址</label>
            <InputText
              id="git-mirror-preview-url"
              v-model="previewInput"
              class="w-full font-mono"
              placeholder="https://github.com/AUTOMATIC1111/stable-diffusion-webui.git"
            />
          </div>
          <div class="rounded-lg bg-surface-subtle p-3 text-xs">
            <template v-if="previewResult">
              <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5">
                <dt class="text-text-muted">命中规则</dt>
                <dd class="font-medium text-text-base">{{ previewResult.label || '已匹配' }}</dd>
                <dt class="text-text-muted">传输地址</dt>
                <dd class="break-all font-mono text-text-base">{{ previewResult.mirrorUrl }}</dd>
                <dt class="text-text-muted">保留 origin</dt>
                <dd class="break-all font-mono text-text-secondary">
                  {{ previewResult.canonicalUrl }}
                </dd>
              </dl>
            </template>
            <p v-else class="text-text-secondary">未命中镜像规则，将直连原地址。</p>
          </div>
        </div>
      </Disclosure>
    </div>
  </InspectorDrawer>
</template>
