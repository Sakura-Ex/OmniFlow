import { expect, it } from 'vitest'
import type { GraphNode } from '@/common/types/graphNode'
import type { Edge } from 'reactflow'
import { fixtureValue } from '../../../fixtures/assertions'
import { presentFlowEdges, presentFlowNodes } from './flowPresentation'

const nodes: GraphNode[] = [
  { id: 'a', type: 'sourceNode', position: { x: 0, y: 0 }, data: { ports: [] } },
  { id: 'b', type: 'targetNode', position: { x: 100, y: 0 }, data: { ports: [] } },
]
const edges: Edge[] = [{ id: 'e', source: 'a', target: 'b' }]

it('returns the original node and edge arrays when no transient presentation is required', () => {
  expect(presentFlowNodes(nodes, new Set(), new Set())).toBe(nodes)
  const labelled = [
    { ...fixtureValue(edges[0]), className: 'custom-edge', ariaLabel: 'A to B' },
    { id: 'f', source: 'b', target: 'a', ariaLabel: '' },
  ]
  expect(presentFlowEdges(labelled, new Set(), new Set(), 'zh-CN')).toBe(labelled)
})

it('replaces only highlighted nodes and edges while preserving unaffected identities', () => {
  const presentedNodes = presentFlowNodes(nodes, new Set(['a']), new Set(['b']))
  expect(presentedNodes[0]).not.toBe(nodes[0])
  expect(presentedNodes[1]).not.toBe(nodes[1])
  const extra = {
    id: 'c',
    type: 'sourceNode' as const,
    position: { x: 200, y: 0 },
    data: { ports: [] as [] },
  }
  const withExtra = [...nodes, extra]
  const partial = presentFlowNodes(withExtra, new Set(['a']), new Set())
  expect(partial[1]).toBe(nodes[1])
  expect(partial[2]).toBe(extra)
  const moved = [
    { ...fixtureValue(withExtra[0]), position: { x: 42, y: 0 } },
    fixtureValue(withExtra[1]),
    extra,
  ]
  const inspected = new Set(['a', 'b'])
  const beforeMove = presentFlowNodes(withExtra, inspected, new Set())
  const afterMove = presentFlowNodes(moved, inspected, new Set())
  expect(afterMove[0]?.position.x).toBe(42)
  expect(afterMove[1]).toBe(beforeMove[1])
  const edge = { ...fixtureValue(edges[0]), ariaLabel: 'A to B' }
  const other = { id: 'f', source: 'b', target: 'a', ariaLabel: 'B to A' }
  const presentedEdges = presentFlowEdges([edge, other], new Set(), new Set(['e']), 'en')
  expect(presentedEdges[0]).not.toBe(edge)
  expect(presentedEdges[1]).toBe(other)
})

it('localizes missing edge labels from authoritative inputs while retaining existing labels and identities', () => {
  const unlabelled: Edge = {
    id: 'e',
    source: 'source-water',
    target: 'target-water',
    sourceHandle: 'water',
    targetHandle: 'water',
  }
  const labelled: Edge = {
    id: 'f',
    source: 'target-water',
    target: 'source-water',
    ariaLabel: 'Return water',
  }
  const silent: Edge = { id: 'g', source: 'source-water', target: 'target-water', ariaLabel: '' }
  const styled: Edge = {
    id: 'h',
    source: 'source-water',
    target: 'target-water',
    className: 'custom-edge',
    ariaLabel: 'Custom water link',
  }
  const input = [unlabelled, labelled, silent, styled]
  const original = structuredClone(input)
  const locales = [
    { locale: 'zh-CN', label: '从 source-water 到 target-water 的连线' },
    { locale: 'en', label: 'Edge from source-water to target-water' },
    { locale: 'zh-CN', label: '从 source-water 到 target-water 的连线' },
  ] as const

  for (const { locale, label } of locales) {
    const presented = presentFlowEdges(input, new Set(), new Set(), locale)
    expect(presented).not.toBe(input)
    expect(presented[0]).not.toBe(unlabelled)
    expect(presented[0]).toStrictEqual({ ...unlabelled, className: undefined, ariaLabel: label })
    expect(presented[1]).toBe(labelled)
    expect(presented[2]).toBe(silent)
    expect(presented[3]).toEqual(styled)
    expect(input).toStrictEqual(original)
  }
})

it.each([
  { name: 'inspection', inspected: ['e'], located: [], className: 'custom-edge network-inspected' },
  {
    name: 'problem location',
    inspected: [],
    located: ['e'],
    className: 'custom-edge problem-located',
  },
  {
    name: 'both highlights',
    inspected: ['e'],
    located: ['e'],
    className: 'custom-edge network-inspected problem-located',
  },
])('preserves existing edge presentation with $name', ({ inspected, located, className }) => {
  const edge: Edge = {
    id: 'e',
    source: 'source-water',
    target: 'target-water',
    sourceHandle: 'water',
    targetHandle: 'water',
    className: 'custom-edge',
    ariaLabel: 'Custom water link',
    selected: true,
    style: { stroke: 'blue' },
    data: { resourceId: 'water' },
  }
  const other: Edge = { id: 'f', source: 'target-water', target: 'source-water', ariaLabel: '' }
  const input = [edge, other]
  const original = structuredClone(input)
  const presented = presentFlowEdges(input, new Set(inspected), new Set(located), 'en')

  expect(presented).not.toBe(input)
  expect(presented[0]).not.toBe(edge)
  expect(presented[0]).toEqual({ ...edge, className })
  expect(presented[0]?.style).toBe(edge.style)
  expect(presented[0]?.data).toBe(edge.data)
  expect(presented[1]).toBe(other)
  expect(input).toStrictEqual(original)
})
