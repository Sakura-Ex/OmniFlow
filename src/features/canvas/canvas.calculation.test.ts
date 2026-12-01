import { calculationDocumentKey } from '@/features/calculation/calculationSession'
import { beforeEach, expect, it, vi } from 'vitest'
import { useCanvasStore } from './canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { fixtureValue } from '../../../fixtures/assertions'

beforeEach(() => {
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({
    recipes: {
      recipe: {
        recipe_id: 'recipe',
        machine_name: 'Machine',
        system: 'custom',
        recipe_type_id: 'custom_generic',
        recipe_type_parameters: {},
        duration_seconds: 1,
        inputs: [],
        outputs: [],
        metadata: {},
        base_inputs: [{ category: 'item', id: 'catalyst', amount: 1, consumable: false }],
      },
    },
  })
  useCanvasStore.getState().setNodes([
    {
      id: 'recipe',
      type: 'recipeNode' as const,
      position: { x: 0, y: 0 },
      data: { label: 'Preserved' },
    },
    {
      id: 'source',
      type: 'sourceNode' as const,
      position: { x: 0, y: 0 },
      data: {
        ports: [{ category: 'item', id: 'ore', amount: 0.25 }],
      },
    },
  ])
})

const success = {
  status: 'success' as const,
  node_results: {
    recipe: { operating_equivalent: 1.2, planned_installed: 2, utilization: 0.6 },
    source: { actual_amounts: { 'endpoint:0': 0.25 } },
  },
  bom: { 'item:catalyst': 2 },
  system_inputs: {},
  system_outputs: {},
}

it('publishes coherent result, failure and reset snapshots once per action', () => {
  const store = useCanvasStore.getState()
  const result = { ...success, system_inputs: { 'item:ore': 0.25 } }
  const notify = vi.fn()
  const unsubscribe = useCanvasStore.subscribe(notify)
  try {
    store.setCalculationResult(result)
    expect(notify).toHaveBeenCalledTimes(1)
    const accepted = useCanvasStore.getState()
    expect(notify.mock.calls[0]?.[0]).toBe(accepted)
    expect(accepted).toMatchObject({
      lastCalculationResult: result,
      calculationStatus: 'success',
      systemInputs: result.system_inputs,
      lastSystemInputs: result.system_inputs,
      capexList: result.bom,
    })
    expect(fixtureValue(accepted.nodes[0]).data.operating_equivalent).toBe(1.2)
    expect(accepted.resultEvidence).not.toBeNull()

    store.setCalculationResult({ status: 'solver_error', message: 'offline' })
    expect(notify).toHaveBeenCalledTimes(2)
    const failed = useCanvasStore.getState()
    expect(notify.mock.calls[1]?.[0]).toBe(failed)
    expect(failed.calculationStatus).toBe('error')
    expect(failed.lastCalculationResult).toBe(result)
    expect(failed.resultEvidence).toBe(accepted.resultEvidence)
    expect(failed.nodes).toBe(accepted.nodes)
    expect(failed.systemInputs).toBe(accepted.systemInputs)

    store.resetCalculationState()
    expect(notify).toHaveBeenCalledTimes(3)
    const reset = useCanvasStore.getState()
    expect(notify.mock.calls[2]?.[0]).toBe(reset)
    expect(reset).toMatchObject({
      calculationStatus: 'idle',
      lastCalculationResult: null,
      resultEvidence: null,
      systemInputs: {},
      lastSystemInputs: {},
      capexList: {},
      error: null,
    })
    const resetNode = fixtureValue(reset.nodes[0])
    expect(resetNode.id).toBe('recipe')
    expect(resetNode.data.operating_equivalent).toBeUndefined()
    expect(resetNode.data.label).toBe('Preserved')
  } finally {
    unsubscribe()
  }
})

it('distinguishes deleting nodes from deleting selected edges', () => {
  const store = useCanvasStore.getState()
  store.setEdges([{ id: 'wire', source: 'source', target: 'recipe', selected: true }])
  store.deleteSelected('nodes')
  expect(useCanvasStore.getState().edges).toHaveLength(1)
  store.deleteSelected()
  expect(useCanvasStore.getState().edges).toHaveLength(0)
  expect(useCanvasStore.getState().nodes).toHaveLength(2)
  store.setEdges([{ id: 'wire', source: 'source', target: 'recipe' }])
  store.setNodes(
    useCanvasStore.getState().nodes.map(node => ({ ...node, selected: node.id === 'recipe' })),
  )
  store.deleteSelected('nodes')
  expect(useCanvasStore.getState().nodes.map(node => node.id)).toEqual(['source'])
  expect(useCanvasStore.getState().edges).toHaveLength(0)
  expect(useRecipeStore.getState().recipes.recipe).toBeUndefined()
})

it('preserves results through editing and recalculation, then fully replaces the old projection', () => {
  const store = useCanvasStore.getState()
  store.setCalculationResult(success)
  store.invalidateCalculation()
  store.setNodes(
    useCanvasStore.getState().nodes.map(node => {
      const edited = structuredClone(node)
      edited.data.label = 'Edited'
      return edited
    }),
  )
  expect(useCanvasStore.getState().calculationStatus).toBe('stale')
  expect(fixtureValue(useCanvasStore.getState().nodes[0]).data.operating_equivalent).toBe(1.2)
  store.beginCalculation()
  expect(useCanvasStore.getState().calculationStatus).toBe('running')
  expect(useCanvasStore.getState().capexList).toEqual({ 'item:catalyst': 2 })
  store.setCalculationResult({
    ...success,
    node_results: { recipe: { operating_equivalent: 3 } },
    bom: {},
  })
  expect(fixtureValue(useCanvasStore.getState().nodes[0]).data.operating_equivalent).toBe(3)
  expect(fixtureValue(useCanvasStore.getState().nodes[0]).data.planned_installed).toBeUndefined()
  expect(fixtureValue(useCanvasStore.getState().nodes[1]).data.actual_amounts).toBeUndefined()
  store.resetCalculationState()
  expect(useCanvasStore.getState().lastCalculationResult).toBeNull()
})

it('retains verified results on failure and clears old errors on success', () => {
  const store = useCanvasStore.getState()
  store.setCalculationResult(success)
  expect(useCanvasStore.getState().capexList).toEqual({ 'item:catalyst': 2 })
  expect(fixtureValue(useCanvasStore.getState().nodes[1]).data.actual_amounts).toEqual({
    'endpoint:0': 0.25,
  })
  store.setCalculationResult({ status: 'limit_reached', message: 'Iteration limit' })
  const failed = useCanvasStore.getState()
  expect(failed.capexList).toEqual({ 'item:catalyst': 2 })
  expect(fixtureValue(failed.nodes[0]).data.planned_installed).toBe(2)
  expect(fixtureValue(failed.nodes[1]).data.actual_amounts).toEqual({ 'endpoint:0': 0.25 })
  expect(fixtureValue(failed.nodes[0]).data.label).toBe('Preserved')
  expect(failed.error).toContain('Iteration limit')
  store.setCalculationResult(success)
  expect(useCanvasStore.getState().error).toBeNull()
  expect(useCanvasStore.getState().capexList).toEqual({ 'item:catalyst': 2 })
})

it('clears previous-document results on explicit reset', () => {
  useCanvasStore.getState().setCalculationResult(success)
  useCanvasStore.getState().resetCalculationState()
  expect(useCanvasStore.getState().capexList).toEqual({})
  expect(fixtureValue(useCanvasStore.getState().nodes[0]).data.operating_equivalent).toBeUndefined()
  expect(useCanvasStore.getState().resultEvidence).toBeNull()
})

it('retains result-owned labels and units across edits, panel lifetimes and failed recalculations', () => {
  const canvas = useCanvasStore.getState()
  const settings = useSettingsStore.getState().units
  const entries = useGlobalResourceTable.getState().entries
  try {
    useGlobalResourceTable.setState({
      entries: { 'item:ore': { fullId: 'item:ore', displayName: 'Original ore' } },
    })
    canvas.setCalculationResult(success)
    const evidence = useCanvasStore.getState().resultEvidence
    if (evidence === null) throw new Error('Expected accepted result evidence')
    useRecipeStore.getState().updateRecipe('recipe', { machine_name: 'Changed machine' })
    useGlobalResourceTable.setState({
      entries: { 'item:ore': { fullId: 'item:ore', displayName: 'Changed ore' } },
    })
    useSettingsStore.getState().setTps(40)
    canvas.setNodes([])
    canvas.invalidateCalculation()
    canvas.beginCalculation()
    canvas.setCalculationResult({ status: 'solver_error' })
    expect(useCanvasStore.getState().resultEvidence).toBe(evidence)
    expect(fixtureValue(evidence.recipes.recipe).machine_name).toBe('Machine')
    expect(fixtureValue(evidence.resources['item:ore']).name).toBe('Original ore')
    expect(evidence.environment).toEqual(settings)
    expect(useCanvasStore.getState().lastCalculationResult).toBe(success)
    canvas.resetCanvas()
    expect(useCanvasStore.getState().resultEvidence).toBeNull()
  } finally {
    useSettingsStore.getState().setEnvironment(settings)
    useGlobalResourceTable.setState({ entries })
  }
})

it('ignores rebuilt compatibility port aliases but detects changes to authoritative recipe amounts', () => {
  const state = useCanvasStore.getState()
  /**
   * Compute the identity of the current calculation inputs.
   * @returns The document key derived from the current calculation inputs.
   */
  const key = () =>
    calculationDocumentKey(
      state.nodes,
      state.edges,
      useRecipeStore.getState().recipes,
      state.networkConfiguration,
      useSettingsStore.getState().units,
    )
  const before = key()
  const recipe = fixtureValue(useRecipeStore.getState().recipes.recipe)
  useRecipeStore.setState({
    recipes: { recipe: { ...recipe, inputs: structuredClone(fixtureValue(recipe.base_inputs)) } },
  })
  expect(key()).toBe(before)
  useRecipeStore.setState({
    recipes: {
      recipe: {
        ...recipe,
        base_inputs: fixtureValue(recipe.base_inputs).map(port => ({ ...port, amount: 2 })),
      },
    },
  })
  expect(key()).not.toBe(before)
})
