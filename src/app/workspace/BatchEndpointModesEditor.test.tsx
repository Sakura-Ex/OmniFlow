import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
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
/**
 * Detect functional state updates in the render stub.
 * @param value - Value chosen for this test case.
 * @returns Whether the supplied value is a function.
 */
const isUpdater = (value: unknown): value is (...args: unknown[]) => unknown =>
  typeof value === 'function'
vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  /**
   * Model React state in the controlled hook fixture.
   * @param initial - Initial value or factory for mocked state.
   * @returns Current state and a setter for the fixture.
   */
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
  /**
   * Evaluate the memo factory during the fixture render.
   * @param calculate - Memoized value factory supplied by the component.
   * @returns Computed fixture value.
   */
  useMemo: (calculate: () => unknown) => calculate(),
}))
vi.mock('@/common/components/DocumentEditContext', () => ({
  /**
   * Expose the test document commit binding.
   * @returns Commit callback installed by the test.
   */
  useDocumentEdit: () => hooks.commit,
}))
vi.mock('@/common/components/EditorDraftContext', () => ({
  /**
   * Capture the editor draft registered by the rendered fixture.
   * @param draft - Draft controls registered by the editor.
   */
  useEditorDraft: (draft: EditorDraft) => {
    hooks.draft = draft
  },
}))
vi.mock('@/common/i18n', () => ({
  /**
   * Supply a deterministic translator for the rendered fixture.
   * @returns Translation fixture with a stable translation function.
   */
  useTranslation: () => ({
    /**
     * Expose translation keys and fixture substitutions for assertions.
     * @param key - Translation key used by the component.
     * @param values - Translation substitutions supplied by the component.
     * @returns Deterministic text derived from the translation key.
     */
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
  /**
   * Expose the change handler on the test control.
   * @param value - Value passed by the owner under test.
   */
  onChange?: (value: string) => void
  /**
   * Expose the submit handler on the test form.
   * @param event - Synthetic event used by the fixture.
   * @param event.preventDefault - Synthetic cancellation callback.
   */
  onSubmit?: (event: {
    /** Expose cancellation on the synthetic event fixture. */
    preventDefault: () => void
  }) => void
  /** Expose the click handler on the test control. */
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
/**
 * Read the mocked document identity.
 * @returns Identity token used by the editor fixture.
 */
const getDocumentIdentity = () => identity
/**
 * Render the endpoint mode editor with the test hook state.
 * @returns Rendered endpoint editor tree.
 */
const render = () => {
  hooks.cursor = 0
  return elements(BatchEndpointModesEditor({ selection, getDocumentIdentity }))
}
/**
 * Choose a mode in the batch endpoint control.
 * @param value - Value chosen for this test case.
 * @returns {void}
 */
const mode = (value: string) =>
  fixtureValue(
    render().find(control => control.props['aria-label'] === 'batchEndpoint.mode')?.props.onChange,
  )(value)
/**
 * Submit the endpoint mode editor form.
 * @returns {void}
 */
const apply = () =>
  fixtureValue(render().find(control => control.type === 'form')?.props.onSubmit)({
    preventDefault: vi.fn(),
  })
/**
 * Check whether this node or any child starts with the specified text.
 * @param node - Current test render node.
 * @param prefix - Text prefix for fixture matching or label generation.
 * @returns Whether the rendered node contains text starting with the prefix.
 */
const startsWithText = (node: ReactNode, prefix: string): boolean =>
  typeof node === 'string'
    ? node.startsWith(prefix)
    : Array.isArray(node)
      ? node.some((child: ReactNode) => startsWithText(child, prefix))
      : false
/**
 * Find the batch endpoint Apply button.
 * @returns Apply button in the rendered editor tree, when present.
 */
const applyButton = () =>
  fixtureValue(
    render().find(
      control =>
        control.type === 'button' && startsWithText(control.props.children, 'batchEndpoint.apply'),
    ),
  )
/**
 * Read the active boundary for the fixture node's port.
 * @param id - Identifier to resolve in the test fixture.
 * @returns Boundary for the fixture node's port.
 */
const boundary = (id: string) =>
  fixtureValue(useCanvasStore.getState().networkConfiguration.ports[portKey(id, 'p')]).boundary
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
    /**
     * Capture document inputs from the test store.
     * @returns Snapshot for later restoration.
     */
    capture: () => captureDocumentSnapshot(useCanvasStore.getState()),
    /**
     * Restore the captured test state.
     * @param snapshot - Fixture state to load or restore.
     */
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
  fixtureValue(configuration.ports[portKey('a', 'p')]).boundary = {
    kind: 'delivery',
    mode: 'at_least',
    amount: 4,
    capacity: 50,
  }
  canvas.setNetworkConfiguration(configuration)
  mode('spill')
  expect(
    fixtureValue(render().find(control => control.props['aria-label'] === 'batchEndpoint.mode'))
      .props.value,
  ).toBe('spill')
  expect(applyButton().props.disabled).toBe(true)
  expect(fixtureValue(hooks.draft ?? undefined).save()).toBe(false)
  expect(hooks.commit).not.toHaveBeenCalled()
  fixtureValue(
    render().find(
      control => control.type === 'button' && control.props.children === 'workspace.reload',
    )?.props.onClick,
  )()
  expect(render().some(control => control.props.role === 'alert')).toBe(false)
  expect(hooks.draft?.dirty).toBe(false)
})

it('rejects a replaced document or changed actual selection and retains the mode', () => {
  mode('spill')
  identity = {}
  render()
  expect(fixtureValue(hooks.draft ?? undefined).save()).toBe(false)
  expect(hooks.commit).not.toHaveBeenCalled()
  fixtureValue(
    render().find(
      control => control.type === 'button' && control.props.children === 'workspace.reload',
    )?.props.onClick,
  )()
  mode('exact')
  useCanvasStore
    .getState()
    .setNodes(useCanvasStore.getState().nodes.map(node => ({ ...node, selected: node.id === 'a' })))
  render()
  expect(fixtureValue(hooks.draft ?? undefined).save()).toBe(false)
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
  fixtureValue(configuration.ports[portKey('a', 'p')]).boundary = {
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
