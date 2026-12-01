import { snapshotRecipe } from '../../../fixtures/graphNodes'
import { fixtureValue } from '../../../fixtures/assertions'
import {
  initialNodes,
  initialEdges,
  initialEnvironment,
  initialConfiguration,
} from './canvas.initialState'
import { normalizeGraph } from './graphDocument'
import { beforeEach, expect, it } from 'vitest'
import { assignGroupMembers, cloneNodeGroups, validateNodeGroups } from './nodeGroups'
import { cloneSubgraph } from './cloneSubgraph'
import { useCanvasStore } from './canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { captureDocumentSnapshot, restoreSnapshot } from './hooks/useUndoRedo'
import { createHistory } from '@/common/utils/history'
import { captureDocument } from '@/features/file-io/captureDocument'
import { calculationDocumentKey } from '@/features/calculation/calculationSession'
import { useSettingsStore } from '@/features/settings/settings.store'
import { arrangeProduction } from './productionLayout'

beforeEach(() => {
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
})
/** Populate the canvas with the group membership fixture. */
const seed = () => {
  const canvas = useCanvasStore.getState()
  canvas.setNodes(
    ['a', 'b', 'c'].map(id => ({
      id,
      type: 'sourceNode' as const,
      position: { x: 0, y: 0 },
      data: { ports: [] },
    })),
  )
  canvas.setGroups([
    { id: 'g1', name: 'Area', nodeIds: ['a', 'b'] },
    { id: 'g2', name: 'Area', nodeIds: ['c'] },
  ])
}

it('moves membership in stable order and clones only copied members with new group identities', () => {
  seed()
  const groups = useCanvasStore.getState().groups
  const moved = assignGroupMembers(groups, ['b', 'c'], 'g1')
  expect(moved.map(group => group.nodeIds)).toEqual([['a', 'b', 'c'], []])
  expect(fixtureValue(assignGroupMembers(moved, ['b'], null)[0]).nodeIds).toEqual(['a', 'c'])
  const copied = cloneNodeGroups(groups, { b: 'new-b' })
  expect(copied).toEqual([{ id: copied[0]?.id, name: 'Area', nodeIds: ['new-b'] }])
  expect(copied[0]?.id).toEqual(expect.any(String))
  expect(fixtureValue(copied[0]).id).not.toBe('g1')
  expect(fixtureValue(groups[0]).nodeIds).toEqual(['a', 'b'])
})

it.each(['constructor', 'toString', 'hasOwnProperty'])(
  'clones only selected group members when a node identity is %s',
  special => {
    const nodes = ['a', special, 'b'].map(id => ({
      id,
      type: 'sourceNode' as const,
      position: { x: 0, y: 0 },
      data: { ports: [{ portId: 'port', id: 'ore', category: 'item', amount: 1 }] },
    }))
    const groups = validateNodeGroups(
      [{ id: 'area', name: 'Area', nodeIds: ['b', special, 'a'] }],
      nodes.map(node => node.id),
    )
    const before = structuredClone(groups)
    const copied = cloneSubgraph(
      nodes.filter(node => node.id !== special),
      [],
    )
    const partial = cloneNodeGroups(groups, copied.nodeIds)
    expect(partial).toHaveLength(1)
    expect(partial[0]?.nodeIds).toEqual([
      fixtureValue(copied.nodeIds.b),
      fixtureValue(copied.nodeIds.a),
    ])
    expect(partial[0]?.name).toBe('Area')
    expect(partial[0]?.id).not.toBe('area')
    const onlySpecial = validateNodeGroups(
      [{ id: 'outside', name: 'Outside', nodeIds: [special] }],
      nodes.map(node => node.id),
    )
    expect(cloneNodeGroups(onlySpecial, copied.nodeIds)).toEqual([])
    const selectedSpecial = cloneSubgraph(
      nodes.filter(node => node.id === special),
      [],
    )
    const selectedGroups = cloneNodeGroups(onlySpecial, selectedSpecial.nodeIds)
    expect(selectedGroups).toHaveLength(1)
    expect(selectedGroups[0]?.nodeIds).toEqual([fixtureValue(selectedSpecial.nodeIds[special])])
    expect(groups).toEqual(before)
  },
)

it('removes deleted membership, retains empty groups and resets groups with the document', () => {
  seed()
  const canvas = useCanvasStore.getState()
  canvas.setNodes(canvas.nodes.map(node => ({ ...node, selected: node.id === 'a' })))
  canvas.deleteSelected('nodes')
  expect(fixtureValue(useCanvasStore.getState().groups[0]).nodeIds).toEqual(['b'])
  canvas.setGroups([])
  expect(useCanvasStore.getState().nodes.map(node => node.id)).toEqual(['b', 'c'])
  canvas.resetCanvas()
  expect(useCanvasStore.getState().groups).toEqual([])
})

it('undoes organization and layout without invalidating accepted or in-flight calculation inputs', () => {
  seed()
  useCanvasStore.getState().addRecipeNode(
    'recipe',
    {
      recipe_id: 'recipe',
      machine_name: 'Recipe',
      system: 'custom',
      recipe_type_id: 'custom_generic',
      recipe_type_parameters: {},
      duration_seconds: 1,
      inputs: [],
      outputs: [],
      metadata: {},
    },
    { id: 'recipe', type: 'recipeNode' as const, position: { x: 0, y: 0 }, data: {} },
  )
  const canvas = useCanvasStore.getState()
  /**
   * Capture the current document for the undo transaction.
   * @returns Canvas and domain state before the transaction.
   */
  const capture = () => captureDocumentSnapshot(useCanvasStore.getState())
  /**
   * Restore captured owners and republish the fixture graph.
   * @param snapshot - Saved document state used to restore the graph.
   */
  const restore = (snapshot: ReturnType<typeof capture>) => {
    restoreSnapshot(snapshot)
    canvas.setNodes(snapshot.nodes)
    canvas.setEdges(snapshot.edges)
  }
  const history = createHistory({ capture, restore })
  /**
   * Compute the calculation identity across a grouping operation.
   * @returns The calculation document key used to compare grouping states.
   */
  const key = () => {
    const state = useCanvasStore.getState()
    return calculationDocumentKey(
      state.nodes,
      state.edges,
      useRecipeStore.getState().recipes,
      state.networkConfiguration,
      useSettingsStore.getState().units,
    )
  }
  const before = key()
  const seen: string[] = []
  const stop = useCanvasStore.subscribe(() => seen.push(key()))
  const stopRecipes = useRecipeStore.subscribe(() => seen.push(key()))
  useCanvasStore.setState({ calculationStatus: 'success' })
  const revision = useCanvasStore.getState().documentRevision
  history.commit(() => {
    canvas.setGroups(assignGroupMembers(useCanvasStore.getState().groups, ['a'], 'g2'))
    canvas.setNodes(
      useCanvasStore.getState().nodes.map(node => ({ ...node, position: { x: 100, y: 50 } })),
    )
  })
  expect(captureDocument().ui.groups[1]?.nodeIds).toEqual(['c', 'a'])
  history.undo()
  expect(fixtureValue(useCanvasStore.getState().groups[0]).nodeIds).toEqual(['a', 'b'])
  expect(fixtureValue(useCanvasStore.getState().nodes[0]).position.x).toBe(0)
  history.redo()
  expect(fixtureValue(useCanvasStore.getState().groups[1]).nodeIds).toEqual(['c', 'a'])
  expect(useCanvasStore.getState().calculationStatus).toBe('success')
  expect(useCanvasStore.getState().documentRevision).toBe(revision)
  expect(seen.every(value => value === before)).toBe(true)
  stop()
  stopRecipes()
})

it('preserves the complete starter recipe model through a layout undo', () => {
  useSettingsStore.getState().setEnvironment(initialEnvironment)
  const graph = normalizeGraph(structuredClone(initialNodes), structuredClone(initialEdges), {})
  useRecipeStore.getState().loadAll(graph.recipes)
  const canvas = useCanvasStore.getState()
  canvas.setNodes(graph.nodes)
  canvas.setEdges(graph.edges)
  canvas.setNetworkConfiguration(initialConfiguration)
  const snapshot = captureDocumentSnapshot(useCanvasStore.getState())
  /**
   * Compute the calculation identity across a grouping operation.
   * @returns The current calculation document key.
   */
  const key = () => {
    const state = useCanvasStore.getState()
    return calculationDocumentKey(
      state.nodes,
      state.edges,
      useRecipeStore.getState().recipes,
      state.networkConfiguration,
      useSettingsStore.getState().units,
    )
  }
  const expected = key(),
    seen: string[] = []
  expect(
    calculationDocumentKey(
      snapshot.nodes,
      snapshot.edges,
      Object.fromEntries(
        snapshot.nodes
          .filter(node => node.type === 'recipeNode')
          .map(node => [node.id, snapshotRecipe(node)]),
      ),
      snapshot.networkConfiguration,
      snapshot.environment,
    ),
  ).toBe(expected)
  const dispose = [
    useCanvasStore.subscribe(() => seen.push(key())),
    useRecipeStore.subscribe(() => seen.push(key())),
  ]
  useCanvasStore.setState({ calculationStatus: 'success' })
  canvas.setNodes(
    useCanvasStore.getState().nodes.map(node => ({ ...node, position: { x: 15, y: 25 } })),
  )
  restoreSnapshot(snapshot)
  canvas.setNodes(snapshot.nodes)
  canvas.setEdges(snapshot.edges)
  dispose.forEach(stop => stop())
  expect(useCanvasStore.getState().calculationStatus).toBe('success')
  for (const actual of seen) expect(actual).toBe(expected)
})

it.each(['horizontal', 'vertical'] as const)(
  'commits grouped %s layout in one undo while preserving groups, selection and calculation inputs',
  direction => {
    seed()
    const canvas = useCanvasStore.getState()
    canvas.setNodes([
      ...canvas.nodes.map((node, index) => ({
        ...node,
        selected: true,
        width: 120 + index * 20,
        height: 80 + index * 10,
        position: { x: index * 15, y: index * 20 },
      })),
      {
        id: 'd',
        type: 'sourceNode' as const,
        selected: false,
        width: 180,
        height: 100,
        position: { x: 0, y: 0 },
        data: { ports: [] },
      },
    ])
    canvas.setEdges([
      { id: 'ab', source: 'a', target: 'b' },
      { id: 'bc', source: 'b', target: 'c' },
    ])
    const original = useCanvasStore.getState(),
      before = captureDocumentSnapshot(original)
    const groups = structuredClone(original.groups),
      outside = fixtureValue(original.nodes.find(node => node.id === 'd'))
    /**
     * Compute the calculation identity across a grouping operation.
     * @returns The calculation key for the current group and selection state.
     */
    const key = () => {
      const state = useCanvasStore.getState()
      return calculationDocumentKey(
        state.nodes,
        state.edges,
        useRecipeStore.getState().recipes,
        state.networkConfiguration,
        useSettingsStore.getState().units,
      )
    }
    const expected = key(),
      seen: string[] = []
    useCanvasStore.setState({ calculationStatus: 'success' })
    const revision = useCanvasStore.getState().documentRevision
    const history = createHistory({
      /**
       * Capture the current document for the undo transaction.
       * @returns A snapshot of canvas and domain state before the edit.
       */
      capture: () => captureDocumentSnapshot(useCanvasStore.getState()),
      /**
       * Restore the snapshot with selection reconciled by identity.
       * @param snapshot - Saved document state onto which current selection is reconciled.
       */
      restore: snapshot => {
        const selected = new Set(
          useCanvasStore
            .getState()
            .nodes.filter(node => node.selected)
            .map(node => node.id),
        )
        restoreSnapshot(snapshot)
        canvas.setNodes(snapshot.nodes.map(node => ({ ...node, selected: selected.has(node.id) })))
        canvas.setEdges(snapshot.edges)
      },
    })
    const stop = useCanvasStore.subscribe(() => seen.push(key()))
    try {
      const planned = arrangeProduction(original.nodes, original.edges, original.nodes, {
        direction,
        groups: original.groups,
      })
      if (!planned.ok) throw new Error(planned.reason)
      expect(planned.nodes.find(node => node.id === 'd')).toBe(outside)
      history.commit(() => canvas.setNodes(planned.nodes))
      expect(useCanvasStore.getState().groups).toEqual(groups)
      expect(
        useCanvasStore
          .getState()
          .nodes.filter(node => node.selected)
          .map(node => node.id),
      ).toEqual(['a', 'b', 'c'])
      expect(history.canUndo()).toBe(true)
      history.undo()
      expect(captureDocumentSnapshot(useCanvasStore.getState())).toEqual(before)
      expect(history.canUndo()).toBe(false)
      history.redo()
      expect(useCanvasStore.getState().nodes.map(node => node.position)).toEqual(
        planned.nodes.map(node => node.position),
      )
      expect(useCanvasStore.getState().groups).toEqual(groups)
      expect(
        fixtureValue(useCanvasStore.getState().nodes.find(node => node.id === 'd')).position,
      ).toEqual(outside.position)
      expect(useCanvasStore.getState().calculationStatus).toBe('success')
      expect(useCanvasStore.getState().documentRevision).toBe(revision)
      expect(seen.every(value => value === expected)).toBe(true)
    } finally {
      stop()
    }
  },
)
