import fc from 'fast-check'
import { expect, it } from 'vitest'
import { portKey } from '@/common/utils/portAddress'
import { fixtureValue } from '../../../fixtures/assertions'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { endpointNode } from '../../../fixtures/graphNodes'
import { compileNetwork } from './networkCompiler'

it('conserves one wired ore net with a source, exact delivery and spill', () => {
  const flow = fc.integer({ min: 1, max: 4_000 }).map(value => value / 4)
  const source = portKey('s', 's')
  const delivery = portKey('t', 't')
  const spill = portKey('w', 'w')

  fc.assert(
    fc.property(flow, flow, flow, flow, (delivered, spilled, unusedSource, unusedSpill) => {
      const supplied = delivered + spilled
      const sourceCapacity = supplied + unusedSource
      const spillCapacity = spilled + unusedSpill
      const input = compilerFixture()
      const sourceNode = endpointNode(input.nodes.find(node => node.id === 's'))
      const deliveryNode = endpointNode(input.nodes.find(node => node.id === 't'))
      fixtureValue(deliveryNode.data.ports[0]).id = 'ore'
      input.nodes = [
        sourceNode,
        deliveryNode,
        {
          id: 'w',
          type: 'targetNode',
          position: { x: 0, y: 0 },
          data: { ports: [{ portId: 'w', category: 'item', id: 'ore', amount: 1 }] },
        },
      ]
      input.recipes = {}
      input.edges = [
        { id: 'deliver', source: 's', sourceHandle: 's', target: 't', targetHandle: 't' },
        { id: 'spill', source: 's', sourceHandle: 's', target: 'w', targetHandle: 'w' },
      ]
      const configuration = fixtureValue(input.configuration)
      const sourcePolicy = fixtureValue(configuration.ports[source])
      sourcePolicy.boundary = { kind: 'source', capacity: sourceCapacity }
      fixtureValue(configuration.ports[delivery]).boundary = {
        kind: 'delivery',
        mode: 'exact',
        amount: delivered,
        capacity: null,
      }
      configuration.ports[spill] = {
        scopeId: 'document',
        busId: 'default',
        semantics: { kind: 'flow' },
        boundary: { kind: 'spill', capacity: spillCapacity },
      }

      const { nets, request, provenance } = compileNetwork(input)
      expect(nets).toHaveLength(1)
      const net = fixtureValue(nets[0])
      expect(net).toMatchObject({ resourceId: 'item:ore', semantics: 'flow' })
      expect([...net.ports].sort()).toStrictEqual([source, delivery, spill])
      const { variables, equalities, inequalities } = request
      const portKeys = provenance.variables.map(origin => fixtureValue(origin.portKeys[0]))
      expect(variables).toHaveLength(3)
      expect(
        Object.fromEntries(
          variables.map(({ lower, upper }, col) => [portKeys[col], [lower, upper]]),
        ),
      ).toStrictEqual({
        [source]: [0, sourceCapacity],
        [delivery]: [delivered, delivered],
        [spill]: [0, spillCapacity],
      })
      expect(equalities.row_ids).toHaveLength(1)
      expect(provenance.rows[fixtureValue(equalities.row_ids[0])]).toMatchObject({
        kind: 'conservation',
        netId: net.id,
      })
      expect(equalities.rhs).toStrictEqual([0])
      expect(inequalities).toStrictEqual({ row_ids: [], rhs: [], entries: [] })
      expect(equalities.entries).toHaveLength(3)
      expect(
        Object.fromEntries(
          equalities.entries.map(({ row, col, value }) => [portKeys[col], { row, value }]),
        ),
      ).toStrictEqual({
        [source]: { row: 0, value: 1 },
        [delivery]: { row: 0, value: -1 },
        [spill]: { row: 0, value: -1 },
      })
      const witness = { [source]: supplied, [delivery]: delivered, [spill]: spilled }
      const activity = equalities.entries.reduce(
        (sum, { col, value }) => sum + value * fixtureValue(witness[fixtureValue(portKeys[col])]),
        0,
      )
      expect(activity).toBe(0)
    }),
    { seed: 19_409, numRuns: 120 },
  )
})
