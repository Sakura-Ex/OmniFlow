import { expect, it } from 'vitest'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { fixtureValue } from '../../../fixtures/assertions'
import { portKey } from '@/common/utils/portAddress'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { groupPlanningPorts, planningEditorView } from './planningEditorView'

/** Build complete editor inputs from the compiler fixture.
 * @returns A graph with explicit unit and configuration owners.
 */
function inputs() {
  const graph = compilerFixture()
  return {
    ...graph,
    configuration: fixtureValue(graph.configuration),
    environment: graph.environment ?? DEFAULT_UNIT_SNAPSHOT,
  }
}

it('filters registered names case-insensitively while preserving owners and draft objectives', () => {
  const graph = inputs()
  const entries = { 'item:ore': { fullId: 'item:ore', displayName: 'Copper' } }
  const stale = portKey('old', 'port')
  const draft = {
    ...graph.configuration.ports,
    [portKey('r', 'in')]: {
      scopeId: 'site',
      busId: 'bus',
      semantics: { kind: 'flow' as const },
      boundary: { kind: 'spill' as const, capacity: null },
    },
    [stale]: fixtureValue(graph.configuration.ports[portKey('s', 's')]),
  }
  const view = planningEditorView(graph, undefined, '  COPpER ', entries, draft)
  expect(view.filteredPorts.map(port => port.nodeId)).toEqual(['r', 's'])
  expect(view.optimizationPorts).toEqual(view.filteredPorts)
  expect(view.machineNodes.map(node => node.id)).toEqual(['r'])
  expect(view.obsoletePortKeys).toEqual([stale])
  expect(view.nodeName('r')).toBe('test')
  expect(view.nodeName('missing')).toBe('missing')
  const focused = planningEditorView(graph, 'r', 'plate', entries, draft)
  expect(focused.filteredPorts.map(port => port.portId)).toEqual(['out'])
  expect(focused.optimizationPorts).toEqual([])
  expect(focused.obsoletePortKeys).toEqual([])
})

it('returns a port resolution error for broken graph input and isolates a healthy focused node', () => {
  const graph = { ...inputs(), recipes: {} }
  const all = planningEditorView(graph, undefined, '', {}, {})
  expect(all.portError).toContain('Missing recipe: r')
  expect(all.filteredPorts).toEqual([])
  const source = planningEditorView(graph, 's', '', {}, {})
  expect(source.portError).toBeNull()
  expect(source.filteredPorts.map(port => port.nodeId)).toEqual(['s'])
})

it('keeps order within each category and places unregistered categories before registered ones', () => {
  const graph = inputs()
  const { filteredPorts } = planningEditorView(graph, undefined, '', {}, {})
  const first = fixtureValue(filteredPorts[0])
  const fluid = { ...first, port: { ...first.port, category: 'fluid' } }
  const unknown = { ...first, port: { ...first.port, category: 'custom' } }
  expect(groupPlanningPorts([first, fluid, unknown, first], ['fluid', 'item'])).toEqual([
    ['custom', [unknown]],
    ['fluid', [fluid]],
    ['item', [first, first]],
  ])
})
