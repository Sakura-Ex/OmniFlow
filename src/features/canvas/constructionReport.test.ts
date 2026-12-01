import { fixtureValue } from '../../../fixtures/assertions'
import { describe, expect, it } from 'vitest'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { compileNetwork } from '@/features/calculation/networkCompiler'
import { createExampleDocument } from '@/features/file-io/exampleDocuments'
import { compiledResultEvidence, type ResultEvidence } from './resultEvidence'
import {
  buildConstructionReport,
  constructionReportCSV,
  constructionReportJSON,
  filterConstructionReport,
} from './constructionReport'
import type { NodeGroup } from './nodeGroups'

/**
 * Build editable recipe and unit evidence for report tests.
 * @returns A fresh result evidence fixture with recipe ownership and unit settings.
 */
const evidence = (): ResultEvidence => ({
  environment: structuredClone(DEFAULT_UNIT_SNAPSHOT),
  recipes: {
    a: { machine_name: 'Furnace', system: 'gregtech' },
    b: { machine_name: 'Mill', system: 'custom' },
  },
  resources: {
    'item:mass': {
      global: false,
      unit: [{ baseUnitId: 'W', exponent: 1 }],
      occupancyUnit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }],
    },
  },
  targets: [],
  netKinds: {},
})

/** Read quoted CSV cells, including embedded commas, quotes and newlines.
 * @param csv - Exported rectangular table.
 * @returns Decoded text cells for contract checks.
 */
function csvRows(csv: string): string[][] {
  const rows: string[][] = [],
    row: string[] = []
  let cell = '',
    quoted = false
  for (let index = 0; index < csv.length; index++) {
    const character = csv.charAt(index)
    if (character === '"') {
      if (quoted && csv[index + 1] === '"') {
        cell += '"'
        index++
      } else quoted = !quoted
    } else if (character === ',' && !quoted) {
      row.push(cell)
      cell = ''
    } else if (character === '\r' && csv[index + 1] === '\n' && !quoted) {
      row.push(cell)
      rows.push([...row])
      row.length = 0
      cell = ''
      index++
    } else cell += character
  }
  return rows
}

describe('construction report', () => {
  it('uses installation evidence without substituting recommendation, operation or unknown inventory', () => {
    const report = buildConstructionReport(
      {
        status: 'success',
        node_results: {
          a: {
            planned_installed: 4,
            existing_installed: null,
            additional_installed: null,
            operating_equivalent: 1.25,
            utilization: 0.3125,
          },
          b: { recommended_installed: 2, fixed_installed: 8, operating_equivalent: 1.2 },
          c: {
            planned_installed: 0,
            existing_installed: 3,
            additional_installed: 0,
            utilization: 0,
          },
          endpoint: { actual_amounts: { p: 5 } },
        },
      },
      evidence(),
    )
    expect(report.machines).toEqual([
      {
        nodeId: 'a',
        name: 'Furnace',
        system: 'gregtech',
        groupId: null,
        planned: 4,
        existing: null,
        additional: null,
        operating: 1.25,
        utilization: 0.3125,
      },
      {
        nodeId: 'b',
        name: 'Mill',
        system: 'custom',
        groupId: null,
        planned: null,
        existing: null,
        additional: null,
        operating: 1.2,
        utilization: null,
      },
      {
        nodeId: 'c',
        name: 'c',
        system: null,
        groupId: null,
        planned: 0,
        existing: 3,
        additional: 0,
        operating: null,
        utilization: 0,
      },
    ])
    expect(report.origin).toBeNull()
  })

  it('converts occupancy without flow units or rounding and preserves canonical evidence for unavailable units', () => {
    const input = evidence()
    input.resources['item:missing'] = { global: false, unit: [{ baseUnitId: 'item', exponent: 1 }] }
    input.resources['item:invalid'] = {
      global: false,
      occupancyUnit: [{ baseUnitId: 'unknown', exponent: 1 }],
    }
    const report = buildConstructionReport(
      { status: 'success', bom: { 'item:mass': 1234.56789, 'item:missing': 2, 'item:invalid': 3 } },
      input,
    )
    expect(report.occupancy.find(row => row.resourceId === 'item:mass')).toMatchObject({
      canonicalAmount: 1234.56789,
      displayAmount: 1.2345678900000001,
      displayUnit: 'kg',
    })
    for (const id of ['item:missing', 'item:invalid'])
      expect(report.occupancy.find(row => row.resourceId === id)).toMatchObject({
        displayAmount: null,
        displayUnit: null,
      })
    expect(report.occupancy.find(row => row.resourceId === 'item:invalid')?.canonicalAmount).toBe(3)
    input.environment.ticksPerSecond = 50
    expect(report.environment.ticksPerSecond).toBe(20)
    const json: unknown = JSON.parse(constructionReportJSON(report))
    expect(json).toEqual(report)
  })

  it('retains limited-solution status and refuses unsupported or invalid numbers', () => {
    for (const status of [
      'infeasible',
      'unbounded',
      'solver_error',
      'invalid_model',
      'limit_reached',
    ] as const) {
      const report = buildConstructionReport(
        { status, node_results: { a: { planned_installed: 2 } }, bom: { 'item:mass': 3 } },
        evidence(),
      )
      expect(report.hasVerifiedSolution).toBe(false)
      expect(fixtureValue(report.machines[0]).planned).toBeNull()
      expect(fixtureValue(report.occupancy[0]).canonicalAmount).toBeNull()
    }
    const report = buildConstructionReport(
      {
        status: 'limit_reached',
        has_verified_solution: true,
        node_results: {
          a: {
            planned_installed: 2,
            existing_installed: -1,
            additional_installed: 1.5,
            utilization: Infinity,
            operating_equivalent: NaN,
          },
        },
      },
      evidence(),
    )
    expect(report.status).toBe('limit_reached')
    expect(report.hasVerifiedSolution).toBe(true)
    expect(report.machines[0]).toMatchObject({
      planned: 2,
      existing: null,
      additional: null,
      operating: null,
      utilization: null,
    })
  })

  it('captures provenance from the actual compiled request', () => {
    const document = createExampleDocument('simple')
    const model = compileNetwork({
      nodes: document.ui.nodes,
      edges: document.ui.edges,
      recipes: document.domain.recipes,
      configuration: document.networkConfiguration,
      environment: document.environment,
      requestId: 'request-1',
      documentRevision: 17,
    })
    const captured = compiledResultEvidence(model, {})
    expect(captured.origin).toEqual({
      requestId: model.request.request_id,
      documentRevision: 17,
      compilerFingerprint: model.request.compiler_fingerprint,
    })
    model.request.request_id = 'later'
    expect(buildConstructionReport({ status: 'success' }, captured).origin?.requestId).toBe(
      'request-1',
    )
  })

  it('uses amount dimensions for compiled occupancy even when its port displays a throughput', () => {
    const document = createExampleDocument('simple')
    const unit = [{ baseUnitId: 'item', exponent: 1 }]
    const rate = [...unit, { baseUnitId: 'min', exponent: -1 }]
    const prefixed = [{ baseUnitId: 'item', prefixId: 'k', exponent: 1 }]
    fixtureValue(fixtureValue(document.domain.recipes['node-2']).base_inputs).push(
      {
        portId: 'catalyst',
        category: 'item',
        id: 'catalyst',
        amount: 2,
        consumable: false,
        unit,
        displayUnit: rate,
      },
      {
        portId: 'tool',
        category: 'item',
        id: 'tool',
        amount: 2,
        consumable: false,
        unit,
        displayUnit: prefixed,
      },
    )
    const model = compileNetwork({
      nodes: document.ui.nodes,
      edges: document.ui.edges,
      recipes: document.domain.recipes,
      configuration: document.networkConfiguration,
      environment: document.environment,
      requestId: 'occupancy',
      documentRevision: 1,
    })
    expect(fixtureValue(model.recipes['node-2']).bom_occupancy).toHaveLength(2)
    const captured = compiledResultEvidence(model, {})
    expect(fixtureValue(captured.resources['item:catalyst']).occupancyUnit).toEqual(unit)
    expect(fixtureValue(captured.resources['item:tool']).occupancyUnit).toEqual(prefixed)
    const report = buildConstructionReport(
      { status: 'success', bom: { 'item:catalyst': 2, 'item:tool': 2 } },
      captured,
    )
    expect(report.occupancy[0]).toMatchObject({
      canonicalAmount: 2,
      displayAmount: 2,
      displayUnit: '个',
    })
    expect(report.occupancy[1]).toMatchObject({
      canonicalAmount: 2,
      displayAmount: 0.002,
      displayUnit: 'k个',
    })
  })

  it('filters machines and exports the selected scope while keeping document occupancy', () => {
    const report = buildConstructionReport(
      {
        status: 'success',
        bom: { 'item:mass': 1000 },
        node_results: {
          a: { planned_installed: 2, existing_installed: 1, additional_installed: 1 },
          b: { planned_installed: 3 },
        },
      },
      evidence(),
    )
    for (const mode of ['existing', 'additional'] as const)
      expect(
        filterConstructionReport(report, { query: 'GREG', mode }).machines.map(row => row.nodeId),
      ).toEqual(['a'])
    const selected = filterConstructionReport(report, { query: 'MILL', mode: 'unknown' })
    expect(selected.machines.map(row => row.nodeId)).toEqual(['b'])
    expect(selected.occupancy).toEqual(report.occupancy)
    expect(selected.occupancyScope).toBe('document')
    const json: unknown = JSON.parse(constructionReportJSON(selected))
    expect(json).toEqual(selected)
    expect(json).toHaveProperty('selection', { query: 'MILL', mode: 'unknown' })
    expect(
      csvRows(constructionReportCSV(selected))
        .find(row => row[1] === 'occupancyScope')
        ?.at(-1),
    ).toBe('document')
    expect(report.machines).toHaveLength(2)
  })

  it('exports full numeric precision, empty unknowns, quoted multiline text and inert formula text', () => {
    const input = evidence()
    fixtureValue(input.recipes.a).machine_name = '=SUM(1,2)\n"quoted"'
    fixtureValue(input.recipes.b).machine_name = ' \t+formula'
    fixtureValue(input.recipes.b).system = '@system'
    const report = buildConstructionReport(
      {
        status: 'success',
        node_results: { a: { planned_installed: 2, operating_equivalent: 1 / 3 } },
      },
      input,
    )
    const csv = constructionReportCSV(report)
    expect(csv).toContain('"\'=SUM(1,2)\n""quoted"""')
    expect(csv).toContain('"\' \t+formula"')
    expect(csv).toContain('"\'@system"')
    expect(csv).toContain(',2,,,0.3333333333333333,')
    expect(csv).not.toContain('null')
    expect(csv.endsWith('\r\n')).toBe(true)
  })

  it('captures current groups by identity, retaining duplicate names, empty groups and ungrouped machines', () => {
    const groups: NodeGroup[] = [
      { id: 'null', name: 'Same name', nodeIds: ['a', 'source-only'] },
      { id: 'other', name: 'Same name', nodeIds: ['b'] },
      { id: 'empty', name: 'Empty area', nodeIds: [] },
    ]
    const result = {
      status: 'success' as const,
      bom: { 'item:mass': 1000 },
      node_results: {
        a: { planned_installed: 2, existing_installed: 2, additional_installed: 0 },
        b: { planned_installed: 3, existing_installed: 0, additional_installed: 3 },
        c: { operating_equivalent: 1 },
      },
    }
    const report = buildConstructionReport(result, evidence(), groups)
    expect(report.groupScope).toBe('current-document')
    expect(report.groups).toEqual(groups.map(({ id, name }) => ({ id, name })))
    expect(report.machines.map(row => [row.nodeId, row.groupId])).toEqual([
      ['a', 'null'],
      ['b', 'other'],
      ['c', null],
    ])
    expect(filterConstructionReport(report, { query: '', mode: 'all' }).machines).toEqual(
      report.machines,
    )
    expect(
      filterConstructionReport(report, { query: '', mode: 'all', groupId: 'null' }).machines.map(
        row => row.nodeId,
      ),
    ).toEqual(['a'])
    expect(
      filterConstructionReport(report, { query: '', mode: 'all', groupId: null }).machines.map(
        row => row.nodeId,
      ),
    ).toEqual(['c'])
    for (const groupId of ['empty', 'missing'])
      expect(
        filterConstructionReport(report, { query: '', mode: 'all', groupId }).machines,
      ).toEqual([])
    expect(
      filterConstructionReport(report, {
        query: 'mill',
        mode: 'additional',
        groupId: 'other',
      }).machines.map(row => row.nodeId),
    ).toEqual(['b'])
    expect(
      filterConstructionReport(report, { query: 'mill', mode: 'existing', groupId: 'other' })
        .machines,
    ).toEqual([])
    expect(
      filterConstructionReport(report, { query: 'mill', mode: 'all', groupId: 'null' }).machines,
    ).toEqual([])
    for (const groupId of ['null', 'other', 'empty', 'missing', null]) {
      const filtered = filterConstructionReport(report, { query: '', mode: 'all', groupId })
      expect(filtered.occupancy).toEqual(report.occupancy)
      expect(filtered.occupancyScope).toBe('document')
      expect(filtered.groups).toEqual(report.groups)
    }
    fixtureValue(groups[0]).name = 'Renamed'
    fixtureValue(groups[0]).nodeIds = []
    fixtureValue(groups[1]).nodeIds.push('a')
    const refreshed = buildConstructionReport(result, evidence(), groups)
    expect(fixtureValue(report.groups[0]).name).toBe('Same name')
    expect(fixtureValue(report.machines[0]).groupId).toBe('null')
    expect(refreshed.machines[0]).toEqual({ ...report.machines[0], groupId: 'other' })
    expect(refreshed.occupancy).toEqual(report.occupancy)
  })

  it('exports group source, complete name mapping and selection in rectangular protected CSV and JSON', () => {
    const groups = [
      { id: '-area', name: ' \t=Group,"line"\nnext', nodeIds: ['a'] },
      { id: 'empty', name: 'Empty', nodeIds: [] },
    ]
    const report = filterConstructionReport(
      buildConstructionReport(
        {
          status: 'success',
          bom: { 'item:mass': 1 },
          node_results: {
            a: { planned_installed: 2, operating_equivalent: 1 / 3 },
          },
        },
        evidence(),
        groups,
      ),
      { query: 'furnace', mode: 'all', groupId: '-area' },
    )
    const json: unknown = JSON.parse(constructionReportJSON(report))
    expect(json).toEqual(report)
    expect(json).toHaveProperty('groupScope', 'current-document')
    expect(json).toHaveProperty(
      'groups',
      groups.map(({ id, name }) => ({ id, name })),
    )
    expect(json).toHaveProperty('selection', { query: 'furnace', mode: 'all', groupId: '-area' })
    expect(json).toHaveProperty('machines.0.groupId', '-area')
    const rows = csvRows(constructionReportCSV(report)),
      header = fixtureValue(rows[0])
    expect(rows.every(row => row.length === header.length)).toBe(true)
    const machine = fixtureValue(rows.find(row => row[0] === 'machine'))
    expect(machine[header.indexOf('groupId')]).toBe("'-area")
    expect(machine[header.indexOf('groupName')]).toBe('\' \t=Group,"line"\nnext')
    expect(machine[header.indexOf('operating')]).toBe('0.3333333333333333')
    expect(rows.find(row => row[1] === 'groupScope')?.at(-1)).toBe('current-document')
    const exportedGroups: unknown = JSON.parse(
      fixtureValue(fixtureValue(rows.find(row => row[1] === 'groups')).at(-1)),
    )
    expect(exportedGroups).toEqual(report.groups)
    expect(rows.find(row => row[0] === 'occupancy')?.[header.indexOf('groupId')]).toBe('')
    expect(rows.find(row => row[0] === 'occupancy')?.[header.indexOf('groupName')]).toBe('')
  })
})
