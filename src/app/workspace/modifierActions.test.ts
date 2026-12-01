import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { createHistory } from '@/common/utils/history'
import type { RecipeNodeData } from '@/common/types/recipe'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { captureDocumentSnapshot, restoreSnapshot } from '@/features/canvas/hooks/useUndoRedo'
import * as batch from '@/features/modifier/batchModifierAddition'
import { commitModifierAddition, readModifierAdditionInput } from './modifierActions'

const initial = {
  canvas: useCanvasStore.getState(),
  recipes: useRecipeStore.getState(),
  settings: useSettingsStore.getState(),
  registry: useGlobalResourceTable.getState(),
}
/**
 * Capture the current document for modifier history.
 * @returns Current document snapshot.
 */
const capture = () => captureDocumentSnapshot(useCanvasStore.getState())
/**
 * Restore the document contents and republish the captured canvas nodes.
 * @param snapshot - Captured document to apply.
 */
const restore = (snapshot: ReturnType<typeof capture>) => {
  restoreSnapshot(snapshot)
  useCanvasStore.getState().setNodes(snapshot.nodes)
  useCanvasStore.getState().setEdges(snapshot.edges)
}
/**
 * Build a minimal custom recipe with the requested identifier.
 * @param id - Identifier to resolve in the test fixture.
 * @returns Minimal recipe fixture with the supplied identifier.
 */
const recipe = (id: string): RecipeNodeData => ({
  recipe_type_id: 'custom_generic',
  recipe_type_parameters: {},
  recipe_id: id,
  machine_name: id,
  system: 'custom',
  mode: 'auto',
  duration_seconds: 2,
  inputs: [],
  outputs: [{ portId: 'out', category: 'item', id: 'ore', amount: 1, routing_mode: 'wired' }],
  metadata: {},
})
const action: batch.ModifierAdditionAction = {
  modifierId: 'time_multiplier',
  state: { multiplier: 2 },
  position: 'end',
}
let history: ReturnType<typeof createHistory<ReturnType<typeof capture>>>, identity: unknown
beforeEach(() => {
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
  identity = {}
  useCanvasStore.getState().setNodes(
    ['a', 'b', 'other'].map(id => ({
      id,
      type: 'recipeNode',
      selected: id !== 'other',
      position: { x: 0, y: 0 },
      data: { label: id },
    })),
  )
  for (const id of ['a', 'b', 'other']) useRecipeStore.getState().setRecipe(id, recipe(id))
  history = createHistory({ capture, restore })
})
afterEach(() => {
  vi.restoreAllMocks()
  useCanvasStore.setState(initial.canvas, true)
  useRecipeStore.setState(initial.recipes, true)
  useSettingsStore.setState(initial.settings, true)
  useGlobalResourceTable.setState(initial.registry, true)
})
/**
 * Capture the modifier addition batch for the fixture graph and action.
 * @returns Preview of the batch change against the test graph.
 */
const preview = () => batch.captureModifierAdditionBatch(readModifierAdditionInput(), action)
/**
 * Build modifier edit dependencies with a stable identity and commit spy.
 * @returns Identity, document identity reader, and commit spy.
 */
const context = () => ({
  identity,
  /**
   * Expose the current mocked document identity.
   * @returns Current identity token.
   */
  getDocumentIdentity: () => identity,
  commit: vi.fn(history.commit),
})

it('commits all prepared recipes once, preserves unrelated references and supports undo/redo', () => {
  const before = capture(),
    untouched = useRecipeStore.getState().recipes.other,
    ctx = context()
  expect(commitModifierAddition(preview(), ctx)).toEqual({ ok: true })
  expect(ctx.commit).toHaveBeenCalledOnce()
  expect(useRecipeStore.getState().recipes.other).toBe(untouched)
  expect(fixtureValue(useRecipeStore.getState().recipes.a).active_modifiers?.at(-1)).toMatchObject({
    definition_id: 'time_multiplier',
    uiState: { multiplier: 2 },
  })
  const after = capture()
  history.undo()
  expect(capture()).toEqual(before)
  expect(history.canUndo()).toBe(false)
  history.redo()
  expect(capture()).toEqual(after)
})

it('rejects changed selection, recipe content and document identity before any mutation', () => {
  const reviewed = preview(),
    ctx = context()
  useRecipeStore.getState().updateRecipe('a', { duration_seconds: 3, base_duration_seconds: 3 })
  expect(commitModifierAddition(reviewed, ctx)).toMatchObject({ ok: false, reason: 'stale' })
  const current = preview()
  useCanvasStore
    .getState()
    .setNodes(useCanvasStore.getState().nodes.map(node => ({ ...node, selected: node.id === 'a' })))
  expect(commitModifierAddition(current, ctx)).toMatchObject({ ok: false, reason: 'stale' })
  identity = {}
  expect(commitModifierAddition(current, ctx)).toMatchObject({ ok: false, reason: 'stale' })
  expect(ctx.commit).not.toHaveBeenCalled()
})

it('rolls back earlier recipes and history when a later write fails', () => {
  const before = capture(),
    reviewed = preview(),
    original = useRecipeStore.getState().setRecipe
  /**
   * Inject a write failure on the second machine to exercise rollback.
   * @param id - Recipe node instance ID.
   * @param value - New recipe state for the target node.
   * @returns Stored recipe for successful writes.
   */
  const write = vi.fn((id: string, value: RecipeNodeData) => {
    if (id === 'b') throw new Error('write failed')
    return original(id, value)
  })
  useRecipeStore.setState({ setRecipe: write })
  expect(commitModifierAddition(reviewed, context())).toMatchObject({
    ok: false,
    reason: 'invalid',
    message: 'write failed',
  })
  expect(capture()).toEqual(before)
  expect(history.canUndo()).toBe(false)
  useRecipeStore.setState({ setRecipe: original })
})

it('applies prepared global-routing transitions and restores their wires in the same undo', () => {
  useCanvasStore.getState().setEdges([
    { id: 'wire', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' },
    { id: 'unrelated', source: 'other', sourceHandle: 'out', target: 'missing' },
  ])
  const reviewed = preview(),
    prepared = batch.prepareModifierAdditionBatch(reviewed, readModifierAdditionInput())
  if (!prepared.ok) throw new Error(prepared.message)
  const output = fixtureValue(prepared.recipes.a?.base_outputs?.[0])
  output.routing_mode = 'global'
  vi.spyOn(batch, 'prepareModifierAdditionBatch').mockReturnValueOnce(prepared)
  const before = capture()
  expect(commitModifierAddition(reviewed, context())).toEqual({ ok: true })
  expect(useCanvasStore.getState().edges.map(edge => edge.id)).toEqual(['unrelated'])
  history.undo()
  expect(capture()).toEqual(before)
})
