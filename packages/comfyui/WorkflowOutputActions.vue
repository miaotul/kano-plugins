<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { AppInstance, PluginApi } from '@syncshio/kano-plugin-sdk'
import { Button } from '@syncshio/kano-plugin-sdk/host'
import { getWebViewUrl } from './configuration'
import { setPendingReferenceImage } from './runner-bridge'
import WorkflowPreviewDialog from './WorkflowPreviewDialog.vue'
import type { Workflow } from './workflow'
import { uploadComfyImage } from './workflow-runner'
import { openWorkflowInWebui, workflowDisplayStem } from './workflow-service'

const props = defineProps<{
  app: AppInstance
  api: PluginApi
  workflow: Workflow
  disabled: boolean
  imagePath?: string
  imageName?: string
}>()
const emit = defineEmits<{ active: [active: boolean]; close: [] }>()
const inspecting = ref(false)
const inspectMode = ref<'preview' | 'run'>('preview')
const sendingWebui = ref(false)
const sendingRef = ref(false)
let mounted = true

const liveApp = computed(
  () => props.api.apps?.list?.().find((item) => item.id === props.app.id) ?? props.app
)

watch(
  () => inspecting.value || sendingWebui.value || sendingRef.value,
  (active) => {
    if (mounted) emit('active', active)
  },
  { flush: 'sync' }
)
onBeforeUnmount(() => {
  mounted = false
  emit('active', false)
})

function openWorkflow(mode: 'preview' | 'run') {
  inspectMode.value = mode
  inspecting.value = true
}

function exportWorkflowJson() {
  const stem = workflowDisplayStem(props.workflow.name)
  props.api.ui.downloadTextFile(
    `${stem}.json`,
    JSON.stringify(props.workflow.source, null, 2) + '\n',
    'application/json;charset=utf-8'
  )
  props.api.ui.toast.success('已导出工作流 JSON', `${stem}.json`)
}

async function sendAsReferenceImage() {
  const target = liveApp.value
  if (sendingRef.value || props.disabled || !props.imagePath) return
  const endpoint = (target.webUrl || getWebViewUrl(target.params)).replace(/\/+$/, '')
  if (!endpoint) return
  sendingRef.value = true
  try {
    const mediaUrl = props.api.fs.mediaFileUrl(props.imagePath)
    const response = await fetch(mediaUrl)
    if (!response.ok) throw new Error(`读取图片失败（HTTP ${response.status}）`)
    const blob = await response.blob()
    const file = new File([blob], props.imageName || 'reference.png', {
      type: blob.type || 'image/png'
    })
    const uploadedName = await uploadComfyImage(props.api.http, endpoint, file)
    setPendingReferenceImage(target.id, uploadedName)
    if (!mounted) return
    props.api.ui.toast.success('已设为参考图', `上传至输入目录：${uploadedName}`, {
      action: {
        label: '前往工作流运行器',
        onClick: () => {
          void props.api.apps.openTab(target.id, 'comfyui-workflows')
          emit('close')
        }
      }
    })
  } catch (reason) {
    props.api.ui.toast.exception('发送参考图失败', reason)
  } finally {
    sendingRef.value = false
  }
}

async function sendToWebui() {
  if (sendingWebui.value || props.disabled) return
  const target = liveApp.value
  sendingWebui.value = true
  try {
    await openWorkflowInWebui(props.api, target, props.workflow)
    if (!mounted) return
    props.api.ui.toast.success('已发送工作流到 WebUI', workflowDisplayStem(props.workflow.name))
    emit('close')
  } catch (reason) {
    props.api.ui.toast.exception('发送工作流到 WebUI 失败', reason)
  } finally {
    sendingWebui.value = false
  }
}
</script>
<template>
  <Button
    label="导出 JSON"
    icon="i-lucide-file-code"
    severity="secondary"
    :disabled="disabled || sendingWebui || sendingRef"
    @click="exportWorkflowJson"
  />
  <Button
    label="检查工作流"
    icon="i-lucide-workflow"
    severity="secondary"
    :disabled="disabled || sendingWebui || sendingRef"
    @click="openWorkflow('preview')"
  />
  <Button
    v-if="liveApp.status === 'running' && imagePath"
    label="设为参考图"
    icon="i-lucide-image-plus"
    severity="secondary"
    title="上传到 ComfyUI 输入目录并发送到工作流运行器"
    :loading="sendingRef"
    :disabled="disabled || sendingWebui || sendingRef"
    @click="sendAsReferenceImage"
  />
  <Button
    v-if="liveApp.status === 'running'"
    label="发送到 WebUI"
    icon="i-lucide-send"
    severity="secondary"
    title="直接载入内嵌 ComfyUI 画布（不保存文件到工作流目录）"
    :disabled="disabled || sendingWebui || sendingRef"
    :loading="sendingWebui"
    @click="sendToWebui"
  />
  <Button
    label="用表单重跑此图"
    icon="i-lucide-play"
    title="带入此图完整工作流与参数打开表单运行器"
    :disabled="disabled || sendingWebui || sendingRef"
    @click="openWorkflow('run')"
  />
  <WorkflowPreviewDialog
    v-if="inspecting"
    :api="api"
    :initial-app-id="liveApp.id"
    :fixed-app="liveApp"
    :workflow="workflow"
    :initial-mode="inspectMode"
    @close="inspecting = false"
  />
</template>
