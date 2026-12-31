import { h, nextTick, type SetupContext } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanupMountedPluginComponents,
  click,
  createMockPluginApi,
  mount
} from '@syncshio/kano-plugin-sdk/testing'
import { OFFICIAL_REPO_MIRRORS } from './catalog'
import { createGitMirrorController } from './state'
import GitMirrorDrawer from './GitMirrorDrawer.vue'

vi.mock('@syncshio/kano-plugin-sdk/host', async (load) => {
  const actual = await load<typeof import('@syncshio/kano-plugin-sdk/host')>()
  return {
    ...actual,
    InspectorDrawer: {
      props: ['visible', 'title'],
      setup:
        (props: { visible?: boolean; title?: string }, { slots }: SetupContext) =>
        () =>
          props.visible ? h('div', { 'data-drawer': props.title }, slots.default?.()) : null
    },
    SettingsSection: {
      props: ['title', 'collapsible', 'collapsed', 'count', 'help'],
      emits: ['toggle'],
      setup:
        (
          props: {
            title: string
            collapsible?: boolean
            collapsed?: boolean
            count?: number
          },
          { slots, emit }: SetupContext
        ) =>
        () =>
          h('section', { 'data-section': props.title }, [
            props.collapsible
              ? h(
                  'button',
                  {
                    type: 'button',
                    'data-section-toggle': props.title,
                    'aria-expanded': !props.collapsed,
                    onClick: () => emit('toggle')
                  },
                  [props.title, props.count !== undefined ? ` (${props.count})` : '']
                )
              : h('h2', props.title),
            slots.actions?.(),
            !props.collapsed
              ? h('div', { 'data-section-body': props.title }, slots.default?.())
              : null
          ])
    },
    SearchInput: {
      props: ['modelValue', 'placeholder', 'ariaLabel'],
      emits: ['update:modelValue', 'clear'],
      setup:
        (
          props: { modelValue?: string; placeholder?: string; ariaLabel?: string },
          { emit }: SetupContext
        ) =>
        () =>
          h('input', {
            type: 'text',
            value: props.modelValue ?? '',
            placeholder: props.placeholder,
            'aria-label': props.ariaLabel,
            onInput: (value: string | Event) =>
              emit(
                'update:modelValue',
                typeof value === 'string'
                  ? value
                  : ((value.target as HTMLInputElement | null)?.value ?? '')
              )
          })
    },
    FilterChip: {
      props: ['label', 'count', 'active'],
      setup:
        (props: { label: string; count?: number; active?: boolean }, { attrs }: SetupContext) =>
        () =>
          h(
            'button',
            {
              type: 'button',
              'data-filter-chip': props.label,
              'aria-pressed': Boolean(props.active),
              onClick: attrs.onClick
            },
            `${props.label}${props.count !== undefined ? ` ${props.count}` : ''}`
          )
    },
    Button: {
      props: ['label', 'ariaLabel', 'ariaExpanded', 'disabled'],
      setup:
        (
          props: {
            label?: string
            ariaLabel?: string
            ariaExpanded?: boolean
            disabled?: boolean
          },
          { attrs, slots }: SetupContext
        ) =>
        () =>
          h(
            'button',
            {
              type: 'button',
              'aria-label': props.ariaLabel ?? (attrs['aria-label'] as string | undefined),
              'aria-expanded': props.ariaExpanded ?? attrs['aria-expanded'],
              disabled: props.disabled,
              onClick: attrs.onClick
            },
            slots.default?.() ?? props.label ?? ''
          )
    },
    CopyButton: {
      props: ['label', 'text'],
      setup: (props: { label: string; text?: string }) => () =>
        h(
          'button',
          { type: 'button', 'data-copy-text': props.text, 'aria-label': props.label },
          'copy'
        )
    },
    ToggleSwitch: {
      props: ['modelValue', 'ariaLabel', 'disabled'],
      emits: ['update:modelValue'],
      setup:
        (
          props: { modelValue?: boolean; ariaLabel?: string; disabled?: boolean },
          { emit, attrs }: SetupContext
        ) =>
        () =>
          h('input', {
            type: 'checkbox',
            checked: Boolean(props.modelValue),
            disabled: props.disabled,
            'aria-label': props.ariaLabel ?? (attrs['aria-label'] as string | undefined),
            onChange: () => emit('update:modelValue', !props.modelValue)
          })
    },
    Disclosure: {
      props: ['title'],
      setup:
        (props: { title: string }, { slots }: SetupContext) =>
        () =>
          h('div', { 'data-disclosure': props.title }, slots.default?.())
    },
    InfoTooltip: { render: () => h('span') },
    InputText: {
      props: ['modelValue'],
      emits: ['update:modelValue'],
      setup:
        (props: { modelValue?: string }, { emit }: SetupContext) =>
        () =>
          h('input', {
            value: props.modelValue ?? '',
            onInput: (value: string | Event) =>
              emit(
                'update:modelValue',
                typeof value === 'string'
                  ? value
                  : ((value.target as HTMLInputElement | null)?.value ?? '')
              )
          })
    },
    KanoBadge: {
      props: ['label'],
      setup: (props: { label: string }) => () =>
        h('span', { 'data-badge': props.label }, props.label)
    }
  }
})

afterEach(() => {
  cleanupMountedPluginComponents()
})

describe('GitMirrorDrawer compact catalog UX', () => {
  it('collapses official catalog by default and supports category filter, search, reset, and detail expansion', async () => {
    const { api } = createMockPluginApi({
      initialSettings: {
        enabled: true,
        useOfficialCatalog: true,
        fallbackToOrigin: true,
        githubMirrorPrefix: '',
        rawMirrorPrefix: ''
      }
    })
    const controller = createGitMirrorController(api)
    controller.openSettings()

    const root = mount(GitMirrorDrawer, { controller })
    await nextTick()

    const toggleBtn = root.find(
      (node) => node.tag === 'button' && node.props['data-section-toggle'] === '官方同步镜像'
    )
    expect(toggleBtn).toBeDefined()
    expect(toggleBtn?.props['aria-expanded']).toBe(false)
    expect(toggleBtn?.content).toContain(`(${OFFICIAL_REPO_MIRRORS.length})`)
    expect(root.find((node) => node.props['data-section-body'] === '官方同步镜像')).toBeUndefined()

    // Expand official catalog
    await click(toggleBtn!)
    const officialBody = root.find((node) => node.props['data-section-body'] === '官方同步镜像')
    expect(officialBody).toBeDefined()
    expect(officialBody?.content).toContain('Stable Diffusion WebUI')
    expect(officialBody?.content).toContain('ComfyUI')
    // Full URLs stay collapsed until explicitly expanded for a row.
    expect(
      officialBody?.find(
        (node) =>
          node.props['data-copy-text'] === 'https://jihulab.com/hunter0726/stablediffusion.git'
      )
    ).toBeUndefined()

    // Filter by SD WebUI category
    const sdChip = officialBody?.find(
      (node) => node.tag === 'button' && node.props['data-filter-chip'] === 'SD WebUI'
    )
    expect(sdChip).toBeDefined()
    await click(sdChip!)
    expect(officialBody?.content).toContain('Stable Diffusion WebUI')
    expect(officialBody?.content).toContain('k-diffusion')
    expect(officialBody?.content).not.toContain('ComfyUI-Manager')

    // Search by upstream alias and expand detail row to view full URLs & aliases
    const searchInput = officialBody?.find(
      (node) => node.tag === 'input' && node.props['aria-label'] === '搜索官方同步镜像'
    )
    expect(searchInput).toBeDefined()
    ;(searchInput!.props.onInput as (val: string) => void)('Stability-AI')
    await nextTick()
    expect(officialBody?.content).toContain('Stable Diffusion')
    expect(officialBody?.content).not.toContain('k-diffusion')

    const expandDetailBtn = officialBody?.find(
      (node) =>
        node.tag === 'button' &&
        typeof node.props['aria-label'] === 'string' &&
        node.props['aria-label'].includes('展开 Stable Diffusion 地址详情')
    )
    expect(expandDetailBtn).toBeDefined()
    await click(expandDetailBtn!)
    expect(officialBody?.content).toContain('https://github.com/Stability-AI/stablediffusion')
    expect(
      officialBody?.find(
        (node) =>
          node.props['data-copy-text'] === 'https://jihulab.com/hunter0726/stablediffusion.git'
      )
    ).toBeDefined()

    // Non-matching search shows empty row with quick reset button
    ;(searchInput!.props.onInput as (val: string) => void)('no-such-repo-xyz')
    await nextTick()
    expect(officialBody?.content).toContain('没有匹配的官方镜像')
    const resetBtn = officialBody?.find(
      (node) => node.tag === 'button' && node.content.trim() === '清空筛选'
    )
    expect(resetBtn).toBeDefined()
    await click(resetBtn!)
    expect(officialBody?.content).toContain('ComfyUI-Manager')
    expect(officialBody?.content).toContain('Stable Diffusion WebUI')
  })
})
