import { fixtureValue } from '../../../fixtures/assertions'
import { endpointNode } from '../../../fixtures/graphNodes'
import { describe, expect, it } from 'vitest'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { compileNetwork } from './networkCompiler'
import {
  inspectNetworkTopology,
  resolvePortNetworks,
  type TopologyInspectionInput,
} from './networkTopology'
import { portKey } from '@/common/utils/portAddress'
import { translateDiagnostic } from '@/common/i18n/translateDiagnostic'

/** Build independent document inputs without any solver result.
 * @returns Editable inspection inputs.
 */
function fixture(): TopologyInspectionInput {
  const input = compilerFixture()
  return {
    ...input,
    environment: structuredClone(DEFAULT_UNIT_SNAPSHOT),
    configuration: fixtureValue(input.configuration),
  }
}

describe('current-document network inspection', () => {
  it('retains an edge ID ending in a repair marker when localizing a compiler diagnostic', () => {
    const id = 'edge needs repair'
    const { issues } = resolvePortNetworks(
      [],
      [{ id, source: 'target', sourceHandle: '0', target: 'next' }],
      fixture().configuration,
    )
    const message = fixtureValue(issues[0]).message
    expect(message).toBe('Edge edge needs repair: Missing output port: target/0')
    expect(translateDiagnostic(message, 'zh-CN')).toBe(
      '连线 edge needs repair：缺少输出端口：target/0',
    )
  })

  it('shares exact network identities with compilation, independent of edge ordering', () => {
    const input = fixture()
    const compiled = compileNetwork({ ...input, requestId: 'inspect', documentRevision: 0 })
    input.nodes.reverse()
    input.edges.reverse()
    const inspected = inspectNetworkTopology(input)
    expect(inspected.issues).toEqual([])
    expect(Object.fromEntries(inspected.netByPort)).toEqual(
      Object.fromEntries(compiled.ports.map(port => [port.key, port.netId])),
    )
  })

  it('retains confirmed relations without sources, targets or solver feasibility', () => {
    const input = fixture()
    input.configuration.ports = {}
    expect(() =>
      compileNetwork({ ...input, requestId: 'incomplete', documentRevision: 0 }),
    ).toThrow()
    const inspected = inspectNetworkTopology(input)
    expect(inspected.issues).toEqual([])
    expect(inspected.validEdges.map(edge => edge.id)).toEqual(['a', 'b'])
    expect(inspected.nets).toHaveLength(2)
  })

  it('locates malformed recipes and edges while preserving other confirmed members', () => {
    const input = fixture()
    delete input.recipes.r
    input.edges.push({
      id: 'wrong-resource',
      source: 's',
      sourceHandle: 's',
      target: 't',
      targetHandle: 't',
    })
    const inspected = inspectNetworkTopology(input)
    expect(inspected.nets).toHaveLength(2)
    expect(inspected.validEdges).toEqual([])
    expect(inspected.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'node', nodeId: 'r' }),
        expect.objectContaining({ kind: 'edge', edgeId: 'a' }),
        expect.objectContaining({ kind: 'edge', edgeId: 'b' }),
        expect.objectContaining({ kind: 'edge', edgeId: 'wrong-resource' }),
      ]),
    )
  })

  it('isolates global scope and bus identities and rejects physical global wires', () => {
    const input = fixture()
    fixtureValue(endpointNode(input.nodes[1]).data.ports[0]).routing_mode = 'global'
    fixtureValue(fixtureValue(input.recipes.r).inputs[0]).routing_mode = 'global'
    let inspected = inspectNetworkTopology(input)
    expect(inspected.netByPort.get(portKey('s', 's'))).toBe(
      inspected.netByPort.get(portKey('r', 'in')),
    )
    expect(inspected.validEdges.map(edge => edge.id)).toEqual(['b'])
    expect(inspected.issues).toContainEqual(expect.objectContaining({ edgeId: 'a' }))
    input.configuration.ports[portKey('r', 'in')] = {
      scopeId: 'other',
      busId: 'default',
      semantics: { kind: 'flow' },
    }
    inspected = inspectNetworkTopology(input)
    expect(inspected.netByPort.get(portKey('s', 's'))).not.toBe(
      inspected.netByPort.get(portKey('r', 'in')),
    )
    fixtureValue(input.configuration.ports[portKey('r', 'in')]).scopeId = 'document'
    fixtureValue(input.configuration.ports[portKey('r', 'in')]).busId = 'other'
    inspected = inspectNetworkTopology(input)
    expect(inspected.netByPort.get(portKey('s', 's'))).not.toBe(
      inspected.netByPort.get(portKey('r', 'in')),
    )
  })

  it('reports semantic conflicts without erasing structural membership', () => {
    const input = fixture()
    input.configuration.ports[portKey('r', 'in')] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'capacity', available: 2 },
    }
    const inspected = inspectNetworkTopology(input)
    expect(inspected.validEdges).toHaveLength(2)
    expect(inspected.issues).toContainEqual(
      expect.objectContaining({ message: 'Mixed mathematical semantics' }),
    )
  })

  it('checks dimensions across nodes after excluding ports with invalid policies', () => {
    const input = fixture()
    const source = fixtureValue(endpointNode(input.nodes[1]).data.ports[0])
    source.unit = [{ baseUnitId: 'g', exponent: 1 }]
    const sourceKey = portKey('s', 's')
    const inputKey = portKey('r', 'in')
    const inspected = inspectNetworkTopology(input)
    expect(inspected.validEdges.map(edge => edge.id)).toEqual(['a', 'b'])
    expect(
      inspected.issues
        .filter(issue => issue.message === 'Incompatible resource units')
        .map(issue => issue.portKey),
    ).toEqual(expect.arrayContaining([sourceKey, inputKey]))

    fixtureValue(input.configuration.ports[sourceKey]).scopeId = ''
    const excluded = inspectNetworkTopology(input)
    expect(excluded.netByPort.has(sourceKey)).toBe(false)
    expect(excluded.validEdges.map(edge => edge.id)).toEqual(['b'])
    expect(excluded.issues).toContainEqual(
      expect.objectContaining({
        kind: 'configuration',
        portKey: sourceKey,
      }),
    )
    expect(excluded.issues.some(issue => issue.message === 'Incompatible resource units')).toBe(
      false,
    )
  })

  it('reports an invalid environment as incomplete inspection rather than throwing', () => {
    const input = fixture()
    input.environment = {
      ...input.environment,
      definitions: [
        ...input.environment.definitions,
        fixtureValue(input.environment.definitions[0]),
      ],
    }
    const inspected = inspectNetworkTopology(input)
    expect(inspected.nets).toEqual([])
    expect(inspected.issues).toContainEqual(
      expect.objectContaining({ kind: 'configuration', message: 'Duplicate unit/prefix identity' }),
    )
  })
})
