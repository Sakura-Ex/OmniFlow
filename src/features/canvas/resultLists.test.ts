import { fixtureValue } from '../../../fixtures/assertions'
import { expect, it } from 'vitest'
import type { CalculateResponse } from '@/common/types/api'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import type { ResultEvidence } from './resultEvidence'
import { installationSummary, deliverySummary } from './resultSummary'
import {
  machineResultList,
  resourceResultList,
  type ResultResourceListOptions,
} from './resultLists'

/**
 * Build result-owned resources and units for list projection.
 * @returns Independent result evidence for projecting a resource list.
 */
const evidence = (): ResultEvidence => ({
  environment: structuredClone(DEFAULT_UNIT_SNAPSHOT),
  recipes: {},
  resources: {},
  targets: [],
  netKinds: {},
})
/**
 * Build the default list filters with case-specific overrides.
 * @param overrides - List filters or sort settings to change for the case.
 * @returns The combined list options.
 */
const options = (
  overrides: Partial<ResultResourceListOptions> = {},
): ResultResourceListOptions => ({
  kind: 'flow',
  query: '',
  categoryId: '',
  sort: 'quantity',
  locale: 'en-US',
  ...overrides,
})

it.each(['Global_item', 'Net_item', 'Void_item', 'item'])(
  'filters qualified %s identities without interpreting routing prefixes',
  category => {
    const resourceId = `${category}:iron_ingot`
    const result = resourceResultList(
      { [resourceId]: 1 },
      evidence(),
      options({ categoryId: category, sort: 'name' }),
    )
    expect(result.matched).toBe(1)
    expect(result.groups[0]?.rows).toEqual([{ resourceId, name: 'iron_ingot', amount: 1 }])
  },
)

it('compares canonical g/kg and L/mL quantities without applying display scales twice', () => {
  const input = evidence()
  input.resources = {
    'item:kg': {
      name: 'A kilograms',
      unit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }],
      global: false,
    },
    'item:g': { name: 'B grams', unit: [{ baseUnitId: 'g', exponent: 1 }], global: false },
    'fluid:mL': {
      name: 'C millilitres',
      unit: [{ baseUnitId: 'L', prefixId: 'milli', exponent: 1 }],
      global: false,
    },
    'fluid:L': { name: 'D litres', unit: [{ baseUnitId: 'L', exponent: 1 }], global: false },
  }
  const values = { 'item:kg': 2000, 'item:g': 3000, 'fluid:mL': 0.004, 'fluid:L': 0.003 }
  const sorted = resourceResultList(values, input, options())
  expect(sorted.groups.map(group => group.rows.map(row => row.resourceId))).toEqual([
    ['item:g', 'item:kg'],
    ['fluid:mL', 'fluid:L'],
  ])
  expect(sorted.groups.map(group => group.unit)).toEqual(['kg/s', 'mL/s'])
  expect(
    fixtureValue(
      fixtureValue(resourceResultList({ ...values, 'item:kg': 4000 }, input, options()).groups[0])
        .rows[0],
    ).resourceId,
  ).toBe('item:kg')
  expect(fixtureValue(fixtureValue(sorted.groups[0]).rows[0]).amount).toBe(3000)
})

it('groups native W and J/s together while keeping other dimensions in name-first group order', () => {
  const input = evidence()
  input.resources = {
    'item:mass': { name: 'A mass', unit: [{ baseUnitId: 'g', exponent: 1 }], global: false },
    'energy:W': { name: 'B native power', unit: [{ baseUnitId: 'W', exponent: 1 }], global: false },
    'energy:Js': {
      name: 'C explicit power',
      unit: [
        { baseUnitId: 'J', exponent: 1 },
        { baseUnitId: 's', exponent: -1 },
      ],
      global: false,
    },
    'energy:J': { name: 'D energy flow', unit: [{ baseUnitId: 'J', exponent: 1 }], global: false },
  }
  const result = resourceResultList(
    { 'energy:W': 1e8, 'energy:Js': 2e8, 'energy:J': 3e8, 'item:mass': 1 },
    input,
    options(),
  )
  expect(result.groups.map(group => group.rows.map(row => row.resourceId))).toEqual([
    ['item:mass'],
    ['energy:J', 'energy:Js', 'energy:W'],
  ])
  expect(fixtureValue(result.groups[1]).unit).toBe('W')
  expect(fixtureValue(result.groups[0]).dimensionKey).not.toBe(
    fixtureValue(result.groups[1]).dimensionKey,
  )
})

it('uses separate occupancy dimensions and captured occupancy units rather than flow display units', () => {
  const input = evidence()
  input.resources['item:tool'] = {
    name: 'Tool',
    global: false,
    unit: [{ baseUnitId: 'W', exponent: 1 }],
    occupancyUnit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }],
  }
  input.resources['item:part'] = {
    name: 'Part',
    global: false,
    unit: [{ baseUnitId: 'item', exponent: 1 }],
  }
  const occupancy = resourceResultList(
    { 'item:tool': 2000, 'item:part': 3 },
    input,
    options({ kind: 'occupancy' }),
  )
  const flow = resourceResultList({ 'item:tool': 2000 }, input, options())
  expect(occupancy.groups.map(group => group.unit)).toEqual(['个', 'kg'])
  expect(fixtureValue(occupancy.groups[1]).dimensionKey).not.toBe(
    fixtureValue(flow.groups[0]).dimensionKey,
  )
  expect(fixtureValue(flow.groups[0]).unit).toBe('W')
})

it('puts unknown quantities or invalid units after comparable groups without treating them as zero', () => {
  const input = evidence()
  input.resources['item:bad-unit'] = {
    name: 'A broken',
    unit: [{ baseUnitId: 'absent', exponent: 1 }],
    global: false,
  }
  input.resources['item:nan'] = { name: 'B NaN', global: false }
  const values = {
    'item:bad-unit': 999,
    'item:nan': NaN,
    'item:negative': -1,
    'item:infinite': Infinity,
    'item:zero': 0,
    'item:small': 1e-15,
  }
  const result = resourceResultList(values, input, options())
  expect(fixtureValue(result.groups[0]).rows.map(row => row.resourceId)).toEqual([
    'item:small',
    'item:zero',
  ])
  expect(result.groups.at(-1)?.dimensionKey).toBeNull()
  expect(result.groups.at(-1)?.unit).toBeNull()
  expect(result.groups.at(-1)?.rows).toHaveLength(4)
  expect(
    Number.isNaN(
      fixtureValue(
        fixtureValue(result.groups.at(-1)).rows.find(row => row.resourceId === 'item:nan'),
      ).amount,
    ),
  ).toBe(true)
  const brokenEnvironment = { ...input, environment: { ...input.environment, ticksPerSecond: 0 } }
  expect(
    fixtureValue(resourceResultList({ 'item:a': 1 }, brokenEnvironment, options()).groups[0])
      .dimensionKey,
  ).toBeNull()
})

it('combines token search and exact category filters, with stable name/ID ordering and one name group', () => {
  const input = evidence()
  input.resources = {
    'item:mod:ore-10': { name: 'Rich ore', global: false },
    'item:mod:ore-2': { name: 'Rich ore', global: false },
    'fluid:mod:ore': { name: 'Rich ore', global: false },
  }
  const values = { 'item:mod:ore-10': 1, 'fluid:mod:ore': 999, 'item:mod:ore-2': 2 }
  const result = resourceResultList(
    values,
    input,
    options({ query: 'RICH mod:ore', categoryId: 'item', sort: 'name' }),
  )
  expect(result.total).toBe(3)
  expect(result.matched).toBe(2)
  expect(result.groups).toHaveLength(1)
  expect(fixtureValue(result.groups[0]).dimensionKey).toBeNull()
  expect(fixtureValue(result.groups[0]).unit).toBeNull()
  expect(fixtureValue(result.groups[0]).rows.map(row => row.resourceId)).toEqual([
    'item:mod:ore-2',
    'item:mod:ore-10',
  ])
  expect(resourceResultList(values, input, options({ query: 'Rich missing' })).groups).toEqual([])
  expect(resourceResultList(values, input, options({ categoryId: 'Item' })).matched).toBe(0)
  expect(resourceResultList(undefined, input, options())).toEqual({
    total: 0,
    matched: 0,
    groups: [],
  })
})

it('sorts machine installation counts independently of operation, puts unknown plans last and excludes endpoints', () => {
  const input = evidence()
  input.recipes = {
    a: { machine_name: 'Machine 10', system: 'gregtech' },
    b: { machine_name: 'Machine 2', system: 'custom' },
    c: { machine_name: 'A unknown', system: 'custom' },
    d: { machine_name: 'Zero machine', system: 'custom' },
  }
  const result: CalculateResponse = {
    status: 'success',
    node_results: {
      a: { planned_installed: 2, operating_equivalent: 99 },
      b: { planned_installed: 5, operating_equivalent: 0 },
      c: { operating_equivalent: 4 },
      d: { planned_installed: 0, operating_equivalent: 1000 },
      e: { planned_installed: NaN },
      f: { planned_installed: -1 },
      g: { planned_installed: 1.5 },
      endpoint: { actual_amounts: { p: 5 } },
    },
  }
  const sorted = machineResultList(result, input, { query: '', sort: 'planned', locale: 'en-US' })
  expect(sorted.total).toBe(7)
  expect(sorted.matched).toBe(7)
  expect(sorted.rows.slice(0, 3).map(row => row.id)).toEqual(['b', 'a', 'd'])
  expect(sorted.rows.slice(3).map(row => row.id)).toEqual(['c', 'e', 'f', 'g'])
  expect(
    machineResultList(result, input, {
      query: 'machine gregtech',
      sort: 'name',
      locale: 'en-US',
    }).rows.map(row => row.id),
  ).toEqual(['a'])
  expect(
    machineResultList(result, input, {
      query: 'unknown c',
      sort: 'name',
      locale: 'en-US',
    }).rows.map(row => row.id),
  ).toEqual(['c'])
  expect(
    machineResultList(result, input, { query: 'machine', sort: 'name', locale: 'en-US' }).rows.map(
      row => row.id,
    ),
  ).toEqual(['b', 'a', 'd'])
})

it('breaks same-name ties by identity and preserves inputs, captured labels and complete summary totals', () => {
  const input = evidence()
  input.recipes = {
    z: { machine_name: 'Same', system: 'old-system' },
    a: { machine_name: 'Same', system: 'old-system' },
  }
  input.resources['item:ore'] = { name: 'Captured ore', global: false }
  const result: CalculateResponse = {
    status: 'success',
    system_outputs: { 'item:ore': 5, 'fluid:water': 10 },
    node_results: {
      z: { planned_installed: 3, port_throughputs: { p: 10 } },
      a: { planned_installed: 3 },
    },
  }
  const before = structuredClone({ result, input })
  const total = installationSummary(result, input.recipes),
    delivery = deliverySummary(result, [])
  const rows = machineResultList(result, input, {
    query: '',
    sort: 'planned',
    locale: 'en-US',
  }).rows
  expect(rows.map(row => row.id)).toEqual(['a', 'z'])
  expect(
    resourceResultList(result.system_outputs, input, options({ query: 'captured' })).matched,
  ).toBe(1)
  machineResultList(result, input, { query: 'missing', sort: 'name', locale: 'en-US' })
  expect(installationSummary(result, input.recipes)).toEqual(total)
  expect(deliverySummary(result, [])).toEqual(delivery)
  fixtureValue(fixtureValue(rows[1]).node.port_throughputs).p = 999
  expect({ result, input }).toEqual(before)
})
