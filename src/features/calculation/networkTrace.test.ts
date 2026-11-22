import { describe, expect, it } from 'vitest'
import type { RoutingMode } from '@/common/types/resource'
import type { GraphPort } from './graphPorts'
import { emptyNetworkConfiguration } from './networkConfig'
import { traceNetwork } from './analysis/networkTrace'
import { resolvePortNetworks, type PortNetworkTopology } from './networkTopology'

/** Build confirmed physical relations for traversal contracts.
 * @param pairs - Directed node connections.
 * @returns Minimal confirmed topology.
 */
function graph(pairs: [string, string][]): PortNetworkTopology {
  return {
    netByPort: new Map(),
    nets: [],
    issues: [],
    validEdges: pairs.map(([source, target]) => ({ id: `${source}-${target}`, source, target })),
  }
}

describe('network selection queries', () => {
  const topology = graph([
    ['a', 'b'],
    ['b', 'c'],
    ['c', 'b'],
    ['a', 'd'],
    ['d', 'e'],
    ['e', 'c'],
    ['x', 'a'],
    ['d', 'dead'],
  ])
  it('limits direct queries to one layer and corresponding edges', () => {
    expect(traceNetwork(topology, { mode: 'directDownstream', seeds: ['a'] })).toEqual({
      nodeIds: ['a', 'b', 'd'],
      edgeIds: ['a-b', 'a-d'],
      hasPath: true,
    })
    expect(traceNetwork(topology, { mode: 'directUpstream', seeds: ['c'] }).nodeIds).toEqual([
      'b',
      'c',
      'e',
    ])
  })
  it('unions multiple starts and terminates on cycles', () => {
    expect(traceNetwork(topology, { mode: 'upstream', seeds: ['b', 'isolated'] }).nodeIds).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
      'isolated',
      'x',
    ])
    expect(traceNetwork(topology, { mode: 'connected', seeds: ['c'] }).nodeIds).toEqual([
      'a',
      'b',
      'c',
      'd',
      'dead',
      'e',
      'x',
    ])
  })
  it('includes every directed route and cycle region but excludes dead branches', () => {
    expect(traceNetwork(topology, { mode: 'between', seeds: [], start: 'a', end: 'c' })).toEqual({
      nodeIds: ['a', 'b', 'c', 'd', 'e'],
      edgeIds: ['a-b', 'a-d', 'b-c', 'c-b', 'd-e', 'e-c'],
      hasPath: true,
    })
    expect(
      traceNetwork(topology, { mode: 'between', seeds: [], start: 'c', end: 'a' }).hasPath,
    ).toBe(false)
    expect(() => traceNetwork(topology, { mode: 'between', seeds: ['a', 'c'] })).toThrow(
      'Both trace endpoints',
    )
  })
  it('traces a shared bus from two producers and follows its relay only in recursive mode', () => {
    /**
     * Create an ore port with explicit direction and routing.
     * @param nodeId - Canvas node ID owning the ore port.
     * @param direction - Whether the port supplies or consumes ore.
     * @param routing - Routing mode that determines its network membership.
     * @returns An ore port using the requested identity, direction, and routing.
     */
    const orePort = (
      nodeId: string,
      direction: GraphPort['direction'],
      routing: RoutingMode,
    ): GraphPort => ({
      nodeId,
      portId: routing,
      direction,
      resourceId: 'item:ore',
      port: { category: 'item', id: 'ore', amount: 1, routing_mode: routing },
    })
    const shared = resolvePortNetworks(
      [
        orePort('producer-a', 'output', 'global'),
        orePort('producer-b', 'output', 'global'),
        orePort('producer-b', 'output', 'wired'),
        orePort('relay', 'input', 'global'),
        orePort('relay', 'output', 'wired'),
        orePort('local-target', 'input', 'wired'),
        orePort('bus-target', 'input', 'wired'),
      ],
      [
        {
          id: 'producer-wire',
          source: 'producer-b',
          sourceHandle: 'wired',
          target: 'local-target',
          targetHandle: 'wired',
        },
        {
          id: 'relay-wire',
          source: 'relay',
          sourceHandle: 'wired',
          target: 'bus-target',
          targetHandle: 'wired',
        },
      ],
      emptyNetworkConfiguration(),
    )
    const query = { seeds: ['producer-a', 'producer-b'], includeGlobalBus: true }

    expect(shared.issues).toEqual([])
    expect(traceNetwork(shared, { ...query, mode: 'directDownstream' })).toEqual({
      nodeIds: ['local-target', 'producer-a', 'producer-b', 'relay'],
      edgeIds: ['producer-wire'],
      hasPath: true,
    })
    expect(traceNetwork(shared, { ...query, mode: 'downstream' })).toEqual({
      nodeIds: ['bus-target', 'local-target', 'producer-a', 'producer-b', 'relay'],
      edgeIds: ['producer-wire', 'relay-wire'],
      hasPath: true,
    })
  })
  it('only expands exact global memberships when explicitly enabled', () => {
    const global = graph([])
    global.nets = [
      {
        id: 'bus1',
        resourceId: 'item:ore',
        global: true,
        scopeId: 'document',
        busId: 'bus1',
        ports: [
          {
            nodeId: 'producer',
            portId: 'p',
            direction: 'output',
            resourceId: 'item:ore',
            port: { category: 'item', id: 'ore', amount: 1 },
          },
          {
            nodeId: 'consumer',
            portId: 'c',
            direction: 'input',
            resourceId: 'item:ore',
            port: { category: 'item', id: 'ore', amount: 1 },
          },
        ],
      },
      {
        id: 'bus2',
        resourceId: 'item:ore',
        global: true,
        scopeId: 'document',
        busId: 'bus2',
        ports: [
          {
            nodeId: 'other',
            portId: 'o',
            direction: 'input',
            resourceId: 'item:ore',
            port: { category: 'item', id: 'ore', amount: 1 },
          },
        ],
      },
    ]
    expect(traceNetwork(global, { mode: 'downstream', seeds: ['producer'] }).nodeIds).toEqual([
      'producer',
    ])
    expect(
      traceNetwork(global, { mode: 'downstream', seeds: ['producer'], includeGlobalBus: true })
        .nodeIds,
    ).toEqual(['consumer', 'producer'])
    expect(
      traceNetwork(global, { mode: 'upstream', seeds: ['consumer'], includeGlobalBus: true })
        .nodeIds,
    ).toEqual(['consumer', 'producer'])
    expect(
      traceNetwork(global, { mode: 'downstream', seeds: ['consumer'], includeGlobalBus: true })
        .nodeIds,
    ).toEqual(['consumer'])
  })
})
