import { expect, it } from 'vitest'
import type { GraphNode } from '@/common/types/graphNode'
import type { Edge } from 'reactflow'
import { presentFlowEdges, presentFlowNodes } from './flowPresentation'

const nodes: GraphNode[] = [
  { id: 'a', type: 'sourceNode', position: { x: 0, y: 0 }, data: { ports: [] } },
  { id: 'b', type: 'targetNode', position: { x: 100, y: 0 }, data: { ports: [] } },
]
const edges: Edge[] = [{ id: 'e', source: 'a', target: 'b' }]

it('returns the original node and edge arrays when no transient presentation is required', () => {
  expect(presentFlowNodes(nodes, new Set(), new Set())).toBe(nodes)
  const labelled = [{ ...edges[0]!, ariaLabel: 'A to B' }]
  expect(presentFlowEdges(labelled, new Set(), new Set(), 'zh-CN')).toBe(labelled)
})

it('replaces only highlighted nodes and edges while preserving unaffected identities', () => {
  const presentedNodes = presentFlowNodes(nodes, new Set(['a']), new Set(['b']))
  expect(presentedNodes[0]).not.toBe(nodes[0])
  expect(presentedNodes[1]).not.toBe(nodes[1])
  const extra = { id: 'c', type: 'sourceNode' as const, position: { x: 200, y: 0 }, data: { ports: [] as [] } }
  const withExtra = [...nodes, extra]
  const partial = presentFlowNodes(withExtra, new Set(['a']), new Set())
  expect(partial[1]).toBe(nodes[1])
  expect(partial[2]).toBe(extra)
  const edge = { ...edges[0]!, ariaLabel: 'A to B' }
  const other = { id: 'f', source: 'b', target: 'a', ariaLabel: 'B to A' }
  const presentedEdges = presentFlowEdges([edge, other], new Set(), new Set(['e']), 'en')
  expect(presentedEdges[0]).not.toBe(edge)
  expect(presentedEdges[1]).toBe(other)
})
