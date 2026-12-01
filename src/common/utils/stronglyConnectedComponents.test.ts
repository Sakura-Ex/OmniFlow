import { expect, it } from 'vitest'
import { stronglyConnectedComponents } from './stronglyConnectedComponents'

it('retains traversal order across cycles, isolated vertices and an undefined vertex', () => {
  const outgoing = new Map<string | undefined, Set<string | undefined>>([
    ['A', new Set([undefined, 'B'])],
    [undefined, new Set(['A'])],
    ['B', new Set(['A', 'C'])],
    ['C', new Set()],
    ['D', new Set()],
  ])
  expect(stronglyConnectedComponents(outgoing)).toEqual([['D'], ['A', 'B', undefined], ['C']])
})

it('rejects a graph with an edge to an unregistered vertex', () => {
  expect(() => stronglyConnectedComponents(new Map([['source', new Set(['missing'])]]))).toThrow(
    'Every edge target must be a vertex in the graph',
  )
})
