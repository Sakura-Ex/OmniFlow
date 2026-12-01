import { fixtureValue } from '../../../fixtures/assertions'
import { endpointNode } from '../../../fixtures/graphNodes'
import { expect, it } from 'vitest'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import type { EndpointPort } from '@/common/types/recipe'
import { emptyNetworkConfiguration, type Boundary } from './networkConfig'
import { portKey } from '@/common/utils/portAddress'
import {
  captureEndpointModeBatch,
  prepareEndpointModeBatch,
  type EndpointModeBatchInput,
} from './batchEndpointModes'
import { changeEndpointBoundaryMode, type EndpointMode } from './endpointBoundary'

/** Construct explicit selection without accessing document stores.
 * @param nodes - Selected and unrelated graph objects.
 * @returns Independent unit and network inputs.
 */
function input(nodes: Node[]): EndpointModeBatchInput {
  return {
    nodes,
    edges: [{ id: 'edge', source: 's', target: 't', selected: true }],
    configuration: emptyNetworkConfiguration(),
    environment: structuredClone(DEFAULT_UNIT_SNAPSHOT),
    registry: {
      categories: {
        item: {
          id: 'item',
          base_unit: '个',
          displayName: 'Items',
          themeColor: 'gray',
          preferred_time_base: 'rate_per_sec',
        },
      },
      overrides: {},
      entries: {},
    },
  }
}
/**
 * Create an ore port with the selected identity and quantity.
 * @param portId - Stable identity of the endpoint port.
 * @param amount - Declared ore quantity in the port's input units.
 * @returns Ore port used by the endpoint fixture.
 */
const port = (portId = 'p', amount = 3): EndpointPort => ({
  portId,
  category: 'item',
  id: 'ore',
  amount,
})
/**
 * Construct a selected node of the requested role.
 * @param id - Canvas node instance ID.
 * @param type - Node role that determines the fixture's data shape.
 * @param ports - Port definitions for source and target nodes.
 * @returns A selected canvas node of the requested role.
 */
const node = (
  id: string,
  type: 'sourceNode' | 'targetNode' | 'recipeNode' = 'sourceNode',
  ports = [port()],
): Node => {
  const view = { id, position: { x: 0, y: 0 }, selected: true }
  if (type === 'recipeNode') return { ...view, type, data: {} }
  if (type === 'sourceNode') return { ...view, type, data: { ports } }
  return { ...view, type, data: { ports } }
}
/** Install an explicit flow assumption for a selected test port.
 * @param value - Independent graph inputs.
 * @param id - Node identity.
 * @param boundary - Existing assumption under review.
 * @param portId - Node-local persistent port identity.
 */
function boundary(value: EndpointModeBatchInput, id: string, boundary: Boundary, portId = 'p') {
  value.configuration.ports[portKey(id, portId)] = {
    scopeId: 'scope',
    busId: 'bus',
    semantics: { kind: 'flow' },
    boundary,
  }
}

it.each(['id', 'category'] as const)(
  'checks runtime port %s only for the requested role',
  field => {
    const malformed = port()
    Object.assign(malformed, { [field]: 42 })
    const current = input([node('t', 'targetNode', [malformed]), node('s')])
    const reviewed = captureEndpointModeBatch(current, 'limited')
    expect(reviewed.skipped).toEqual([{ nodeId: 't', reason: 'role' }])
    expect(reviewed.targets.map(target => target.nodeId)).toEqual(['s'])
    expect(() => captureEndpointModeBatch(current, 'demand')).toThrow(
      'Invalid endpoint resource or amount',
    )
  },
)

it('reviews mixed selections by role and skips entire advanced or empty endpoints', () => {
  const value = input([
    node('s'),
    node('t', 'targetNode'),
    node('r', 'recipeNode'),
    node('empty', 'sourceNode', []),
    node('advanced', 'sourceNode', [port(), port('q')]),
  ])
  value.configuration.ports[portKey('advanced', 'q')] = {
    scopeId: 'document',
    busId: 'default',
    semantics: { kind: 'capacity', available: 3 },
  }
  const preview = captureEndpointModeBatch(value, 'limited')
  expect(preview.targets.map(target => target.nodeId)).toEqual(['s'])
  expect(preview.skipped).toEqual([
    { nodeId: 't', reason: 'role' },
    { nodeId: 'r', reason: 'notEndpoint' },
    { nodeId: 'empty', reason: 'empty' },
    { nodeId: 'advanced', reason: 'nonFlow' },
  ])
  expect(preview.selectedEdgeIds).toEqual(['edge'])
  expect(captureEndpointModeBatch(value, 'spill').targets.map(target => target.nodeId)).toEqual([
    't',
  ])
})

it('retains each finite source quantity, supply cost and all unrelated configuration', () => {
  const value = input([
    node('s', 'sourceNode', [port('p', 99), port('q', 98)]),
    { ...node('other'), selected: false },
  ])
  const cost = { priority: 2, weight: 3, scale: 4 }
  boundary(value, 's', { kind: 'source', capacity: 0.25, cost })
  boundary(value, 's', { kind: 'source', capacity: 7 }, 'q')
  boundary(value, 'other', { kind: 'source', capacity: 21 })
  value.configuration.machines.machine = { installed: 4, operatingUpper: 2 }
  const before = structuredClone(value)
  const noOp = prepareEndpointModeBatch(
    captureEndpointModeBatch(value, 'limited'),
    'limited',
    value,
  )
  expect(noOp).toEqual({ ok: true, changed: false, configuration: value.configuration })
  if (noOp.ok) expect(noOp.configuration).toBe(value.configuration)
  const result = prepareEndpointModeBatch(
    captureEndpointModeBatch(value, 'unlimited'),
    'unlimited',
    value,
  )
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.configuration.ports[portKey('s', 'p')]).toMatchObject({
    scopeId: 'scope',
    busId: 'bus',
    boundary: { kind: 'source', capacity: null, cost },
  })
  expect(result.configuration.ports[portKey('other', 'p')]).toEqual(
    value.configuration.ports[portKey('other', 'p')],
  )
  expect(result.configuration.machines).toEqual(value.configuration.machines)
  expect(value).toEqual(before)
})

it('changes target mode while retaining distinct canonical demands and receive caps', () => {
  const value = input([node('a', 'targetNode'), node('b', 'targetNode')])
  boundary(value, 'a', { kind: 'delivery', mode: 'at_least', amount: 1.25, capacity: 9 })
  boundary(value, 'b', { kind: 'delivery', mode: 'at_least', amount: 17, capacity: null })
  const result = prepareEndpointModeBatch(captureEndpointModeBatch(value, 'exact'), 'exact', value)
  if (!result.ok) throw new Error(result.message)
  expect(fixtureValue(result.configuration.ports[portKey('a', 'p')]).boundary).toEqual({
    kind: 'delivery',
    mode: 'exact',
    amount: 1.25,
    capacity: 9,
  })
  expect(fixtureValue(result.configuration.ports[portKey('b', 'p')]).boundary).toEqual({
    kind: 'delivery',
    mode: 'exact',
    amount: 17,
    capacity: null,
  })
})

it('matches direct mode changes without retaining quantities after leaving numeric modes', () => {
  const value = input([node('a', 'targetNode', [port('p', 1000)])])
  let direct: Boundary = { kind: 'delivery', mode: 'at_least', amount: 2, capacity: null }
  boundary(value, 'a', direct)
  for (const mode of ['spill', 'exact'] satisfies EndpointMode[]) {
    direct = changeEndpointBoundaryMode(direct, mode, 1000)
    const result = prepareEndpointModeBatch(captureEndpointModeBatch(value, mode), mode, value)
    if (!result.ok) throw new Error(result.message)
    value.configuration = result.configuration
    expect(fixtureValue(value.configuration.ports[portKey('a', 'p')]).boundary).toEqual(direct)
  }
  expect(direct).toMatchObject({ kind: 'delivery', mode: 'exact', amount: 1000 })
})

it('preserves existing spill caps and costs when a mixed batch changes other target modes', () => {
  const value = input([node('spill', 'targetNode'), node('demand', 'targetNode')])
  const existing: Boundary = {
    kind: 'spill',
    capacity: 4,
    cost: { priority: 3, weight: 2, scale: 1 },
  }
  boundary(value, 'spill', existing)
  boundary(value, 'demand', { kind: 'delivery', mode: 'at_least', amount: 5, capacity: null })
  const result = prepareEndpointModeBatch(captureEndpointModeBatch(value, 'spill'), 'spill', value)
  if (!result.ok) throw new Error(result.message)
  expect(fixtureValue(result.configuration.ports[portKey('spill', 'p')]).boundary).toEqual(existing)
  expect(fixtureValue(result.configuration.ports[portKey('demand', 'p')]).boundary).toEqual({
    kind: 'spill',
    capacity: null,
  })
  value.configuration = result.configuration
  expect(
    prepareEndpointModeBatch(captureEndpointModeBatch(value, 'spill'), 'spill', value),
  ).toEqual({ ok: true, changed: false, configuration: value.configuration })
})

it('resolves explicit and registry default units from supplied inputs, never global stores', () => {
  const grams = { ...port(), category: 'mass', id: 'dust', amount: 0.5 }
  const value = input([
    node('override', 'sourceNode', [grams]),
    node('explicit', 'sourceNode', [
      { ...grams, amount: 2, unit: [{ baseUnitId: 'g', exponent: 1 }] },
    ]),
  ])
  value.registry.overrides['mass:dust'] = { unit_override: 'kg' }
  const preview = captureEndpointModeBatch(value, 'limited')
  expect(preview.targets.map(target => target.boundaries.p)).toEqual([
    { kind: 'source', capacity: 500 },
    { kind: 'source', capacity: 2 },
  ])
})

it('rejects changed selected resource inputs, policies, selection or units before creating updates', () => {
  const value = input([node('s')]),
    preview = captureEndpointModeBatch(value, 'limited')
  for (const mutate of [
    (next: EndpointModeBatchInput) => {
      fixtureValue(endpointNode(next.nodes[0]).data.ports[0]).amount = 8
    },
    (next: EndpointModeBatchInput) => {
      fixtureValue(next.nodes[0]).selected = false
    },
    (next: EndpointModeBatchInput) => {
      fixtureValue(next.edges[0]).selected = false
    },
    (next: EndpointModeBatchInput) => {
      next.environment.ticksPerSecond = 60
    },
    (next: EndpointModeBatchInput) => {
      boundary(next, 's', { kind: 'source', capacity: 99 })
    },
  ]) {
    const next = structuredClone(value)
    mutate(next)
    expect(prepareEndpointModeBatch(preview, 'limited', next)).toMatchObject({
      ok: false,
      reason: 'stale',
    })
  }
})

it('accepts position and display-only changes and retains unrelated new policies', () => {
  const value = input([node('s')]),
    preview = captureEndpointModeBatch(value, 'limited')
  fixtureValue(value.nodes[0]).position.x = 200
  fixtureValue(value.nodes[0]).data.actual_amounts = { p: 400 }
  value.registry.entries['item:ore'] = { fullId: 'item:ore', displayName: 'Renamed ore' }
  fixtureValue(value.registry.categories.item).themeColor = 'blue'
  value.registry.overrides['item:unrelated'] = { unit_override: 'kg' }
  value.registry.categories.mass = {
    id: 'mass',
    base_unit: 'g',
    displayName: 'Mass',
    themeColor: 'red',
    preferred_time_base: 'rate_per_sec',
  }
  boundary(value, 'unrelated', { kind: 'source', capacity: 12 })
  const result = prepareEndpointModeBatch(preview, 'limited', value)
  expect(result.ok).toBe(true)
  if (result.ok)
    expect(fixtureValue(result.configuration.ports[portKey('unrelated', 'p')]).boundary).toEqual({
      kind: 'source',
      capacity: 12,
    })
  expect(fixtureValue(preview.targets[0]).boundaries.p).toEqual({ kind: 'source', capacity: 3 })
})

it('ignores invalid ports on endpoints of the other role while retaining the role selection baseline', () => {
  const value = input([node('s'), node('t', 'targetNode', [port(), port()])])
  const preview = captureEndpointModeBatch(value, 'limited')
  expect(preview.skipped).toEqual([{ nodeId: 't', reason: 'role' }])
  endpointNode(value.nodes[1]).data.ports = [{ ...port(), amount: NaN }]
  expect(prepareEndpointModeBatch(preview, 'limited', value)).toMatchObject({
    ok: true,
    changed: true,
  })
  fixtureValue(value.nodes[1]).type = 'sourceNode'
  expect(prepareEndpointModeBatch(preview, 'limited', value)).toMatchObject({ ok: false })
})

it('checks only used unit defaults and follows the endpoint normalizer for missing defaults', () => {
  const value = input([node('s')]),
    preview = captureEndpointModeBatch(value, 'limited')
  value.registry.overrides['item:ore'] = { unit_override: 'kg' }
  expect(prepareEndpointModeBatch(preview, 'limited', value)).toMatchObject({
    ok: false,
    reason: 'stale',
  })
  const explicit = input([
    node('s', 'sourceNode', [{ ...port(), unit: [{ baseUnitId: 'item', exponent: 1 }] }]),
  ])
  const explicitPreview = captureEndpointModeBatch(explicit, 'limited')
  explicit.registry.overrides['item:ore'] = { unit_override: 'kg' }
  expect(prepareEndpointModeBatch(explicitPreview, 'limited', explicit)).toMatchObject({ ok: true })
  delete value.registry.overrides['item:ore']
  delete value.registry.categories.item
  expect(() => captureEndpointModeBatch(value, 'limited')).toThrow()
})

it('refuses duplicate identities and invalid resource quantities without partial writes', () => {
  for (const nodes of [
    [node('s'), node('s')],
    [node('s', 'sourceNode', [port(), port()])],
    [node('s'), node('bad', 'sourceNode', [port('p', NaN)])],
  ]) {
    const value = input(nodes),
      before = structuredClone(value)
    expect(() => captureEndpointModeBatch(value, 'limited')).toThrow()
    expect(value).toEqual(before)
  }
})

it('refuses a mode different from its reviewed scope and refuses a zero-target batch', () => {
  const value = input([node('s')])
  expect(
    prepareEndpointModeBatch(captureEndpointModeBatch(value, 'limited'), 'unlimited', value),
  ).toMatchObject({ ok: false, reason: 'stale' })
  const preview = captureEndpointModeBatch(value, 'spill')
  expect(prepareEndpointModeBatch(preview, 'spill', value)).toMatchObject({
    ok: false,
    reason: 'invalid',
  })
})
