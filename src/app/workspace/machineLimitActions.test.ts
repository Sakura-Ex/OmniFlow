import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { captureMachineLimitBatch } from '@/features/calculation/batchMachineLimits'
import { captureSnapshot, restoreSnapshot } from '@/features/canvas/hooks/useUndoRedo'
import { createHistory } from '@/common/utils/history'
import { commitMachineLimitBatch, readMachineLimitBatchInput } from './machineLimitActions'

const initial = { canvas: useCanvasStore.getState(), recipes: useRecipeStore.getState() }
beforeEach(() => {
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
        machine_name: id,
        system: 'custom',
        mode: 'auto',
        duration_seconds: 1,
        inputs: [],
        outputs: [],
        metadata: {},
      },
      { id, type: 'recipeNode', selected: true, position: { x: 0, y: 0 }, data: {} },
    )
  canvas.setNetworkConfiguration({
    version: 1,
    ports: {},
    machines: {
      a: { installed: 4, existing: 0, operatingUpper: 1 },
      b: { installed: null, operatingUpper: 2 },
    },
  })
})
afterEach(() => {
  useCanvasStore.setState(initial.canvas, true)
  useRecipeStore.setState(initial.recipes, true)
  vi.restoreAllMocks()
})

/** Bind the shared preview to the same history and document-session contract as the mounted editor.
 * @returns A captured batch and application dependencies with real undo/redo.
 */
function setup() {
  let identity = {}
  const history = createHistory({
    capture: () =>
      captureSnapshot(useCanvasStore.getState().nodes, useCanvasStore.getState().edges),
    restore: snapshot => {
      const selected = new Set(
        useCanvasStore
          .getState()
          .nodes.filter(node => node.selected)
          .map(node => node.id),
      )
      restoreSnapshot(snapshot)
      useCanvasStore
        .getState()
        .setNodes(snapshot.nodes.map(node => ({ ...node, selected: selected.has(node.id) })))
      useCanvasStore.getState().setEdges(snapshot.edges)
    },
  })
  const commit = vi.fn(history.commit)
  return {
    preview: captureMachineLimitBatch(readMachineLimitBatchInput()),
    context: { identity, getDocumentIdentity: () => identity, commit },
    history,
    commit,
    switchDocument: () => {
      identity = {}
    },
  }
}

it('applies only operation bounds once and restores all original policies with one undo', () => {
  const state = setup(),
    before = structuredClone(useCanvasStore.getState().networkConfiguration)
  expect(commitMachineLimitBatch(state.preview, 0, state.context).ok).toBe(true)
  expect(state.commit).toHaveBeenCalledOnce()
  expect(useCanvasStore.getState().networkConfiguration.machines).toEqual({
    a: { installed: 4, existing: 0, operatingUpper: 0 },
    b: { installed: null, operatingUpper: 0 },
  })
  state.history.undo()
  expect(useCanvasStore.getState().networkConfiguration).toEqual(before)
  expect(state.history.canUndo()).toBe(false)
  state.history.redo()
  expect(useCanvasStore.getState().networkConfiguration.machines.a.operatingUpper).toBe(0)
})

it.each(['document', 'selection', 'target'] as const)(
  'rejects a stale %s without writes or history',
  change => {
    const state = setup()
    if (change === 'document') state.switchDocument()
    if (change === 'selection')
      useCanvasStore
        .getState()
        .setNodes(
          useCanvasStore.getState().nodes.map(node => ({ ...node, selected: node.id === 'a' })),
        )
    if (change === 'target')
      useCanvasStore.getState().setNetworkConfiguration({
        ...useCanvasStore.getState().networkConfiguration,
        machines: {
          a: { installed: 9, operatingUpper: null },
          b: { installed: null, operatingUpper: null },
        },
      })
    const before = structuredClone(useCanvasStore.getState().networkConfiguration)
    expect(commitMachineLimitBatch(state.preview, 3, state.context)).toMatchObject({
      ok: false,
      reason: 'stale',
    })
    expect(useCanvasStore.getState().networkConfiguration).toEqual(before)
    expect(state.commit).not.toHaveBeenCalled()
    expect(state.history.canUndo()).toBe(false)
  },
)

it('does not add history for unchanged fields and rejects invalid numbers before a transaction', () => {
  const state = setup()
  const first = commitMachineLimitBatch(state.preview, null, state.context)
  if (!first.ok) throw new Error('Initial apply failed')
  state.commit.mockClear()
  expect(commitMachineLimitBatch(first.preview, null, state.context).ok).toBe(true)
  expect(state.commit).not.toHaveBeenCalled()
  for (const value of [-1, Infinity, NaN])
    expect(commitMachineLimitBatch(first.preview, value, state.context)).toMatchObject({
      ok: false,
      reason: 'invalid',
    })
  expect(state.commit).not.toHaveBeenCalled()
})

it('rolls back a failed write and retains the reviewed targets for retry', () => {
  const state = setup(),
    before = structuredClone(useCanvasStore.getState().networkConfiguration)
  vi.spyOn(useCanvasStore.getState(), 'setNetworkConfiguration').mockImplementationOnce(
    configuration => {
      useCanvasStore.setState({ networkConfiguration: configuration })
      throw new Error('Write failed')
    },
  )
  expect(commitMachineLimitBatch(state.preview, 3, state.context)).toMatchObject({
    ok: false,
    reason: 'invalid',
  })
  expect(useCanvasStore.getState().networkConfiguration).toEqual(before)
  expect(state.history.canUndo()).toBe(false)
  expect(commitMachineLimitBatch(state.preview, 3, state.context).ok).toBe(true)
})
