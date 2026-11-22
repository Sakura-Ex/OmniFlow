import type { CalculateResponse } from '@/common/types/api'
import type { UnitExpression, UnitSnapshot } from '@/common/types/units'
import { UnitSystem } from '@/common/units/UnitSystem'
import type { ResultEvidence } from './resultEvidence'
import type { NodeGroup } from './nodeGroups'

/** Result-owned machine plans and document-wide occupancy with export provenance. */
export interface ConstructionReport {
  version: 1
  status: CalculateResponse['status']
  hasVerifiedSolution: boolean
  origin: NonNullable<ResultEvidence['origin']> | null
  environment: UnitSnapshot
  occupancyScope: 'document'
  groupScope: 'current-document'
  groups: Array<{ id: string; name: string }>
  selection?: {
    query: string
    mode: 'all' | 'existing' | 'additional' | 'unknown'
    groupId?: string | null
  }
  machines: Array<{
    nodeId: string
    name: string
    system: string | null
    groupId: string | null
    planned: number | null
    existing: number | null
    additional: number | null
    operating: number | null
    utilization: number | null
  }>
  occupancy: Array<{
    resourceId: string
    name: string
    canonicalAmount: number | null
    displayAmount: number | null
    displayUnit: string | null
    unitExpression: UnitExpression | null
  }>
}

/**
 * Accept finite nonnegative canonical quantities.
 * @param value - Quantity to check, if present.
 * @returns The original quantity when finite and nonnegative, or null.
 */
const quantity = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
/**
 * Accept nonnegative safe integer counts.
 * @param value - Count to check, if present.
 * @returns The original count when representable as a nonnegative safe integer, or null.
 */
const count = (value: number | null | undefined): number | null =>
  quantity(value) !== null && Number.isSafeInteger(value) ? value! : null

/** Build installation and occupancy evidence without re-deriving machine plans.
 * @param result - Accepted calculation result.
 * @param evidence - Labels, unit environment and provenance captured for that result.
 * @param groups - Current document organization; quantities remain owned by result evidence.
 * @returns Detached report with missing quantities represented by null.
 */
export function buildConstructionReport(
  result: CalculateResponse,
  evidence: ResultEvidence,
  groups: NodeGroup[] = [],
): ConstructionReport {
  const hasVerifiedSolution =
    (result.status === 'success' && result.has_verified_solution !== false) ||
    (result.status === 'limit_reached' && result.has_verified_solution === true)
  const ids = new Set(Object.keys(evidence.recipes))
  const membership = new Map(
    groups.flatMap(group => group.nodeIds.map(nodeId => [nodeId, group.id] as const)),
  )
  for (const [id, row] of Object.entries(result.node_results ?? {})) {
    if (
      [
        row.planned_installed,
        row.existing_installed,
        row.additional_installed,
        row.operating_equivalent,
        row.recommended_installed,
        row.fixed_installed,
      ].some(value => value !== undefined)
    )
      ids.add(id)
  }
  const machines = [...ids].sort().map(nodeId => {
    const row = hasVerifiedSolution ? result.node_results?.[nodeId] : undefined
    return {
      nodeId,
      name: evidence.recipes[nodeId]?.machine_name ?? nodeId,
      system: evidence.recipes[nodeId]?.system ?? null,
      groupId: membership.get(nodeId) ?? null,
      planned: count(row?.planned_installed),
      existing: count(row?.existing_installed),
      additional: count(row?.additional_installed),
      operating: quantity(row?.operating_equivalent),
      utilization: quantity(row?.utilization),
    }
  })
  const occupancy = Object.entries(result.bom ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([resourceId, amount]) => {
      const canonicalAmount = hasVerifiedSolution ? quantity(amount) : null
      const metadata = evidence.resources[resourceId]
      const unitExpression = metadata?.occupancyUnit ?? null
      let displayAmount: number | null = null,
        displayUnit: string | null = null
      if (unitExpression) {
        try {
          const units = new UnitSystem(evidence.environment)
          const normalized = units.registry.normalize(unitExpression)
          displayUnit = units.expression(unitExpression).toString()
          displayAmount =
            canonicalAmount === null ? null : quantity(canonicalAmount / normalized.scale)
        } catch {
          /* Invalid captured unit leaves the canonical evidence available. */
        }
      }
      return {
        resourceId,
        name: metadata?.name ?? resourceId,
        canonicalAmount,
        displayAmount,
        displayUnit,
        unitExpression,
      }
    })
  return structuredClone({
    version: 1,
    status: result.status,
    hasVerifiedSolution,
    origin: evidence.origin ?? null,
    environment: evidence.environment,
    occupancyScope: 'document',
    groupScope: 'current-document',
    groups: groups.map(({ id, name }) => ({ id, name })),
    machines,
    occupancy,
  })
}

/** Filter machine rows while explicitly retaining document-wide occupancy totals.
 * @param report - Full result report.
 * @param selection - Search text, inventory mode and optional exact group membership.
 * @returns Independent selected report with unchanged occupancy scope.
 */
export function filterConstructionReport(
  report: ConstructionReport,
  selection: NonNullable<ConstructionReport['selection']>,
): ConstructionReport {
  const query = selection.query.trim().toLocaleLowerCase()
  const knownGroup =
    selection.groupId === undefined ||
    selection.groupId === null ||
    report.groups.some(group => group.id === selection.groupId)
  const machines = report.machines.filter(row => {
    if (!knownGroup || (selection.groupId !== undefined && row.groupId !== selection.groupId))
      return false
    if (
      ![row.nodeId, row.name, row.system ?? ''].some(text =>
        text.toLocaleLowerCase().includes(query),
      )
    )
      return false
    return (
      selection.mode === 'all' ||
      (selection.mode === 'existing' && (row.existing ?? 0) > 0) ||
      (selection.mode === 'additional' && (row.additional ?? 0) > 0) ||
      (selection.mode === 'unknown' && [row.planned, row.existing, row.additional].includes(null))
    )
  })
  return structuredClone({ ...report, machines, selection })
}

/** Serialize the complete report, retaining numeric precision and null evidence.
 * @param report - Full or selected report.
 * @returns JSON containing units, provenance and selection.
 */
export function constructionReportJSON(report: ConstructionReport): string {
  return JSON.stringify(report, null, 2)
}

/** Escape text independently of numeric cells so spreadsheet formula prefixes stay inert.
 * @param value - Raw cell value.
 * @returns CSV-safe cell preserving unknown quantities as empty cells.
 */
function csvCell(value: string | number | boolean | null): string {
  if (value === null) return ''
  if (typeof value !== 'string') return String(value)
  let start = 0
  while (start < value.length && (value.charCodeAt(start) <= 32 || /\s/.test(value[start]))) start++
  const safe = /^[=+@-]/.test(value.slice(start)) || /^[\t\r\n]/.test(value) ? `'${value}` : value
  return `"${safe.replaceAll('"', '""')}"`
}

/** Export one rectangular table; kind separates machine plans, occupancy and provenance.
 * @param report - Numeric report with captured units and provenance.
 * @returns RFC 4180 rows with full-precision numbers and blank unknown quantities.
 */
export function constructionReportCSV(report: ConstructionReport): string {
  const header = [
    'kind',
    'id',
    'name',
    'system',
    'groupId',
    'groupName',
    'planned',
    'existing',
    'additional',
    'operating',
    'utilization',
    'canonicalAmount',
    'displayAmount',
    'displayUnit',
    'value',
  ]
  const rows: Array<Array<string | number | boolean | null>> = [header]
  const metadata: Array<[string, string | number | boolean | null]> = [
    ['version', report.version],
    ['status', report.status],
    ['hasVerifiedSolution', report.hasVerifiedSolution],
    ['requestId', report.origin?.requestId ?? null],
    ['documentRevision', report.origin?.documentRevision ?? null],
    ['compilerFingerprint', report.origin?.compilerFingerprint ?? null],
    ['environment', JSON.stringify(report.environment)],
    ['occupancyScope', report.occupancyScope],
    ['selection', report.selection ? JSON.stringify(report.selection) : null],
    ['groupScope', report.groupScope],
    ['groups', JSON.stringify(report.groups)],
  ]
  const groupNames = new Map(report.groups.map(group => [group.id, group.name]))
  for (const [key, value] of metadata)
    rows.push(['metadata', key, ...Array<null>(header.length - 3).fill(null), value])
  for (const row of report.machines)
    rows.push([
      'machine',
      row.nodeId,
      row.name,
      row.system,
      row.groupId,
      row.groupId === null ? null : (groupNames.get(row.groupId) ?? null),
      row.planned,
      row.existing,
      row.additional,
      row.operating,
      row.utilization,
      null,
      null,
      null,
      null,
    ])
  for (const row of report.occupancy)
    rows.push([
      'occupancy',
      row.resourceId,
      row.name,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      row.canonicalAmount,
      row.displayAmount,
      row.displayUnit,
      JSON.stringify(row.unitExpression),
    ])
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
