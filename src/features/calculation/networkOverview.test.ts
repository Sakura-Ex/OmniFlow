import { fixtureValue } from '../../../fixtures/assertions'
import { splitterNode, endpointNode } from '../../../fixtures/graphNodes'
import { describe, expect, it } from 'vitest'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { inspectResourceNetworks } from './networkOverview'
import { portKey } from '@/common/utils/portAddress'
import { compileNetwork } from './networkCompiler'
import { splitterFixture } from '../../../fixtures/compiler/splitterCases'

/** Independent unfinished-document inputs.
 * @returns A small source/recipe/target graph.
 */
function fixture() {
  const input = compilerFixture()
  return {
    ...input,
    environment: structuredClone(DEFAULT_UNIT_SNAPSHOT),
    configuration: fixtureValue(input.configuration),
  }
}

describe('resource network overview', () => {
  it('shows the same effective machine bounds as compilation, including explicit null and zero overrides', () => {
    const input = fixture()
    fixtureValue(input.recipes.r).mode = 'limit'
    fixtureValue(input.recipes.r).manual_machines = 5
    for (const policy of [
      undefined,
      { installed: 3, operatingUpper: 2, existing: 0 },
      { installed: null, operatingUpper: null },
      { installed: 0, operatingUpper: 3 },
    ]) {
      input.configuration.machines = policy ? { r: policy } : {}
      const network = fixtureValue(
        inspectResourceNetworks(input).networkByPort.get(portKey('r', 'in')),
      )
      const limit = fixtureValue(network.limits[0])
      expect(limit.kind).toBe('machine')
      if (limit.kind !== 'machine') throw new Error('Expected machine')
      const model = compileNetwork({ ...input, requestId: 'limits', documentRevision: 1 })
      expect(limit.values.effectiveUpper).toBe(
        fixtureValue(model.request.variables.find(variable => variable.id === 'operation:r')).upper,
      )
      expect(limit.values.installed).toBe(policy ? policy.installed : 5)
      expect(limit.values.existing).toBe(
        policy && 'existing' in policy ? policy.existing : undefined,
      )
    }
  })

  it('shows shared splitter capacity and all branch ratios on each affected network', () => {
    const raw = splitterFixture(),
      input = {
        ...raw,
        configuration: fixtureValue(raw.configuration),
        environment: DEFAULT_UNIT_SNAPSHOT,
      }
    splitterNode(input.nodes[0]).data.capacity = 8
    const overview = inspectResourceNetworks(input)
    for (const port of ['in', 'a', 'b']) {
      const network = fixtureValue(overview.networkByPort.get(portKey('f', port)))
      expect(network.limits).toEqual([
        {
          member: network.members.find(member => member.nodeId === 'f'),
          nodeId: 'f',
          kind: 'splitter',
          capacity: 8,
          branches: [
            { portId: 'a', ratio: 0.4 },
            { portId: 'b', ratio: 0.6 },
          ],
        },
      ])
    }
    expect(
      fixtureValue(
        compileNetwork({
          ...input,
          requestId: 'split',
          documentRevision: 1,
        }).request.variables.find(variable => variable.id === 'splitter:f'),
      ).upper,
    ).toBe(8)
  })

  it('keeps structural members when machine settings are invalid and locates the configuration error', () => {
    const input = fixture()
    input.configuration.machines.r = { installed: -1, operatingUpper: null }
    input.configuration.machines.missing = { installed: 1, operatingUpper: null }
    const overview = inspectResourceNetworks(input)
    const network = fixtureValue(overview.networkByPort.get(portKey('r', 'in')))
    expect(network.nodeIds).toEqual(['r', 's'])
    expect(network.limits).toEqual([])
    expect(network.issues).toContainEqual(
      expect.objectContaining({ nodeId: 'r', kind: 'configuration' }),
    )
    expect(overview.issues).toContainEqual(
      expect.objectContaining({
        nodeId: 'missing',
        message: 'Configuration references missing machine',
      }),
    )
  })
  it('retains independent production/consumption and explicit boundaries', () => {
    const input = fixture()
    input.configuration.ports[portKey('r', 'in')] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'flow' },
      boundary: { kind: 'source', capacity: 0 },
    }
    const overview = inspectResourceNetworks(input)
    const ore = fixtureValue(overview.networkByPort.get(portKey('r', 'in')))
    expect(ore.nodeIds).toEqual(['r', 's'])
    expect(ore.edgeIds).toEqual(['a'])
    expect(ore.members.find(member => member.nodeId === 'r')).toMatchObject({
      direction: 'input',
      policy: { boundary: { kind: 'source', capacity: 0 } },
    })
    expect(ore.members.find(member => member.nodeId === 's')).toMatchObject({
      direction: 'output',
      policy: { boundary: { kind: 'source', capacity: 10 } },
    })
    const plate = fixtureValue(overview.networkByPort.get(portKey('r', 'out')))
    expect(
      fixtureValue(plate.members.find(member => member.nodeId === 'r')).policy.boundary,
    ).toBeUndefined()
    expect(
      fixtureValue(plate.members.find(member => member.nodeId === 't')).policy.boundary,
    ).toEqual(fixtureValue(input.configuration.ports[portKey('t', 't')]).boundary)
  })

  it('keeps identical resources in separate wired or scoped global networks', () => {
    const input = fixture()
    input.edges = input.edges.filter(edge => edge.source !== 's')
    let overview = inspectResourceNetworks(input)
    expect(overview.networks.filter(net => net.resourceId === 'item:ore')).toHaveLength(2)
    fixtureValue(endpointNode(input.nodes[1]).data.ports[0]).routing_mode = 'global'
    fixtureValue(fixtureValue(input.recipes.r).inputs[0]).routing_mode = 'global'
    input.configuration.ports[portKey('r', 'in')] = {
      scopeId: 'document',
      busId: 'separate',
      semantics: { kind: 'flow' },
      boundary: { kind: 'source', capacity: 1 },
    }
    overview = inspectResourceNetworks(input)
    expect(overview.networks.filter(net => net.resourceId === 'item:ore')).toHaveLength(2)
    expect(overview.networkByPort.get(portKey('r', 'in'))).toMatchObject({
      routing: 'global',
      scopeId: 'document',
      busId: 'separate',
      edgeIds: [],
    })
    const policy = fixtureValue(input.configuration.ports[portKey('r', 'in')])
    policy.busId = 'default'
    policy.scopeId = 'factory'
    overview = inspectResourceNetworks(input)
    const scoped = fixtureValue(overview.networkByPort.get(portKey('r', 'in')))
    expect(scoped).toMatchObject({
      routing: 'global',
      scopeId: 'factory',
      busId: 'default',
      nodeIds: ['r'],
    })
    const compiled = compileNetwork(input)
    expect(compiled.nets.find(net => net.id === scoped.id)?.ports).toEqual([portKey('r', 'in')])
    policy.scopeId = 'document'
    expect(
      fixtureValue(inspectResourceNetworks(input).networkByPort.get(portKey('r', 'in'))).nodeIds,
    ).toEqual(['r', 's'])
  })

  it('summarizes cross-group members without cutting or inventing network flow', () => {
    const input = fixture()
    const groups = [{ id: 'machines', name: 'Processing', nodeIds: ['r'] }]
    const ore = fixtureValue(
      inspectResourceNetworks(input, groups).networkByPort.get(portKey('r', 'in')),
    )
    expect(ore.groups).toEqual([
      {
        groupId: 'machines',
        name: 'Processing',
        portKeys: [portKey('r', 'in')],
        inputs: [portKey('r', 'in')],
        outputs: [],
        hasOutsideMembers: true,
      },
      {
        groupId: null,
        name: null,
        portKeys: [portKey('s', 's')],
        inputs: [],
        outputs: [portKey('s', 's')],
        hasOutsideMembers: true,
      },
    ])
    const together = fixtureValue(
      inspectResourceNetworks(input, [
        { ...fixtureValue(groups[0]), nodeIds: ['r', 's'] },
      ]).networkByPort.get(portKey('r', 'in')),
    )
    expect(together.id).toBe(ore.id)
    expect(fixtureValue(together.groups[0]).hasOutsideMembers).toBe(false)
  })

  it('locates invalid attached edges and preserves all document-wide errors', () => {
    const input = fixture()
    input.edges.push({
      id: 'bad',
      source: 's',
      sourceHandle: 's',
      target: 'missing',
      targetHandle: 'x',
    })
    const overview = inspectResourceNetworks(input)
    expect(fixtureValue(overview.networkByPort.get(portKey('s', 's'))).issues).toContainEqual(
      expect.objectContaining({ edgeId: 'bad' }),
    )
    expect(fixtureValue(overview.networkByPort.get(portKey('t', 't'))).issues).toEqual([])
    expect(overview.issues).toContainEqual(expect.objectContaining({ edgeId: 'bad' }))
    delete input.recipes.r
    const incomplete = inspectResourceNetworks(input)
    expect(incomplete.networkByPort.has(portKey('r', 'in'))).toBe(false)
    expect(incomplete.networks).toHaveLength(2)
    expect(incomplete.issues).toContainEqual(expect.objectContaining({ nodeId: 'r' }))
  })

  it('marks every member of a semantic conflict without depending on iteration order', () => {
    const input = fixture()
    input.configuration.ports[portKey('r', 'in')] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'capacity', available: 3 },
    }
    const ore = fixtureValue(inspectResourceNetworks(input).networkByPort.get(portKey('s', 's')))
    expect(new Set(ore.issues.map(issue => issue.portKey))).toEqual(
      new Set([portKey('r', 'in'), portKey('s', 's')]),
    )
    input.nodes.reverse()
    expect(
      new Set(
        fixtureValue(
          inspectResourceNetworks(input).networkByPort.get(portKey('s', 's')),
        ).issues.map(issue => issue.portKey),
      ),
    ).toEqual(new Set(ore.issues.map(issue => issue.portKey)))
  })

  it('marks both disconnected networks when the same resource has incompatible dimensions', () => {
    const input = fixture()
    input.edges = input.edges.filter(edge => edge.id !== 'a')
    fixtureValue(endpointNode(input.nodes[1]).data.ports[0]).unit = [
      { baseUnitId: 'L', exponent: 1 },
    ]
    const overview = inspectResourceNetworks(input)
    for (const key of [portKey('r', 'in'), portKey('s', 's')]) {
      expect(fixtureValue(overview.networkByPort.get(key)).issues).toContainEqual(
        expect.objectContaining({ portKey: key, message: 'Incompatible resource units' }),
      )
    }
    expect(overview.networks.filter(net => net.resourceId === 'item:ore')).toHaveLength(2)
    expect(fixtureValue(overview.networkByPort.get(portKey('r', 'out'))).issues).toEqual([])
  })

  it('does not infer external supply or disposal when boundaries are missing', () => {
    const input = fixture()
    input.configuration.ports = {}
    const overview = inspectResourceNetworks(input)
    expect(overview.networks).toHaveLength(2)
    expect(
      overview.networks
        .flatMap(net => net.members)
        .every(member => member.policy.boundary === undefined),
    ).toBe(true)
    expect(overview.issues).toEqual([])
    expect(input.configuration.ports).toEqual({})
  })
})
