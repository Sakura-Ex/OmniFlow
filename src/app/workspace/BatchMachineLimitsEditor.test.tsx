import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import type { EditorDraft } from '@/common/components/EditorDraftContext'
import { captureDocumentSnapshot, restoreSnapshot } from '@/features/canvas/hooks/useUndoRedo'
import { createHistory } from '@/common/utils/history'
import { BatchMachineLimitsEditor } from './BatchMachineLimitsEditor'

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
vi.mock('@/features/recipe/recipe.store', async original => {
  const module = await original<typeof import('@/features/recipe/recipe.store')>()
  return {
    ...module,
    useRecipeStore: Object.assign(
      (select: (state: ReturnType<typeof module.useRecipeStore.getState>) => unknown) =>
        select(module.useRecipeStore.getState()),
      module.useRecipeStore,
    ),
  }
})

/** Visible values and events used by the existing form contract. */
type ControlProps = {
  children?: ReactNode
  /**
   * Expose the change handler on the test control.
   * @param value - Value passed by the owner under test.
   */
  onChange?: (value: unknown) => void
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
/** Flatten handler-bearing elements without executing child components.
 * @param node - Batch editor tree.
 * @returns Rendered controls.
 */
function elements(node: ReactNode): ReactElement<ControlProps>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<ControlProps>(node)) return []
  return [node, ...elements(node.props.children)]
}
const initial = { canvas: useCanvasStore.getState(), recipes: useRecipeStore.getState() }
let identity: unknown,
  history: ReturnType<typeof createHistory<ReturnType<typeof captureDocumentSnapshot>>>
const selection = JSON.stringify([['a', 'b', 's'], ['edge']])
/**
 * Read the mocked document identity.
 * @returns Identity token used by the editor fixture.
 */
const getDocumentIdentity = () => identity
/**
 * Render the machine limits editor with the test hook state.
 * @returns Rendered machine limit editor tree.
 */
const render = () => {
  hooks.cursor = 0
  return elements(BatchMachineLimitsEditor({ selection, getDocumentIdentity }))
}
/**
 * Set the batch machine upper-limit mode.
 * @param value - Value chosen for this test case.
 * @returns {void}
 */
const mode = (value: string) =>
  fixtureValue(
    render().find(control => control.props['aria-label'] === 'batchMachine.upper')?.props.onChange,
  )(value)
/**
 * Set the draft machine limit quantity.
 * @param value - Value chosen for this test case.
 * @returns {void}
 */
const amount = (value: string) =>
  fixtureValue(
    render().find(control => control.props['aria-label'] === 'batchMachine.amount')?.props.onChange,
  )({
    target: { value },
  })
/**
 * Submit the machine limits editor form.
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
 * Find the batch machine limits Apply button.
 * @returns Apply button in the rendered editor tree, when present.
 */
const applyButton = () =>
  fixtureValue(
    render().find(
      control =>
        control.type === 'button' && startsWithText(control.props.children, 'batchMachine.apply'),
    ),
  )
beforeEach(() => {
  hooks.slots = []
  hooks.cursor = 0
  hooks.draft = null
  identity = {}
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
  const canvas = useCanvasStore.getState()
  for (const id of ['a', 'b'])
    canvas.addRecipeNode(
      id,
      {
        recipe_type_id: 'custom_generic',
        recipe_type_parameters: {},
        recipe_id: id,
        machine_name: `Machine ${id}`,
        system: 'custom',
        mode: 'auto',
        duration_seconds: 1,
        inputs: [],
        outputs: [],
        metadata: {},
      },
      { id, type: 'recipeNode', selected: true, position: { x: 0, y: 0 }, data: {} },
    )
  canvas.addNode({
    id: 's',
    type: 'sourceNode',
    selected: true,
    position: { x: 0, y: 0 },
    data: { ports: [] },
  })
  canvas.setEdges([{ id: 'edge', source: 'a', target: 'b', selected: true }])
  canvas.setNetworkConfiguration({
    version: 1,
    ports: {},
    machines: { a: { installed: 4, operatingUpper: 2 }, b: { installed: null, operatingUpper: 2 } },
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
})

it('shows applicable names, skipped scope and current value without creating an initial draft', () => {
  const controls = render(),
    all = JSON.stringify(
      controls.map(control => control.props.children).filter(value => typeof value === 'string'),
    )
  expect(all).toContain('Machine a')
  expect(all).toContain('Machine b')
  expect(all).toContain('batchMachine.skippedNodes')
  expect(all).toContain('batchMachine.skippedEdges')
  expect(
    fixtureValue(controls.find(control => control.props['aria-label'] === 'batchMachine.amount'))
      .props.value,
  ).toBe('2')
  expect(hooks.draft?.dirty).toBe(false)
  expect(applyButton().props.disabled).toBe(true)
})

it('does not apply on field change; applies explicitly once and follows undo without stale success text', () => {
  amount('3')
  render()
  expect(hooks.draft?.dirty).toBe(true)
  expect(
    fixtureValue(useCanvasStore.getState().networkConfiguration.machines.a).operatingUpper,
  ).toBe(2)
  apply()
  render()
  expect(hooks.commit).toHaveBeenCalledOnce()
  expect(hooks.draft?.dirty).toBe(false)
  expect(render().some(control => control.props.role === 'status')).toBe(true)
  history.undo()
  expect(
    fixtureValue(render().find(control => control.props['aria-label'] === 'batchMachine.amount'))
      .props.value,
  ).toBe('2')
  expect(render().some(control => control.props.role === 'status')).toBe(false)
})

it('preserves dirty input on external policy or same-content document changes until explicit reload', () => {
  amount('4')
  render()
  const canvas = useCanvasStore.getState()
  canvas.setNetworkConfiguration({
    ...canvas.networkConfiguration,
    machines: { ...canvas.networkConfiguration.machines, a: { installed: 4, operatingUpper: 5 } },
  })
  expect(
    fixtureValue(render().find(control => control.props['aria-label'] === 'batchMachine.amount'))
      .props.value,
  ).toBe('4')
  expect(
    render().some(
      control => control.props.role === 'alert' && control.props.children === 'workspace.conflict',
    ),
  ).toBe(true)
  expect(applyButton().props.disabled).toBe(true)
  identity = {}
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

it('requires an explicit choice for mixed values and supports zero, unlimited and invalid input', () => {
  const canvas = useCanvasStore.getState()
  canvas.setNetworkConfiguration({
    ...canvas.networkConfiguration,
    machines: {
      ...canvas.networkConfiguration.machines,
      b: { installed: null, operatingUpper: 1 },
    },
  })
  expect(
    fixtureValue(render().find(control => control.props['aria-label'] === 'batchMachine.upper'))
      .props.value,
  ).toBe('')
  expect(applyButton().props.disabled).toBe(true)
  mode('limited')
  amount('-1')
  render()
  expect(fixtureValue(hooks.draft ?? undefined).save()).toBe(false)
  expect(hooks.commit).not.toHaveBeenCalled()
  amount('0')
  apply()
  expect(
    fixtureValue(useCanvasStore.getState().networkConfiguration.machines.b).operatingUpper,
  ).toBe(0)
  mode('unlimited')
  apply()
  expect(
    fixtureValue(useCanvasStore.getState().networkConfiguration.machines.a).operatingUpper,
  ).toBeNull()
})

it('retains the edited amount and clears success after a failed transaction', () => {
  const before = useCanvasStore.getState().networkConfiguration
  hooks.commit = vi.fn((action: () => void) =>
    history.commit(() => {
      action()
      throw new Error('transaction failed')
    }),
  )
  amount('3')
  render()
  expect(fixtureValue(hooks.draft ?? undefined).save()).toBe(false)
  const controls = render()
  expect(useCanvasStore.getState().networkConfiguration).toEqual(before)
  expect(
    fixtureValue(controls.find(control => control.props['aria-label'] === 'batchMachine.amount'))
      .props.value,
  ).toBe('3')
  expect(hooks.draft?.dirty).toBe(true)
  expect(controls.some(control => control.props.role === 'alert')).toBe(true)
  expect(controls.some(control => control.props.role === 'status')).toBe(false)
  expect(history.canUndo()).toBe(false)
})
