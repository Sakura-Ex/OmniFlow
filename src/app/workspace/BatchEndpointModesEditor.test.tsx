import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import type { EditorDraft } from '@/common/components/EditorDraftContext'
import { captureDocumentSnapshot, restoreSnapshot } from '@/features/canvas/hooks/useUndoRedo'
import { createHistory } from '@/common/utils/history'
import { portKey } from '@/common/utils/portAddress'
import { captureEndpointModeBatch } from '@/features/calculation/batchEndpointModes'
import { commitEndpointModeBatch } from './endpointModeActions'
import { BatchEndpointModesEditor } from './BatchEndpointModesEditor'

const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  draft: null as EditorDraft | null,
  commit: null as ((action: () => void) => void) | null,
}))
const isUpdater = (value: unknown): value is (...args: unknown[]) => unknown =>
  typeof value === 'function'
vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.slots)) hooks.slots[index] = isUpdater(initial) ? initial() : initial
    return [
      hooks.slots[index],
      (value: unknown) => {
        hooks.slots[index] = isUpdater(value) ? value(hooks.slots[index]) : value
      },
    ]
  },
  useMemo: (calculate: () => unknown) => calculate(),
}))
vi.mock('@/common/components/DocumentEditContext', () => ({ useDocumentEdit: () => hooks.commit }))
vi.mock('@/common/components/EditorDraftContext', () => ({
  useEditorDraft: (draft: EditorDraft) => {
    hooks.draft = draft
  },
}))
vi.mock('@/common/i18n', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      key + (values ? JSON.stringify(values) : ''),
  }),
}))
vi.mock('@/features/canvas/canvas.store', async original => {
  const module = await original<typeof import('@/features/canvas/canvas.store')>()
  return {
    ...module,
    useCanvasStore: Object.assign(
      (select: (state: ReturnType<typeof module.useCanvasStore.getState>) => unknown) =>
        select(module.useCanvasStore.getState()),
      module.useCanvasStore,
    ),
  }
})
vi.mock('@/features/settings/settings.store', async original => {
  const module = await original<typeof import('@/features/settings/settings.store')>()
  return {
    ...module,
    useSettingsStore: Object.assign(
      (select: (state: ReturnType<typeof module.useSettingsStore.getState>) => unknown) =>
        select(module.useSettingsStore.getState()),
      module.useSettingsStore,
    ),
  }
})
vi.mock('@/features/resource-registry/registry.store', async original => {
  const module = await original<typeof import('@/features/resource-registry/registry.store')>()
  return {
    ...module,
    useGlobalResourceTable: Object.assign(
      (select: (state: ReturnType<typeof module.useGlobalResourceTable.getState>) => unknown) =>
        select(module.useGlobalResourceTable.getState()),
      module.useGlobalResourceTable,
    ),
  }
})

/** Visible values and handler contracts used to exercise the actual editor workflow. */
type ControlProps = {
  children?: ReactNode
  onChange?: (value: string) => void
  onSubmit?: (event: { preventDefault: () => void }) => void
  onClick?: () => void
  value?: string
  role?: string
  disabled?: boolean
  'aria-label'?: string
}
/** Flatten public controls without executing nested visual components.
 * @param node - Batch editor render tree.
 * @returns Handler-bearing controls.
 */
function elements(node: ReactNode): ReactElement<ControlProps>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<ControlProps>(node)) return []
  return [node, ...elements(node.props.children)]
}
const initial = {
  canvas: useCanvasStore.getState(),
  recipes: useRecipeStore.getState(),
  settings: useSettingsStore.getState(),
  registry: useGlobalResourceTable.getState(),
}
let identity: unknown,
  history: ReturnType<typeof createHistory<ReturnType<typeof captureDocumentSnapshot>>>
const selection = JSON.stringify([['a', 'b', 's', 'r'], ['edge']])
const getDocumentIdentity = () => identity
const render = () => {
  hooks.cursor = 0
  return elements(BatchEndpointModesEditor({ selection, getDocumentIdentity }))
}
const mode = (value: string) =>
  render().find(control => control.props['aria-label'] === 'batchEndpoint.mode')!.props.onChange!(
    value,
  )
const apply = () =>
  render().find(control => control.type === 'form')!.props.onSubmit!({ preventDefault: vi.fn() })
const startsWithText = (node: ReactNode, prefix: string): boolean =>
  typeof node === 'string'
    ? node.startsWith(prefix)
    : Array.isArray(node)
      ? node.some((child: ReactNode) => startsWithText(child, prefix))
      : false
const applyButton = () =>
  render().find(
    control =>
      control.type === 'button' && startsWithText(control.props.children, 'batchEndpoint.apply'),
  )!
const boundary = (id: string) =>
  useCanvasStore.getState().networkConfiguration.ports[portKey(id, 'p')].boundary
beforeEach(() => {
  hooks.slots = []
  hooks.cursor = 0
  hooks.draft = null
  identity = {}
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
  const canvas = useCanvasStore.getState()
  canvas.setNodes(
    ['a', 'b', 's', 'r'].map(id => {
      const view = { id, selected: true, position: { x: 0, y: 0 } }
      if (id === 'r') return { ...view, type: 'recipeNode', data: { label: 'Machine' } }
      const data = {
        ports: [{ category: 'item', id: `resource-${id}`, amount: 1000, portId: 'p' }],
      }
      if (id === 's') return { ...view, type: 'sourceNode', data }
      return { ...view, type: 'targetNode', data }
    }),
  )
  useRecipeStore.getState().setRecipe('r', {
    recipe_type_id: 'custom_generic',
    recipe_type_parameters: {},
    recipe_id: 'r',
    machine_name: 'Machine',
    system: 'custom',
    mode: 'auto',
    duration_seconds: 1,
    inputs: [],
    outputs: [],
    metadata: {},
  })
  canvas.setEdges([{ id: 'edge', source: 's', target: 'a', selected: true }])
  canvas.setNetworkConfiguration({
    version: 1,
    machines: {},
    ports: Object.fromEntries(
      ['a', 'b'].map((id, index) => [
        portKey(id, 'p'),
        {
          scopeId: 'document',
          busId: 'default',
          semantics: { kind: 'flow' },
          boundary: { kind: 'delivery', mode: 'at_least', amount: index ? 7 : 2, capacity: 50 },
        },
      ]),
    ),
  })
  history = createHistory({
    capture: () => captureDocumentSnapshot(useCanvasStore.getState()),
    restore: snapshot => {
      const selectedNodes = new Set(
          useCanvasStore
            .getState()
            .nodes.filter(node => node.selected)
            .map(node => node.id),
        ),
        selectedEdges = new Set(
          useCanvasStore
            .getState()
            .edges.filter(edge => edge.selected)
            .map(edge => edge.id),
        )
      restoreSnapshot(snapshot)
      canvas.setNodes(
        snapshot.nodes.map(node => ({ ...node, selected: selectedNodes.has(node.id) })),
      )
      canvas.setEdges(
        snapshot.edges.map(edge => ({ ...edge, selected: selectedEdges.has(edge.id) })),
      )
    },
  })
  hooks.commit = vi.fn(history.commit)
})
afterEach(() => {
  useCanvasStore.setState(initial.canvas, true)
  useRecipeStore.setState(initial.recipes, true)
  useSettingsStore.setState(initial.settings, true)
  useGlobalResourceTable.setState(initial.registry, true)
})

it('requires an explicit mode and explains eligible and skipped objects before mutation', () => {
  render()
  expect(hooks.draft?.dirty).toBe(false)
  expect(applyButton().props.disabled).toBe(true)
  mode('exact')
  const controls = render(),
    text = JSON.stringify(
      controls
        .flatMap(control => [control.props.children].flat(Infinity))
        .filter(value => typeof value === 'string'),
    )
  expect(hooks.draft?.dirty).toBe(true)
  expect(text).toContain('batchEndpoint.scope')
  expect(text).toContain('batchEndpoint.skip.role')
  expect(text).toContain('batchEndpoint.skip.notEndpoint')
  expect(text).toContain('batchEndpoint.skippedEdges')
  expect(
    controls.filter(control => control.type === 'strong').map(control => control.props.children),
  ).toEqual(['resource-a', 'resource-b', 'resource-s', 'Machine'])
  expect(boundary('a')).toMatchObject({ mode: 'at_least', amount: 2 })
  expect(hooks.commit).not.toHaveBeenCalled()
})

it('applies independently retained quantities in one undoable transaction and invalidates success after undo', () => {
  mode('exact')
  apply()
  render()
  expect(boundary('a')).toMatchObject({ mode: 'exact', amount: 2, capacity: 50 })
  expect(boundary('b')).toMatchObject({ mode: 'exact', amount: 7, capacity: 50 })
  expect(hooks.commit).toHaveBeenCalledOnce()
  expect(hooks.draft?.dirty).toBe(false)
  expect(render().some(control => control.props.role === 'status')).toBe(true)
  history.undo()
  expect(boundary('a')).toMatchObject({ mode: 'at_least', amount: 2 })
  expect(boundary('b')).toMatchObject({ mode: 'at_least', amount: 7 })
  expect(render().some(control => control.props.role === 'status')).toBe(false)
  expect(useCanvasStore.getState().edges).toHaveLength(1)
})

it('keeps a stale draft while changing modes instead of silently rebasing it', () => {
  mode('exact')
  const canvas = useCanvasStore.getState(),
    configuration = structuredClone(canvas.networkConfiguration)
  configuration.ports[portKey('a', 'p')].boundary = {
    kind: 'delivery',
    mode: 'at_least',
    amount: 4,
    capacity: 50,
  }
  canvas.setNetworkConfiguration(configuration)
  mode('spill')
  expect(
    render().find(control => control.props['aria-label'] === 'batchEndpoint.mode')!.props.value,
  ).toBe('spill')
  expect(applyButton().props.disabled).toBe(true)
  expect(hooks.draft!.save()).toBe(false)
  expect(hooks.commit).not.toHaveBeenCalled()
  render().find(
    control => control.type === 'button' && control.props.children === 'workspace.reload',
  )!.props.onClick!()
  expect(render().some(control => control.props.role === 'alert')).toBe(false)
  expect(hooks.draft?.dirty).toBe(false)
})

it('rejects a replaced document or changed actual selection and retains the mode', () => {
  mode('spill')
  identity = {}
  render()
  expect(hooks.draft!.save()).toBe(false)
  expect(hooks.commit).not.toHaveBeenCalled()
  render().find(
    control => control.type === 'button' && control.props.children === 'workspace.reload',
  )!.props.onClick!()
  mode('exact')
  useCanvasStore
    .getState()
    .setNodes(useCanvasStore.getState().nodes.map(node => ({ ...node, selected: node.id === 'a' })))
  render()
  expect(hooks.draft!.save()).toBe(false)
  expect(hooks.commit).not.toHaveBeenCalled()
})

it('does not add history when every eligible boundary already has the selected mode', () => {
  mode('demand')
  render()
  expect(hooks.draft?.dirty).toBe(false)
  expect(applyButton().props.disabled).toBe(true)
  apply()
  expect(hooks.commit).not.toHaveBeenCalled()
  render()
  expect(hooks.draft?.dirty).toBe(false)
})

it('returns the actual configuration after history and registry notifications and preserves unrelated changes', () => {
  const canvas = useCanvasStore.getState(),
    preview = captureEndpointModeBatch(
      {
        nodes: canvas.nodes,
        edges: canvas.edges,
        configuration: canvas.networkConfiguration,
        environment: useSettingsStore.getState().units,
        registry: useGlobalResourceTable.getState(),
      },
      'exact',
    )
  canvas.setNetworkConfiguration({
    ...canvas.networkConfiguration,
    machines: { other: { installed: 9, operatingUpper: 8 } },
  })
  const unsubscribeRegistry = useGlobalResourceTable.subscribe(() => {
    const current = useCanvasStore.getState()
    current.setNetworkConfiguration({
      ...current.networkConfiguration,
      machines: {
        ...current.networkConfiguration.machines,
        notified: { installed: 7, operatingUpper: 6 },
      },
    })
  })
  const unsubscribeHistory = history.subscribe(() => {
    useGlobalResourceTable.setState({ entries: { ...useGlobalResourceTable.getState().entries } })
  })
  try {
    const result = commitEndpointModeBatch(preview, {
      identity,
      getDocumentIdentity,
      commit: history.commit,
    })
    if (!result.ok) throw new Error('Apply failed')
    expect(result.configuration).toBe(useCanvasStore.getState().networkConfiguration)
    expect(result.configuration.machines).toEqual({
      other: { installed: 9, operatingUpper: 8 },
      notified: { installed: 7, operatingUpper: 6 },
    })
    expect(boundary('a')).toMatchObject({ mode: 'exact', amount: 2 })
    const commit = vi.fn()
    const noOp = commitEndpointModeBatch(
      captureEndpointModeBatch(
        {
          nodes: canvas.nodes,
          edges: canvas.edges,
          configuration: result.configuration,
          environment: useSettingsStore.getState().units,
          registry: useGlobalResourceTable.getState(),
        },
        'exact',
      ),
      { identity, getDocumentIdentity, commit },
    )
    expect(noOp).toMatchObject({ ok: true })
    if (!noOp.ok) throw new Error('No-op failed')
    expect(noOp.configuration).toBe(result.configuration)
    expect(commit).not.toHaveBeenCalled()
  } finally {
    unsubscribeHistory()
    unsubscribeRegistry()
  }
})

it('follows authoritative changes after a no-op choice before capturing the next real edit', () => {
  mode('demand')
  render()
  expect(hooks.draft?.dirty).toBe(false)
  const canvas = useCanvasStore.getState(),
    configuration = structuredClone(canvas.networkConfiguration)
  configuration.ports[portKey('a', 'p')].boundary = {
    kind: 'delivery',
    mode: 'at_least',
    amount: 4,
    capacity: 50,
  }
  canvas.setNetworkConfiguration(configuration)
  expect(render().some(control => control.props.role === 'alert')).toBe(false)
  expect(hooks.draft?.dirty).toBe(false)
  mode('exact')
  expect(applyButton().props.disabled).toBe(false)
  apply()
  expect(boundary('a')).toMatchObject({ mode: 'exact', amount: 4 })
  expect(boundary('b')).toMatchObject({ mode: 'exact', amount: 7 })
  expect(hooks.commit).toHaveBeenCalledOnce()
})

it('retains the draft and rolls back the whole configuration after transaction failure', () => {
  const before = structuredClone(useCanvasStore.getState().networkConfiguration)
  hooks.commit = vi.fn((action: () => void) =>
    history.commit(() => {
      action()
      throw new Error('transaction failed')
    }),
  )
  mode('spill')
  apply()
  render()
  expect(useCanvasStore.getState().networkConfiguration).toEqual(before)
  expect(hooks.draft?.dirty).toBe(true)
  expect(render().some(control => control.props.role === 'alert')).toBe(true)
})
