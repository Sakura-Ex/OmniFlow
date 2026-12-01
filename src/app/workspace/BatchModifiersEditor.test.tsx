import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import type { EditorDraft } from '@/common/components/EditorDraftContext'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { createHistory } from '@/common/utils/history'
import { captureDocumentSnapshot, restoreSnapshot } from '@/features/canvas/hooks/useUndoRedo'
import { ModifierCardShell } from '@/features/recipe/components/ModifierCardShell'
import { BatchModifiersEditor } from './BatchModifiersEditor'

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

/** Public component controls inspected without replacing their domain operations. */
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
/** Flatten the editor tree while retaining nested component props.
 * @param node - Rendered element tree.
 * @returns All public controls.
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
const selection = JSON.stringify([['a', 'b', 'generic', 'source'], []])
/**
 * Render the modifier editor with the test hook state.
 * @returns Rendered modifier editor tree.
 */
const render = () => {
  hooks.cursor = 0
  return elements(
    BatchModifiersEditor({
      selection,
      /**
       * Expose the current mocked document identity.
       * @returns Current identity token.
       */
      getDocumentIdentity: () => identity,
    }),
  )
}
/**
 * Select a modifier type in the editor.
 * @param value - Value chosen for this test case.
 * @returns {void}
 */
const choose = (value: string) =>
  fixtureValue(
    render().find(control => control.props['aria-label'] === 'batchModifier.modifier')?.props
      .onChange,
  )(value)
/**
 * Read the modifier card in the test render tree.
 * @returns Modifier card element in the rendered tree.
 */
const card = () =>
  render().find(control => control.type === ModifierCardShell) as unknown as ReactElement<
    Parameters<typeof ModifierCardShell>[0]
  >
/**
 * Submit the modifier editor form.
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
 * Find the specified button in the modifier editor tree.
 * @returns Matching editor button, when present.
 */
const button = () =>
  fixtureValue(
    render().find(
      control =>
        control.type === 'button' && startsWithText(control.props.children, 'batchModifier.apply'),
    ),
  )
beforeEach(() => {
  hooks.slots = []
  hooks.cursor = 0
  hooks.draft = null
  identity = {}
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
  useCanvasStore.getState().setNodes(
    ['a', 'b', 'generic', 'source'].map(id => {
      const view = { id, selected: true, position: { x: 0, y: 0 } }
      if (id === 'source') return { ...view, type: 'sourceNode', data: { label: id, ports: [] } }
      return { ...view, type: 'recipeNode', data: { label: id } }
    }),
  )
  for (const id of ['a', 'b', 'generic'])
    useRecipeStore.getState().setRecipe(id, {
      recipe_type_id: id === 'generic' ? 'custom_generic' : 'gt_electric',
      recipe_type_parameters: {},
      recipe_id: id,
      machine_name: id,
      system: 'custom',
      mode: 'auto',
      duration_seconds: 2,
      inputs: [],
      outputs: [
        {
          portId: 'shared',
          category: 'item',
          id: 'shared',
          amount: 1,
          probability: id === 'a' ? 1 : 0.2,
        },
        { portId: id, category: 'item', id, amount: 1, probability: 0.3 },
      ],
      metadata: {},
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
      restoreSnapshot(snapshot)
      useCanvasStore.getState().setNodes(snapshot.nodes)
      useCanvasStore.getState().setEdges(snapshot.edges)
    },
  })
  hooks.commit = vi.fn(history.commit)
})
afterEach(() => {
  vi.restoreAllMocks()
  useCanvasStore.setState(initial.canvas, true)
  useRecipeStore.setState(initial.recipes, true)
  useSettingsStore.setState(initial.settings, true)
  useGlobalResourceTable.setState(initial.registry, true)
})

it('shows the shared custom card with the deduplicated union of applicable probability outputs', () => {
  render()
  expect(hooks.draft?.dirty).toBe(false)
  choose('gt_probability_output')
  const body = card().props
  expect(body.modifier.id).toBe('gt_probability_output')
  expect(body.recipeOutputs?.map(port => port.id).sort()).toEqual(['a', 'b', 'shared'])
  expect(body.recipeOutputs?.find(port => port.id === 'shared')?.probability).toBe(0.2)
  expect(hooks.draft?.dirty).toBe(true)
  const text = JSON.stringify(render().flatMap(control => control.props.children))
  expect(text).toContain('batchModifier.skip.incompatible')
  expect(text).toContain('batchModifier.skip.notRecipe')
  expect(hooks.commit).not.toHaveBeenCalled()
  body.onChange('boost:item:shared', 0.1)
  expect(card().props.state['boost:item:shared']).toBe(0.1)
})

it('uses common parameters and explicit insertion position in one undoable apply', () => {
  choose('time_multiplier')
  card().props.onChange('multiplier', 2)
  fixtureValue(
    render().find(control => control.props['aria-label'] === 'batchModifier.position')?.props
      .onChange,
  )('start')
  apply()
  render()
  expect(hooks.commit).toHaveBeenCalledOnce()
  for (const id of ['a', 'b', 'generic'])
    expect(fixtureValue(useRecipeStore.getState().recipes[id]).active_modifiers?.[0]).toMatchObject(
      {
        definition_id: 'time_multiplier',
        uiState: { multiplier: 2 },
      },
    )
  expect(hooks.draft?.dirty).toBe(false)
  expect(render().some(control => control.props.role === 'status')).toBe(true)
  history.undo()
  expect(
    fixtureValue(useRecipeStore.getState().recipes.a).active_modifiers?.some(
      modifier => modifier.definition_id === 'time_multiplier',
    ),
  ).toBe(false)
  expect(render().some(control => control.props.role === 'status')).toBe(false)
})

it('offers all outputs explicitly and deduplicates shared resource choices across applicable recipes', () => {
  choose('chance_output')
  const body = card().props,
    options = fixtureValue(
      body.modifier.ui_schema.find(control => control.key === 'targetResourceId')?.options,
    )
  expect(body.state.targetResourceId).toBe('')
  expect(options).toContain('')
  expect(options.filter(value => value === 'shared')).toHaveLength(1)
  expect(options).toEqual(expect.arrayContaining(['a', 'b', 'generic']))
  body.onChange('targetResourceId', 'b')
  expect(card().props.state.targetResourceId).toBe('b')
})

it('preserves invalid parameter text and the last scope without mutating any recipe', () => {
  choose('time_multiplier')
  card().props.onChange('multiplier', -1)
  expect(card().props.state.multiplier).toBe(-1)
  expect(button().props.disabled).toBe(true)
  expect(hooks.draft?.dirty).toBe(true)
  expect(render().some(control => control.props.role === 'alert')).toBe(true)
  apply()
  expect(hooks.commit).not.toHaveBeenCalled()
})

it('keeps a dirty stale draft frozen until reload, including parameter changes', () => {
  choose('time_multiplier')
  useRecipeStore.getState().updateRecipe('a', { duration_seconds: 4, base_duration_seconds: 4 })
  card().props.onChange('multiplier', 3)
  expect(card().props.state.multiplier).toBe(3)
  expect(button().props.disabled).toBe(true)
  expect(fixtureValue(hooks.draft ?? undefined).save()).toBe(false)
  expect(hooks.commit).not.toHaveBeenCalled()
  fixtureValue(
    render().find(
      control => control.type === 'button' && control.props.children === 'workspace.reload',
    )?.props.onClick,
  )()
  choose('time_multiplier')
  apply()
  expect(hooks.commit).toHaveBeenCalledOnce()
})

it('follows authoritative changes after a zero-target choice and then captures a fresh draft', () => {
  for (const id of ['a', 'b', 'generic'])
    useRecipeStore.getState().updateRecipe(id, {
      active_modifiers: [
        { instance_id: 'existing', definition_id: 'time_multiplier', uiState: { multiplier: 1 } },
      ],
    })
  choose('time_multiplier')
  render()
  expect(hooks.draft?.dirty).toBe(false)
  useRecipeStore.getState().updateRecipe('a', { active_modifiers: [] })
  render()
  expect(hooks.draft?.dirty).toBe(false)
  choose('time_multiplier')
  expect(button().props.disabled).toBe(false)
  apply()
  expect(hooks.commit).toHaveBeenCalledOnce()
})

it('rejects document and actual selection changes without discarding the proposed parameters', () => {
  choose('time_multiplier')
  identity = {}
  render()
  expect(fixtureValue(hooks.draft ?? undefined).save()).toBe(false)
  expect(card().props.state.multiplier).toBe(1)
  fixtureValue(
    render().find(
      control => control.type === 'button' && control.props.children === 'workspace.reload',
    )?.props.onClick,
  )()
  choose('time_multiplier')
  useCanvasStore
    .getState()
    .setNodes(useCanvasStore.getState().nodes.map(node => ({ ...node, selected: node.id === 'a' })))
  render()
  expect(fixtureValue(hooks.draft ?? undefined).save()).toBe(false)
  expect(hooks.commit).not.toHaveBeenCalled()
})
