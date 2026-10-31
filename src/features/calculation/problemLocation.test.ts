import { expect, it } from 'vitest'
import type { Edge, Node } from 'reactflow'
import { resolveProblemLocation } from './problemLocation'
import { portKey } from '@/common/utils/portAddress'

const nodes: Node[] = ['a', 'b', 'c'].map(id => ({
  id,
  position: { x: 0, y: 0 },
  data: {},
  selected: id === 'c',
}))
const edges: Edge[] = [
  { id: 'ab', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' },
  { id: 'bc', source: 'b', sourceHandle: 'out', target: 'c', targetHandle: 'in', selected: true },
  { id: 'broken', source: 'a', sourceHandle: 'other', target: 'deleted', targetHandle: 'in' },
]

it('locates exact port evidence and adjacent physical edges without following the network', () => {
  const before = structuredClone({ nodes, edges })
  expect(resolveProblemLocation(nodes, edges, { portKeys: [portKey('a', 'out')] })).toEqual({
    nodeIds: ['a', 'b'],
    portKeys: [portKey('a', 'out')],
    edgeIds: ['ab'],
  })
  expect({ nodes, edges }).toEqual(before)
})

it('preserves broken-edge evidence but excludes missing nodes and unrelated connections', () => {
  expect(resolveProblemLocation(nodes, edges, { edgeIds: ['broken', 'removed'] })).toEqual({
    nodeIds: ['a'],
    portKeys: [],
    edgeIds: ['broken'],
  })
  expect(resolveProblemLocation(nodes, edges, { nodeIds: ['b', 'b', 'deleted'] })).toEqual({
    nodeIds: ['b'],
    portKeys: [],
    edgeIds: [],
  })
})

it('ignores ordinary validation paths and malformed port addresses', () => {
  expect(
    resolveProblemLocation(nodes, edges, {
      portKeys: [
        'nodes',
        '0',
        'null',
        '["a"]',
        '["a",1]',
        '["a","out",0]',
        portKey('deleted', 'in'),
      ],
    }),
  ).toEqual({
    nodeIds: [],
    portKeys: [],
    edgeIds: [],
  })
})

it('retains a removed port address on an existing node so the user can repair its edge', () => {
  expect(
    resolveProblemLocation(nodes, edges, {
      portKeys: [portKey('a', 'other'), ' [ "a", "other" ] '],
    }),
  ).toEqual({
    nodeIds: ['a'],
    portKeys: [portKey('a', 'other')],
    edgeIds: ['broken'],
  })
})
