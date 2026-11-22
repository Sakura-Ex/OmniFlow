import { assert, describe, expect, it } from 'vitest'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import {
  captureMachineLimitBatch,
  prepareMachineLimitBatch,
  type MachineLimitBatchInput,
} from './batchMachineLimits'
import { machinePolicyWithOperatingUpper, updateMachineOperatingUpper } from './machineLimits'

/**
 * Build a compiler fixture with selectable machine nodes.
 * @returns Compiler input with two selected recipe machines.
 */
const input = (): MachineLimitBatchInput => {
  const fixture = compilerFixture()
  return {
    nodes: [
      ...fixture.nodes.map(node => ({ ...node, selected: node.id === 'r' })),
      { id: 'second', type: 'recipeNode', selected: true, position: { x: 100, y: 200 }, data: {} },
    ],
    edges: fixture.edges,
    recipes: {
      ...fixture.recipes,
      second: { ...structuredClone(fixture.recipes.r), machine_name: 'Second machine' },
    },
    configuration: fixture.configuration!,
  }
}

describe('batch operating upper bounds', () => {
  it('treats omitted and normalized automatic installation modes as the same baseline', () => {
    const current = input()
    delete current.recipes.r.mode
    const preview = captureMachineLimitBatch(current)
    current.recipes.r.mode = 'auto'
    expect(prepareMachineLimitBatch(preview, 3, current)).toMatchObject({ ok: true, changed: true })
  })

  it('previews common, mixed and empty operation settings with skipped objects separately', () => {
    const current = input()
    current.nodes[1].selected = true
    current.edges[0].selected = true
    current.recipes.r.mode = 'limit'
    current.recipes.r.manual_machines = 3
    const common = captureMachineLimitBatch(current)
    expect(common.targets.map(target => [target.nodeId, target.name])).toEqual([
      ['r', 'test'],
      ['second', 'Second machine'],
    ])
    expect(common.operatingUpper).toEqual({ kind: 'common', value: null })
    expect(common.targets[0].limits).toMatchObject({
      installed: 3,
      operatingUpper: null,
      effectiveUpper: 3,
    })
    expect(common.skippedNodeIds).toEqual(['s'])
    expect(common.selectedEdgeIds).toEqual(['a'])
    current.configuration.machines.r = { installed: 3, operatingUpper: 0 }
    expect(captureMachineLimitBatch(current).operatingUpper).toEqual({ kind: 'mixed' })
    current.configuration.machines.second = { installed: null, operatingUpper: 0 }
    expect(captureMachineLimitBatch(current).operatingUpper).toEqual({ kind: 'common', value: 0 })
    current.nodes.forEach(node => {
      node.selected = node.type !== 'recipeNode'
    })
    const empty = captureMachineLimitBatch(current)
    expect(empty.operatingUpper).toEqual({ kind: 'empty' })
    expect(prepareMachineLimitBatch(empty, 1, current)).toMatchObject({
      ok: false,
      reason: 'invalid',
    })
  })

  it.each([0, 2.5, null])(
    'sets %s while preserving fixed installation, explicit null and known/unknown inventory',
    value => {
      const current = input()
      current.configuration.machines.r = { installed: null, operatingUpper: 1, existing: 0 }
      current.recipes.r.mode = 'limit'
      current.recipes.r.manual_machines = 99
      current.recipes.second.mode = 'limit'
      current.recipes.second.manual_machines = 6
      const before = structuredClone(current),
        preview = captureMachineLimitBatch(current)
      const result = prepareMachineLimitBatch(preview, value, current)
      if (!result.ok) throw new Error(result.message)
      expect(result.changed).toBe(true)
      expect(result.configuration.machines.r).toEqual({
        installed: null,
        existing: 0,
        operatingUpper: value,
      })
      // Setting null is already the second machine's state, so do not create an override.
      expect(result.configuration.machines.second).toEqual(
        value === null ? undefined : { installed: 6, operatingUpper: value },
      )
      expect(result.configuration.ports).toEqual(current.configuration.ports)
      expect(result.configuration.minimizeMachines).toEqual(current.configuration.minimizeMachines)
      expect(current).toEqual(before)
    },
  )

  it('preserves fixed/existing counts for existing policies and only changes the selected machines', () => {
    const current = input()
    current.nodes.find(node => node.id === 'second')!.selected = false
    current.configuration.machines.r = { installed: 4, existing: 2, operatingUpper: 1 }
    current.configuration.machines.second = { installed: 9, existing: 0, operatingUpper: 7 }
    const result = prepareMachineLimitBatch(captureMachineLimitBatch(current), 12, current)
    if (!result.ok) throw new Error(result.message)
    expect(result.configuration.machines.r).toEqual({
      installed: 4,
      existing: 2,
      operatingUpper: 12,
    })
    expect(result.configuration.machines.second).toEqual(current.configuration.machines.second)
    expect(
      machinePolicyWithOperatingUpper('r', current.recipes.r, current.configuration.machines.r, 12),
    ).toEqual(result.configuration.machines.r)
  })

  it('keeps true no-ops unchanged, including absent unlimited policies and explicit zero', () => {
    const current = input()
    let result = prepareMachineLimitBatch(captureMachineLimitBatch(current), null, current)
    expect(result).toEqual({ ok: true, configuration: current.configuration, changed: false })
    if (result.ok) expect(result.configuration).toBe(current.configuration)
    expect(current.configuration.machines).toEqual({})
    for (const id of ['r', 'second'])
      current.configuration.machines[id] = { installed: null, operatingUpper: 0 }
    result = prepareMachineLimitBatch(captureMachineLimitBatch(current), 0, current)
    expect(result).toEqual({ ok: true, configuration: current.configuration, changed: false })
    if (result.ok) expect(result.configuration).toBe(current.configuration)
  })

  it('shares single-edit policy updates and no-ops without releasing inherited installation limits', () => {
    const current = input()
    current.recipes.r.mode = 'limit'
    current.recipes.r.manual_machines = 4
    expect(updateMachineOperatingUpper(current.configuration, 'r', current.recipes.r, null)).toBe(
      current.configuration,
    )
    const single = updateMachineOperatingUpper(current.configuration, 'r', current.recipes.r, 0)
    expect(single.machines.r).toEqual({ installed: 4, operatingUpper: 0 })
    current.nodes.find(node => node.id === 'second')!.selected = false
    const batch = prepareMachineLimitBatch(captureMachineLimitBatch(current), 0, current)
    if (!batch.ok) throw new Error(batch.message)
    expect(batch.configuration).toEqual(single)
    expect(updateMachineOperatingUpper(single, 'r', current.recipes.r, 0)).toBe(single)
    expect(() => updateMachineOperatingUpper(single, 'r', current.recipes.r, -1)).toThrow()
  })

  it.each([-1, NaN, Infinity, -Infinity])(
    'rejects invalid value %s without modifying any input',
    value => {
      const current = input(),
        before = structuredClone(current)
      expect(
        prepareMachineLimitBatch(captureMachineLimitBatch(current), value, current),
      ).toMatchObject({ ok: false, reason: 'invalid' })
      expect(current).toEqual(before)
    },
  )

  it('fails the entire preview for missing recipes or invalid selected policy/installation settings', () => {
    const missing = input()
    delete missing.recipes.second
    expect(() => captureMachineLimitBatch(missing)).toThrow('Missing selected recipe')
    const badPolicy = input()
    badPolicy.configuration.machines.second = { installed: 2, operatingUpper: -1 }
    expect(() => captureMachineLimitBatch(badPolicy)).toThrow()
    for (const count of [undefined, -1, 1.5, Infinity]) {
      const badRecipe = input()
      badRecipe.recipes.second.mode = 'limit'
      badRecipe.recipes.second.manual_machines = count
      expect(() => captureMachineLimitBatch(badRecipe)).toThrow()
    }
  })

  it('requires an own recipe and rejects an unknown installation mode before applying a batch', () => {
    const current = input()
    const preview = captureMachineLimitBatch(current)
    const { second, ...remaining } = current.recipes
    assert.isDefined(second)
    Object.setPrototypeOf(remaining, { second })
    current.recipes = remaining
    expect(() => captureMachineLimitBatch(current)).toThrow('Missing selected recipe: second')
    current.recipes = { ...remaining, second }
    Object.assign(second, { mode: 'unknown' })
    expect(prepareMachineLimitBatch(preview, 1, current)).toEqual({
      ok: false,
      reason: 'stale',
      message: 'Error: Invalid machine mode: second',
    })
  })

  it.each([
    'selection',
    'edge selection',
    'node type',
    'missing recipe',
    'operating bound',
    'installation',
    'inventory',
    'recipe installation',
  ] as const)('rejects stale %s after draft resolution', change => {
    const current = input()
    current.configuration.machines.r = { installed: 4, existing: 1, operatingUpper: 2 }
    const preview = captureMachineLimitBatch(current)
    if (change === 'selection') current.nodes[0].selected = false
    if (change === 'edge selection') current.edges[0].selected = true
    if (change === 'node type') current.nodes[0].type = 'targetNode'
    if (change === 'missing recipe') delete current.recipes.r
    if (change === 'operating bound') current.configuration.machines.r.operatingUpper = 3
    if (change === 'installation') current.configuration.machines.r.installed = 8
    if (change === 'inventory') current.configuration.machines.r.existing = 0
    if (change === 'recipe installation') {
      current.recipes.r.mode = 'limit'
      current.recipes.r.manual_machines = 2
    }
    const before = structuredClone(current)
    expect(prepareMachineLimitBatch(preview, 7, current)).toMatchObject({
      ok: false,
      reason: 'stale',
    })
    expect(current).toEqual(before)
  })

  it('accepts unrelated edits and retains fresh policies without requiring a feasible graph', () => {
    const current = input(),
      preview = captureMachineLimitBatch(current)
    current.nodes[0].position = { x: 999, y: 321 }
    current.recipes.r.machine_name = 'Saved draft name'
    current.recipes.r.inputs = []
    current.edges = [] // Unselected connectivity changes do not change the reviewed machine field.
    current.configuration.minimizeMachines = { priority: 20, weight: 2, scale: 3 }
    const [address] = Object.keys(current.configuration.ports)
    if (address === undefined) throw new Error('Expected a configured port address')
    const port = current.configuration.ports[address]
    if (port === undefined) throw new Error(`Expected configured port ${address}`)
    port.boundary = { kind: 'source', capacity: 123 }
    const result = prepareMachineLimitBatch(preview, 1, current)
    if (!result.ok) throw new Error(result.message)
    expect(result.configuration.minimizeMachines).toEqual(current.configuration.minimizeMachines)
    expect(result.configuration.ports).toEqual(current.configuration.ports)
    expect(
      Object.values(result.configuration.machines).map(policy => policy.operatingUpper),
    ).toEqual([1, 1])
  })
})
