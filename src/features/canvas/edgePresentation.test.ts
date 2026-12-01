import { fixtureValue } from '../../../fixtures/assertions'
import { endpointNode } from '../../../fixtures/graphNodes'
import { afterEach, expect, it } from 'vitest'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { edgePresentation } from './edgePresentation'

const initial = useRecipeStore.getState()
afterEach(() => useRecipeStore.setState(initial, true))

it('resolves persistent source and target ports including evaluated recipe outputs', () => {
  const input = compilerFixture()
  useRecipeStore.getState().setRecipe('r', fixtureValue(input.recipes.r))
  const recipe = useRecipeStore.getState().recipes.r
  expect(
    edgePresentation(
      fixtureValue(input.edges[0]),
      input.nodes[1],
      input.nodes[0],
      undefined,
      recipe,
    ),
  ).toMatchObject({ resourceId: 'item:ore', reason: null })
  expect(
    edgePresentation(fixtureValue(input.edges[1]), input.nodes[0], input.nodes[2], recipe),
  ).toMatchObject({
    resourceId: 'item:plate',
    reason: null,
  })
})

it('never guesses a resource from a surviving endpoint, resource-like handle, wrong direction or duplicate port', () => {
  const input = compilerFixture(),
    source = input.nodes[1],
    target = input.nodes[2]
  const edge = { sourceHandle: 's', targetHandle: 't' }
  expect(edgePresentation(edge, source, target)).toMatchObject({
    resourceId: null,
    reason: 'resourceMismatch',
  })
  expect(edgePresentation(edge, source, undefined)).toMatchObject({
    resourceId: null,
    reason: 'missingPort',
  })
  expect(edgePresentation({ ...edge, sourceHandle: 'item:ore' }, source, target).reason).toBe(
    'missingPort',
  )
  expect(edgePresentation({ sourceHandle: 't', targetHandle: 's' }, target, source).reason).toBe(
    'missingPort',
  )
  endpointNode(source).data.ports.push({ ...fixtureValue(endpointNode(source).data.ports[0]) })
  expect(edgePresentation(edge, source, target).reason).toBe('missingPort')
})

it('marks global connections unresolved and resolves actual splitter branch directions', () => {
  const input = compilerFixture(),
    source = input.nodes[1]
  const port = { portId: 'in', category: 'item', id: 'ore', amount: 1 }
  const splitter = {
    id: 'split',
    type: 'splitterNode' as const,
    position: { x: 0, y: 0 },
    data: { input: port, outputs: [{ ...port, portId: 'out', ratio: 1 }], capacity: null },
  }
  const edge = { sourceHandle: 's', targetHandle: 'in' }
  expect(edgePresentation(edge, source, splitter)).toMatchObject({
    resourceId: 'item:ore',
    reason: null,
  })
  expect(edgePresentation({ ...edge, targetHandle: 'out' }, source, splitter).reason).toBe(
    'missingPort',
  )
  fixtureValue(endpointNode(source).data.ports[0]).routing_mode = 'global'
  expect(edgePresentation(edge, source, splitter)).toMatchObject({
    resourceId: null,
    reason: 'globalPort',
  })
})
