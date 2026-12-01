import { fixtureValue } from '../../../fixtures/assertions'
import { endpointNode } from '../../../fixtures/graphNodes'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { captureDocumentSnapshot, restoreSnapshot } from '@/features/canvas/hooks/useUndoRedo'
import { createHistory } from '@/common/utils/history'
import { commitEndpointEditor, commitRecipeEditor, captureNodeEditor } from './editorCommit'
import type { EditorSaveResult } from './editorCommit'
import type { RecipeNodeData } from '@/common/types/recipe'
import { useSettingsStore } from '@/features/settings/settings.store'

/** Assert that a save result failed validation and carries a cause.
 * @param result - Save outcome returned by an editor commit.
 */
function expectInvalidCause(result: EditorSaveResult): void {
  expect(result).toMatchObject({ ok: false, reason: 'invalid' })
  if (result.ok || result.reason !== 'invalid')
    throw new Error('Expected an invalid save result with a cause')
  expect(result.cause).toBeInstanceOf(Error)
}

/** Create a minimal editable machine with stable port identities.
 * @returns A valid recipe fixture.
 */
function recipe(): RecipeNodeData {
  /**
   * Create an endpoint resource with the given port identifier.
   * @param portId - Identifier of the fixture port.
   * @returns Endpoint resource fixture with the supplied identity.
   */
  const port = (portId: string) => ({
    portId,
    category: 'item',
    id: 'resource',
    amount: 1,
    routing_mode: 'wired' as const,
  })
  return {
    recipe_id: 'r',
    machine_name: 'r',
    system: 'vanilla',
    recipe_type_id: 'custom_generic',
    recipe_type_parameters: {},
    duration_seconds: 1,
    inputs: [],
    outputs: [],
    base_inputs: [port('in')],
    base_outputs: [port('out')],
    metadata: {},
  }
}
const edges = [{ id: 'in', source: 'source', sourceHandle: 's', target: 'r', targetHandle: 'in' }]
describe('node editor document transactions', () => {
  let original: ReturnType<typeof captureDocumentSnapshot>
  /**
   * Replace canvas nodes through the test store.
   * @param nodes - Replacement fixture nodes.
   * @returns {void}
   */
  const setNodes = (nodes: Node[]) => useCanvasStore.getState().setNodes(nodes)
  /**
   * Create history backed by the test canvas.
   * @returns History backed by the current canvas state.
   */
  const history = () =>
    createHistory({
      /**
       * Capture document inputs from the test store.
       * @returns Snapshot for later restoration.
       */
      capture: () => captureDocumentSnapshot(useCanvasStore.getState()),
      /**
       * Restore the captured test state.
       * @param snapshot - Fixture state to load or restore.
       */
      restore: (snapshot: ReturnType<typeof captureDocumentSnapshot>) => {
        restoreSnapshot(snapshot)
        useCanvasStore.getState().setNodes(snapshot.nodes)
        useCanvasStore.getState().setEdges(snapshot.edges)
      },
    })
  beforeEach(() => {
    original = captureDocumentSnapshot(useCanvasStore.getState())
    useCanvasStore
      .getState()
      .setNodes([
        { id: 'r', type: 'recipeNode' as const, position: { x: 0, y: 0 }, data: { label: 'r' } },
      ])
    useRecipeStore.getState().setRecipe('r', { ...recipe(), mode: 'auto' as const })
    useCanvasStore.getState().setEdges(edges)
  })
  afterEach(() => {
    restoreSnapshot(original)
    useCanvasStore.getState().setNodes(original.nodes)
    useCanvasStore.getState().setEdges(original.edges)
  })

  it('rejects deleted nodes without recreating recipes or adding history', () => {
    const baseline = captureNodeEditor('r')?.baseline ?? null
    useCanvasStore.getState().setNodes([])
    useRecipeStore.getState().removeRecipe('r')
    const commit = vi.fn()
    expect(commitRecipeEditor('r', recipe(), baseline, commit, setNodes)).toEqual({
      ok: false,
      reason: 'missing',
    })
    expect(commit).not.toHaveBeenCalled()
    expect(useRecipeStore.getState().recipes.r).toBeUndefined()
  })

  it('rejects stale drafts after an inline edit but ignores recomputation and selection', () => {
    const baseline = captureNodeEditor('r')?.baseline ?? null
    useRecipeStore.getState().setRecipe('r', fixtureValue(useRecipeStore.getState().recipes.r))
    useCanvasStore
      .getState()
      .setNodes(
        useCanvasStore
          .getState()
          .nodes.map(node => ({ ...node, selected: true, position: { x: 10, y: 20 } })),
      )
    expect(captureNodeEditor('r')?.baseline ?? null).toBe(baseline)
    useRecipeStore.getState().updateRecipe('r', { machine_name: 'newer edit' })
    const commit = vi.fn()
    expect(commitRecipeEditor('r', recipe(), baseline, commit, setNodes)).toEqual({
      ok: false,
      reason: 'conflict',
    })
    expect(commit).not.toHaveBeenCalled()
    expect(fixtureValue(useRecipeStore.getState().recipes.r).machine_name).toBe('newer edit')
  })

  it('undoes recipe and disconnected wires together', () => {
    const baseline = captureNodeEditor('r')?.baseline ?? null
    const draft = structuredClone(fixtureValue(useRecipeStore.getState().recipes.r))
    fixtureValue(draft.base_inputs?.[0]).routing_mode = 'global'
    draft.machine_name = 'edited'
    const edits = history()
    expect(commitRecipeEditor('r', draft, baseline, edits.commit, setNodes)).toEqual({ ok: true })
    expect(useCanvasStore.getState().edges.some(edge => edge.id === 'in')).toBe(false)
    edits.undo()
    expect(fixtureValue(useRecipeStore.getState().recipes.r).machine_name).toBe('r')
    expect(useCanvasStore.getState().edges.some(edge => edge.id === 'in')).toBe(true)
    expect(edits.canUndo()).toBe(false)
    edits.redo()
    expect(fixtureValue(useRecipeStore.getState().recipes.r).machine_name).toBe('edited')
  })

  it('rolls back recipe and routing writes if a later mutation fails', () => {
    const baseline = captureNodeEditor('r')?.baseline ?? null
    const draft = structuredClone(fixtureValue(useRecipeStore.getState().recipes.r))
    fixtureValue(draft.base_inputs?.[0]).routing_mode = 'global'
    draft.machine_name = 'not committed'
    const edits = history()
    const cause = new Error('write failed')
    expect(
      commitRecipeEditor('r', draft, baseline, edits.commit, () => {
        throw cause
      }),
    ).toEqual({ ok: false, reason: 'internal', cause })
    expect(captureNodeEditor('r')?.baseline ?? null).toBe(baseline)
    expect(useCanvasStore.getState().edges.some(edge => edge.id === 'in')).toBe(true)
    expect(edits.canUndo()).toBe(false)
  })

  it('rejects ambiguous category drafts without committing or replacing their text', () => {
    const draft = recipe()
    const input = fixtureValue(draft.base_inputs?.[0])
    input.category = 'item:custom'
    const baseline = captureNodeEditor('r')?.baseline ?? null
    const commit = vi.fn()
    const result = commitRecipeEditor('r', draft, baseline, commit, setNodes)
    expectInvalidCause(result)
    expect(fixtureValue(draft.base_inputs?.[0]).category).toBe('item:custom')
    expect(captureNodeEditor('r')?.baseline ?? null).toBe(baseline)
    useCanvasStore.getState().setNodes([
      {
        id: 's',
        type: 'sourceNode',
        position: { x: 0, y: 0 },
        data: { ports: [{ portId: 'p', category: 'item', id: 'ore', amount: 1 }] },
      },
    ])
    const patch = { ports: [{ portId: 'p', category: 'item:custom', id: 'ore', amount: 1 }] }
    const endpointResult = commitEndpointEditor(
      's',
      patch,
      captureNodeEditor('s')?.baseline ?? null,
      commit,
      setNodes,
    )
    expectInvalidCause(endpointResult)
    expect(fixtureValue(patch.ports[0]).category).toBe('item:custom')
    expect(commit).not.toHaveBeenCalled()
  })

  it('rejects invalid recipe inputs before entering the transaction', () => {
    const commit = vi.fn()
    const result = commitRecipeEditor(
      'r',
      { ...recipe(), duration_seconds: NaN },
      captureNodeEditor('r')?.baseline ?? null,
      commit,
      setNodes,
    )
    expectInvalidCause(result)
    expect(commit).not.toHaveBeenCalled()
  })

  it('rejects illegal modifier state before entering the transaction', () => {
    const baseline = captureNodeEditor('r')?.baseline ?? null
    const commit = vi.fn()
    const invalid = {
      ...recipe(),
      active_modifiers: [
        {
          instance_id: 'chance',
          definition_id: 'chance_output',
          uiState: { targetResourceId: 'item:ore', probability: 'invalid' },
        },
      ],
    }
    expectInvalidCause(commitRecipeEditor('r', invalid, baseline, commit, setNodes))
    expect(commit).not.toHaveBeenCalled()
    expect(captureNodeEditor('r')?.baseline ?? null).toBe(baseline)
    const valid = {
      ...recipe(),
      active_modifiers: [
        {
          instance_id: 'chance',
          definition_id: 'chance_output',
          uiState: { targetResourceId: 'item:ore', probability: 0.5 },
        },
      ],
    }
    const edits = history()
    expect(commitRecipeEditor('r', valid, baseline, edits.commit, setNodes)).toEqual({ ok: true })
    expect(fixtureValue(useRecipeStore.getState().recipes.r).active_modifiers).toEqual(
      valid.active_modifiers,
    )
  })

  it('separates endpoint validation from failed transactions and preserves the original failure', () => {
    useCanvasStore.getState().setNodes([
      {
        id: 's',
        type: 'sourceNode',
        position: { x: 0, y: 0 },
        data: { ports: [{ portId: 'p', category: 'item', id: 'ore', amount: 1 }] },
      },
    ])
    const baseline = captureNodeEditor('s')?.baseline ?? null
    const commit = vi.fn()
    const result = commitEndpointEditor(
      's',
      { ports: [{ portId: 'p', category: 'item', id: 'ore', amount: NaN }] },
      baseline,
      commit,
      setNodes,
    )
    expectInvalidCause(result)
    expect(commit).not.toHaveBeenCalled()
    const edits = history()
    const cause = new Error('write failed: private storage path')
    expect(
      commitEndpointEditor(
        's',
        { ports: [{ portId: 'p', category: 'item', id: 'ore', amount: 2 }] },
        baseline,
        edits.commit,
        () => {
          throw cause
        },
      ),
    ).toEqual({ ok: false, reason: 'internal', cause })
    expect(captureNodeEditor('s')?.baseline ?? null).toBe(baseline)
    expect(edits.canUndo()).toBe(false)
  })

  it('preserves independent boundary changes when saving endpoint resource edits', () => {
    useCanvasStore.getState().setNodes([
      {
        id: 's',
        type: 'sourceNode' as const,
        position: { x: 0, y: 0 },
        data: { ports: [{ portId: 'p', category: 'item', id: 'ore', amount: 1 }] },
      },
    ])
    const baseline = captureNodeEditor('s')?.baseline ?? null
    const configuration = structuredClone(useCanvasStore.getState().networkConfiguration)
    configuration.machines.s = { installed: 7, operatingUpper: null }
    useCanvasStore.getState().setNetworkConfiguration(configuration)
    const edits = history()
    expect(
      commitEndpointEditor(
        's',
        { ports: [{ portId: 'p', category: 'item', id: 'ore', amount: 2 }] },
        baseline,
        edits.commit,
        setNodes,
      ),
    ).toEqual({ ok: true })
    expect(fixtureValue(useCanvasStore.getState().networkConfiguration.machines.s).installed).toBe(
      7,
    )
    edits.undo()
    expect(
      fixtureValue(endpointNode(useCanvasStore.getState().nodes[0]).data.ports[0]).amount,
    ).toBe(1)
    expect(fixtureValue(useCanvasStore.getState().networkConfiguration.machines.s).installed).toBe(
      7,
    )
  })

  it('accepts consecutive saves with refreshed baselines and records each complete change', () => {
    const edits = history()
    const firstBaseline = captureNodeEditor('r')?.baseline ?? null
    const first = { ...fixtureValue(useRecipeStore.getState().recipes.r), machine_name: 'first' }
    expect(commitRecipeEditor('r', first, firstBaseline, edits.commit, setNodes).ok).toBe(true)
    const nextBaseline = captureNodeEditor('r')?.baseline ?? null
    const second = { ...fixtureValue(useRecipeStore.getState().recipes.r), machine_name: 'second' }
    expect(commitRecipeEditor('r', second, firstBaseline, edits.commit, setNodes)).toEqual({
      ok: false,
      reason: 'conflict',
    })
    expect(commitRecipeEditor('r', second, nextBaseline, edits.commit, setNodes).ok).toBe(true)
    edits.undo()
    expect(fixtureValue(useRecipeStore.getState().recipes.r).machine_name).toBe('first')
    edits.undo()
    expect(fixtureValue(useRecipeStore.getState().recipes.r).machine_name).toBe('r')
  })

  it('requires reloading a draft after its unit environment changes', () => {
    const baseline = captureNodeEditor('r')?.baseline ?? null
    const environment = useSettingsStore.getState().units
    useSettingsStore
      .getState()
      .setEnvironment({ ...environment, ticksPerSecond: environment.ticksPerSecond + 1 })
    const edits = history()
    expect(
      commitRecipeEditor(
        'r',
        fixtureValue(useRecipeStore.getState().recipes.r),
        baseline,
        edits.commit,
        setNodes,
      ),
    ).toEqual({ ok: false, reason: 'conflict' })
    expect(edits.canUndo()).toBe(false)
    expect(
      commitRecipeEditor(
        'r',
        { ...fixtureValue(useRecipeStore.getState().recipes.r), machine_name: 'reloaded' },
        captureNodeEditor('r')?.baseline ?? null,
        edits.commit,
        setNodes,
      ).ok,
    ).toBe(true)
  })

  it('preserves endpoint identity and explicit units across repeated resource saves', () => {
    const port = {
      portId: 'stable-port',
      _uid: 'stable-row',
      category: 'fluid',
      id: 'water',
      amount: 2,
      unit: [{ baseUnitId: 'L', exponent: 1 }],
    }
    useCanvasStore
      .getState()
      .setNodes([
        { id: 's', type: 'sourceNode' as const, position: { x: 0, y: 0 }, data: { ports: [port] } },
      ])
    const edits = history()
    expect(
      commitEndpointEditor(
        's',
        { ports: [{ ...port, amount: 4 }] },
        captureNodeEditor('s')?.baseline ?? null,
        edits.commit,
        setNodes,
      ).ok,
    ).toBe(true)
    expect(
      commitEndpointEditor(
        's',
        { ports: [{ ...port, amount: 6 }] },
        captureNodeEditor('s')?.baseline ?? null,
        edits.commit,
        setNodes,
      ).ok,
    ).toBe(true)
    expect(endpointNode(useCanvasStore.getState().nodes[0]).data.ports[0]).toEqual({
      ...port,
      amount: 6,
    })
    expect(Object.keys(useCanvasStore.getState().networkConfiguration.ports)).toContain(
      JSON.stringify(['s', 'stable-port']),
    )
  })
})
