import { fixtureValue } from '../../../fixtures/assertions'
import { endpointNode } from '../../../fixtures/graphNodes'
import { expect, it } from 'vitest'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import {
  capturePlanningBaseline,
  planningConflict,
  preparePlanningCommit,
  type PlanningInputs,
} from './planningDraft'
import { portKey } from '@/common/utils/portAddress'

const machinePort = portKey('machine', 'ore')
const sourcePort = portKey('source', 'out')
/**
 * Build an editable graph fixture with a machine and its planning inputs.
 * @returns Fresh graph inputs, unit environment, and planning configuration.
 */
const inputs = (): PlanningInputs => ({
  nodes: [
    {
      id: 'machine',
      type: 'recipeNode' as const,
      position: { x: 20, y: 10 },
      data: { label: 'Machine' },
    },
    {
      id: 'source',
      type: 'sourceNode' as const,
      position: { x: -20, y: 10 },
      data: { ports: [{ portId: 'out', category: 'item', id: 'ore', amount: 3 }] },
    },
  ],
  edges: [
    { id: 'wire', source: 'source', sourceHandle: 'out', target: 'machine', targetHandle: 'ore' },
  ],
  recipes: {
    machine: {
      recipe_id: 'recipe',
      machine_name: 'Machine',
      system: 'custom',
      recipe_type_id: 'custom_generic',
      recipe_type_parameters: {},
      duration_seconds: 2,
      inputs: [{ portId: 'ore', category: 'item', id: 'ore', amount: 1 }],
      outputs: [],
      metadata: {},
    },
  },
  environment: structuredClone(DEFAULT_UNIT_SNAPSHOT),
  configuration: {
    version: 1,
    machines: { machine: { installed: null, operatingUpper: 4 } },
    ports: {
      [machinePort]: { scopeId: 'document', busId: 'default', semantics: { kind: 'flow' } },
      [sourcePort]: {
        scopeId: 'document',
        busId: 'default',
        semantics: { kind: 'flow' },
        boundary: { kind: 'source', capacity: 3 },
      },
    },
  },
})

it('merges only focused machine and port edits while preserving concurrent changes elsewhere', () => {
  const current = inputs()
  const baseline = capturePlanningBaseline(current, 'machine')
  const draft = structuredClone(current.configuration)
  fixtureValue(draft.machines.machine).operatingUpper = 7
  Reflect.deleteProperty(draft.ports, machinePort)
  fixtureValue(current.configuration.ports[sourcePort]).boundary = { kind: 'source', capacity: 9 }
  current.configuration.minimizeMachines = { priority: 3, scale: 1, weight: 2 }
  current.configuration.machines.another = { installed: 5, operatingUpper: null }
  const before = structuredClone(current)
  const result = preparePlanningCommit(baseline, draft, current)
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error('Expected valid merge')
  expect(fixtureValue(result.configuration.machines.machine).operatingUpper).toBe(7)
  expect(result.configuration.ports[machinePort]).toBeUndefined()
  expect(fixtureValue(result.configuration.ports[sourcePort]).boundary).toEqual({
    kind: 'source',
    capacity: 9,
  })
  expect(result.configuration.minimizeMachines).toEqual(current.configuration.minimizeMachines)
  expect(fixtureValue(result.configuration.machines.another).installed).toBe(5)
  expect(current).toEqual(before)
})

it('ignores view changes and results but rejects edits to the focused recipe, policy, connections or environment', () => {
  const current = inputs()
  const baseline = capturePlanningBaseline(current, 'machine')
  current.nodes[0] = {
    ...fixtureValue(current.nodes[0]),
    type: 'recipeNode',
    selected: true,
    position: { x: 900, y: 800 },
    width: 450,
    data: { operating_equivalent: 2, planned_installed: 2 },
  }
  fixtureValue(current.edges[0]).selected = true
  expect(planningConflict(baseline, current)).toBeNull()
  const cases: ((value: PlanningInputs) => void)[] = [
    value => {
      fixtureValue(value.recipes.machine).duration_seconds = 3
    },
    value => {
      fixtureValue(value.configuration.machines.machine).installed = 4
    },
    value => {
      fixtureValue(value.configuration.ports[machinePort]).busId = 'other'
    },
    value => {
      value.environment.ticksPerSecond += 1
    },
    value => {
      value.edges = []
    },
  ]
  for (const change of cases) {
    const changed = structuredClone(current)
    change(changed)
    expect(preparePlanningCommit(baseline, baseline.inputs.configuration, changed)).toEqual({
      ok: false,
      reason: 'conflict',
    })
  }
})

it('rejects endpoint edits and missing objects instead of applying settings to stale identities', () => {
  const current = inputs()
  const baseline = capturePlanningBaseline(current, 'source')
  fixtureValue(endpointNode(current.nodes[1]).data.ports[0]).amount = 4
  expect(planningConflict(baseline, current)).toBe('conflict')
  current.nodes = current.nodes.filter(node => node.id !== 'source')
  expect(preparePlanningCommit(baseline, baseline.inputs.configuration, current)).toEqual({
    ok: false,
    reason: 'missing',
  })
})

it('prevents a whole-document draft from overwriting any concurrent configuration edit', () => {
  const current = inputs()
  const baseline = capturePlanningBaseline(current)
  fixtureValue(current.configuration.ports[sourcePort]).boundary = {
    kind: 'source',
    capacity: null,
  }
  expect(preparePlanningCommit(baseline, baseline.inputs.configuration, current)).toEqual({
    ok: false,
    reason: 'conflict',
  })
})

it('validates a merged draft before mutation and refreshes a reusable baseline after success', () => {
  const current = inputs()
  const baseline = capturePlanningBaseline(current, 'machine')
  const draft = structuredClone(current.configuration)
  fixtureValue(draft.machines.machine).installed = 2.5
  const invalid = preparePlanningCommit(baseline, draft, current)
  expect(invalid.ok).toBe(false)
  if (invalid.ok) throw new Error('Expected invalid installation')
  expect(invalid.reason).toBe('invalid')
  expect(fixtureValue(current.configuration.machines.machine).installed).toBeNull()
  fixtureValue(draft.machines.machine).installed = 3
  const prepared = preparePlanningCommit(baseline, draft, current)
  if (!prepared.ok) throw new Error('Expected valid installation')
  current.configuration = prepared.configuration
  const nextBaseline = capturePlanningBaseline(current, 'machine')
  expect(planningConflict(nextBaseline, current)).toBeNull()
  expect(fixtureValue(nextBaseline.inputs.configuration.machines.machine).installed).toBe(3)
})
