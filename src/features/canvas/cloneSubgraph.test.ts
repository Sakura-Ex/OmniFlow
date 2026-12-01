import { expect, it } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import type { GraphNode } from '@/common/types/graphNode'
import { cloneSubgraph } from './cloneSubgraph'
import { normalizeGraph } from './graphDocument'

it.each(['sourceNode', 'targetNode'] as const)(
  'copies unfinished %s placeholders without retaining nonexistent policy addresses',
  type => {
    const node: GraphNode = { id: 'draft', type, position: { x: 4, y: 9 }, data: {} }
    const before = structuredClone(node)
    const copy = cloneSubgraph([node], [], 12)
    const copiedNode = fixtureValue(copy.nodes[0])
    expect(copiedNode).toMatchObject({ type, position: { x: 16, y: 21 }, selected: true })
    expect(copiedNode.id).not.toBe(node.id)
    if (copiedNode.type !== 'sourceNode' && copiedNode.type !== 'targetNode')
      throw new Error('Expected endpoint')
    expect(copiedNode.data.ports).toHaveLength(1)
    const copiedPort = fixtureValue(copiedNode.data.ports[0])
    expect(copiedPort).toMatchObject({ id: '', amount: 0 })
    expect(copiedPort.portId).toBeTypeOf('string')
    expect(copy.portAddresses).toEqual({})
    expect(node).toEqual(before)
  },
)

it('retains fixed utility identity while allocating independent port and recipe identities', () => {
  const node: GraphNode = {
    id: 'machine',
    type: 'recipeNode',
    position: { x: 0, y: 0 },
    data: {
      recipe_id: 'electric',
      machine_name: 'Electric',
      system: 'GregTech',
      recipe_type_id: 'gt_electric',
      recipe_type_parameters: { eu_per_tick: 32 },
      duration_seconds: 1,
      inputs: [],
      outputs: [],
      metadata: {},
    },
  }
  const original = normalizeGraph([node], [])
  const originalRecipe = fixtureValue(original.recipes.machine)
  const originalUtility = fixtureValue(
    originalRecipe.base_utility_inputs.find(port => port._uid === 'utility-gt_energy'),
  )
  const copy = cloneSubgraph(original.nodes, [])
  const copiedId = fixtureValue(copy.nodeIds.machine)
  const recipe = fixtureValue(copy.recipes[copiedId])
  const utility = fixtureValue(
    recipe.base_utility_inputs.find(port => port._uid === 'utility-gt_energy'),
  )
  expect(utility._uid).toBe(originalUtility._uid)
  expect(utility.portId).toEqual(expect.any(String))
  expect(utility.portId).not.toBe(originalUtility.portId)
  expect(recipe.recipe_id).toBe(`electric:${copiedId}`)
  expect(recipe.inputs).toEqual([])
  expect(node.data).not.toHaveProperty('base_utility_inputs')
})
