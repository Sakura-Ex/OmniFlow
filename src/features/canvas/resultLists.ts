import type { CalculateResponse, CalculationNodeResult } from '@/common/types/api'
import { defaultResourceUnit } from '@/common/units/defaults'
import { UnitSystem } from '@/common/units/UnitSystem'
import { parseResourceId } from '@/common/utils/resourceId'
import type { ResultEvidence } from './resultEvidence'
import { resultQuantity } from './resultSummary'

/** Resource values remain canonical evidence, independent of their display units. */
interface ResultResourceListRow {
  resourceId: string
  name: string
  amount: number
}
/** A quantity-sorted group contains only comparable dimensions; null denotes unavailable evidence. */
export interface ResultResourceListGroup {
  dimensionKey: string | null
  unit: string | null
  rows: ResultResourceListRow[]
}
/** View-only controls shared by supply, delivery, disposal and occupancy lists. */
export interface ResultResourceListOptions {
  kind: 'flow' | 'occupancy'
  query: string
  categoryId: string
  sort: 'name' | 'quantity'
  locale: string
}

/** Filter captured resources, sorting amounts only inside compatible dimensional groups.
 * @param values - Canonical values from one result section, already converted by the solver projection.
 * @param evidence - Names and unit environment captured with that result.
 * @param options - Query/category intersection and presentation ordering.
 * @returns Complete and matching counts plus independent presentation groups; no numeric totals change.
 */
export function resourceResultList(
  values: Record<string, number> | undefined,
  evidence: ResultEvidence,
  options: ResultResourceListOptions,
): { total: number; matched: number; groups: ResultResourceListGroup[] } {
  const collator = new Intl.Collator(options.locale, { numeric: true, sensitivity: 'base' })
  const terms = options.query.trim().toLocaleLowerCase(options.locale).split(/\s+/).filter(Boolean)
  const source = Object.entries(values ?? {})
  const rows = source
    .map(([resourceId, amount]) => ({
      resourceId,
      amount,
      name: evidence.resources[resourceId]?.name || parseResourceId(resourceId).id,
    }))
    .filter(
      row =>
        (!options.categoryId || parseResourceId(row.resourceId).category === options.categoryId) &&
        terms.every(term =>
          `${row.name}\n${row.resourceId}`.toLocaleLowerCase(options.locale).includes(term),
        ),
    )
    .sort(
      (a, b) =>
        collator.compare(a.name, b.name) ||
        collator.compare(a.resourceId, b.resourceId) ||
        (a.resourceId < b.resourceId ? -1 : a.resourceId > b.resourceId ? 1 : 0),
    )
  if (options.sort === 'name')
    return {
      total: source.length,
      matched: rows.length,
      groups: rows.length ? [{ dimensionKey: null, unit: null, rows }] : [],
    }

  const groups = new Map<string, ResultResourceListGroup>()
  const unknown: ResultResourceListGroup = { dimensionKey: null, unit: null, rows: [] }
  // Each scalar is already canonical. Units determine comparability, never an
  // additional multiplier (which would double-convert kg, mL or native rates).
  let units: UnitSystem | undefined
  try {
    units = new UnitSystem(evidence.environment)
  } catch {
    /* Keep all rows as incomparable evidence. */
  }
  for (const row of rows) {
    try {
      if (!units || !Number.isFinite(row.amount) || row.amount < 0)
        throw new Error('Unknown quantity')
      const { category, id } = parseResourceId(row.resourceId)
      const metadata = evidence.resources[row.resourceId]
      const expression =
        (options.kind === 'flow' ? metadata?.unit : metadata?.occupancyUnit) ??
        defaultResourceUnit(category, id)
      const unit =
        options.kind === 'flow'
          ? units.rateQuantity(1, expression, 'rate_per_sec', 1).unit
          : units.expression(expression)
      const dimensions = units.registry.normalize(unit.expression).dimensions
      const dimensionKey = JSON.stringify([options.kind, dimensions])
      let group = groups.get(dimensionKey)
      if (!group) {
        group = {
          dimensionKey,
          unit: resultQuantity(row.resourceId, row.amount, evidence, options.kind).unit,
          rows: [],
        }
        groups.set(dimensionKey, group)
      }
      group.rows.push(row)
    } catch {
      unknown.rows.push(row)
    }
  }
  const comparable = [...groups.values()]
  for (const group of comparable) group.rows.sort((a, b) => b.amount - a.amount)
  return {
    total: source.length,
    matched: rows.length,
    groups: [...comparable, ...(unknown.rows.length ? [unknown] : [])],
  }
}

/** Installation and operation stay separate; planned ordering uses installation counts only. */
export interface ResultMachineListRow {
  id: string
  name: string
  system: string | null
  node: CalculationNodeResult
}
/** Independent machine-list search and ordering controls. */
export interface ResultMachineListOptions {
  query: string
  sort: 'name' | 'planned'
  locale: string
}

/** Filter machine evidence by captured name/identity/system without changing installation totals.
 * @param result - Accepted or retained result being displayed.
 * @param evidence - Labels captured with that same result.
 * @param options - Token query and name or descending planned-installation order.
 * @returns Detached display rows and unfiltered/matching counts.
 */
export function machineResultList(
  result: CalculateResponse,
  evidence: ResultEvidence,
  options: ResultMachineListOptions,
): { total: number; matched: number; rows: ResultMachineListRow[] } {
  const collator = new Intl.Collator(options.locale, { numeric: true, sensitivity: 'base' })
  const terms = options.query.trim().toLocaleLowerCase(options.locale).split(/\s+/).filter(Boolean)
  const source = Object.entries(result.node_results ?? {}).filter(
    ([, node]) => node.planned_installed !== undefined || node.operating_equivalent !== undefined,
  )
  const rows = source
    .map(([id, node]) => ({
      id,
      name: evidence.recipes[id]?.machine_name || id,
      system: evidence.recipes[id]?.system ?? null,
      node,
    }))
    .filter(row =>
      terms.every(term =>
        `${row.id}\n${row.name}\n${row.system ?? ''}`
          .toLocaleLowerCase(options.locale)
          .includes(term),
      ),
    )
    .sort(
      (a, b) =>
        collator.compare(a.name, b.name) ||
        collator.compare(a.id, b.id) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
  if (options.sort === 'planned') {
    /**
     * Read the planned installation count only when it is representable.
     * @param row - Machine result row carrying installation evidence.
     * @returns Nonnegative safe integer count, or null if unavailable or invalid.
     */
    const planned = (row: ResultMachineListRow) =>
      Number.isSafeInteger(row.node.planned_installed) && row.node.planned_installed! >= 0
        ? row.node.planned_installed!
        : null
    rows.sort((a, b) => {
      const left = planned(a),
        right = planned(b)
      return left === null ? (right === null ? 0 : 1) : right === null ? -1 : right - left
    })
  }
  return { total: source.length, matched: rows.length, rows: structuredClone(rows) }
}
