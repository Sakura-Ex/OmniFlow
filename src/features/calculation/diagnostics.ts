import {
  LPRequestSchema,
  LPResponseSchema,
  type LPRequest,
  type LPResponse,
} from '@/common/types/lp'
import type { CompiledNetwork, ModelOrigin } from './networkCompiler'
import { createDiagnosticPresentation } from './diagnosticPresentation'

/** A hypothetical relaxation is evidence of a conflict, never an operating plan. */
interface DiagnosticIssue {
  rowId: string
  kind: 'missing_supply' | 'missing_outlet' | 'capacity_shortfall'
  amount: number
  scale: number
  netId?: string
  nodeIds: string[]
  portKeys: string[]
  /** Labels captured from the diagnosed model, never inferred from a newer canvas. */
  resourceId?: string
  unitLabel?: string
}
/** Kept separate from normal results so diagnostic vectors cannot reach BOM or logistics. */
export interface DiagnosticReport {
  status: 'explained' | 'incomplete' | 'unavailable' | 'stale'
  issues: DiagnosticIssue[]
  message: string
  assumptions: string[]
}
/** A binding constraint does not prove that increasing it improves the objective. */
export interface ActiveLimit {
  id: string
  slack: number
  atLimit: boolean
  nodeIds: string[]
  portKeys: string[]
  benefit: 'unknown'
  kind?: ModelOrigin['kind']
  resourceId?: string
  unitLabel?: string
}
/** One bounded hypothetical deficit and its original domain evidence. */
interface Relaxation {
  col: number
  rowId: string
  scale: number
  kind: DiagnosticIssue['kind']
  origin: ModelOrigin
}
/** A separate mathematical request which must never publish normal results. */
export interface DiagnosticModel {
  request: LPRequest
  relaxations: Relaxation[]
}
const assumptions = [
  '仅诊断显式外供网络的供给缺口、配方及分流器产出网络的出口缺口，以及已识别容量约束；不会凭空补充内部制造的成品。',
  '比例、工况、未知约束及原变量上下界保持不变；诊断可能无法解释范围外的冲突。',
  '缺口按每行尺度归一化后等权惩罚，每项最多为该尺度的一百万倍；此上限仅用于诊断。',
  '可能存在多个冲突或同样代价的解释；这不是唯一原因或最小冲突集合，也不是可运行方案。',
]

/** Build a bounded elastic LP without relaxing unknown rows, ratios, state or variable bounds.
 * @param model - Original compiled network.
 * @param requestId - Unique diagnostic request identity.
 * @param budgetMs - Original request's remaining total budget.
 * @param allowedRowIds - Optional explicit permission list; an empty list disables relaxation.
 * @returns A separate request and evidence mapping for hypothetical deficits.
 */
export function buildDiagnosticModel(
  model: CompiledNetwork,
  requestId: string,
  budgetMs: number,
  allowedRowIds?: readonly string[],
): DiagnosticModel {
  const request = structuredClone(model.request)
  request.request_id = requestId
  request.compiler_fingerprint = `${model.fingerprint}:diagnostic`
  request.solver_options.time_limit_ms = Math.min(60000, budgetMs)
  const objective: LPRequest['objectives'][number] = {
    id: 'diagnostic:normalized-deficit',
    priority: 0,
    coefficients: [],
    normalization_scale: 1,
    abs_tolerance: 0,
    rel_tolerance: 0,
  }
  request.objectives = [objective]
  const relaxations: Relaxation[] = []
  const allowed = allowedRowIds && new Set(allowedRowIds)
  const portsByKey = new Map<string, CompiledNetwork['ports']>()
  for (const port of model.ports) {
    const members = portsByKey.get(port.key)
    if (members) members.push(port)
    else portsByKey.set(port.key, [port])
  }
  const sourceNets = new Set(
    model.provenance.variables
      .filter(origin => origin.kind === 'source')
      .map(origin => origin.netId),
  )
  for (const name of ['equalities', 'inequalities'] as const) {
    const rows = request[name]
    const scales = rows.rhs.map(Math.abs)
    rows.entries.forEach(entry => {
      const scale = scales[entry.row]
      if (scale === undefined) throw new Error(`Missing diagnostic row ${entry.row}`)
      scales[entry.row] = Math.max(scale, Math.abs(entry.value))
    })
    rows.row_ids.forEach((rowId, row) => {
      const origin = model.provenance.rows[rowId]
      if (allowed && !allowed.has(rowId)) return
      if (
        !origin ||
        (name === 'equalities' ? origin.kind !== 'conservation' : origin.kind !== 'capacity')
      )
        return
      const scale = scales[row] || 1
      /**
       * Append a diagnostic slack variable and coefficient to the relaxed model.
       * @param kind - Kind identifying the direction of the diagnostic relaxation.
       * @param sign - Signed coefficient of the nonnegative slack variable in the row.
       */
      const append = (kind: Relaxation['kind'], sign: number) => {
        const col = request.variables.length
        request.variables.push({ id: `diagnostic:${rowId}:${kind}`, lower: 0, upper: 1e6 })
        rows.entries.push({ row, col, value: sign * scale })
        objective.coefficients.push({ col, value: 1 })
        relaxations.push({ col, rowId, scale, kind, origin })
      }
      if (name === 'equalities') {
        const members = origin.portKeys.flatMap(key => portsByKey.get(key) ?? [])
        const hasRecipeOutput = members.some(port => {
          if (port.direction !== 'output' || port.coefficient <= 0) return false
          if (port.constant > 0) return true
          const kind =
            port.variable === null ? undefined : model.provenance.variables[port.variable]?.kind
          return kind === 'operation' || kind === 'splitter'
        })
        if (sourceNets.has(origin.netId)) append('missing_supply', 1)
        if (hasRecipeOutput) append('missing_outlet', -1)
      } else append('capacity_shortfall', -1)
    })
  }
  if (!relaxations.length) throw new Error('没有允许放松的资源或容量约束。')
  return { request: LPRequestSchema.parse(request), relaxations }
}

/** Caller-owned transport, permission and revision controls for a diagnostic run. */
export interface DiagnosticOptions {
  deadline: number
  requestId: string
  solve: (request: LPRequest) => Promise<LPResponse>
  isCurrent: () => boolean
  allowedRowIds?: readonly string[]
}

/** Spend only the original run's remaining deadline and discard superseded explanations.
 * @param model - Original compiled network.
 * @param original - Original terminal result, preserved unchanged.
 * @param options - Shared deadline, transport and revision controls.
 * @returns A diagnostic explanation without an operating solution vector.
 */
export async function runNetworkDiagnostics(
  model: CompiledNetwork,
  original: LPResponse,
  options: DiagnosticOptions,
): Promise<DiagnosticReport> {
  /**
   * Assemble a diagnostic outcome with its issues and assumptions.
   * @param status - Diagnostic run status.
   * @param message - Explanation shown in the diagnostic report.
   * @param issues - Located issues, if any.
   * @returns Diagnostic report for the original solve.
   */
  const report = (
    status: DiagnosticReport['status'],
    message: string,
    issues: DiagnosticIssue[] = [],
  ): DiagnosticReport => ({ status, message, issues, assumptions })
  if (original.status !== 'infeasible')
    return report('unavailable', '仅对原始不可行模型进行缺口诊断。')
  if (!options.isCurrent()) return report('stale', '图已改变，诊断已丢弃。')
  const remaining = options.deadline - performance.now()
  if (remaining <= 0) return report('unavailable', '总预算已用尽，原模型仍为不可行。')
  try {
    const diagnostic = buildDiagnosticModel(
      model,
      options.requestId,
      remaining,
      options.allowedRowIds,
    )
    const result = LPResponseSchema.parse(await options.solve(diagnostic.request))
    if (!options.isCurrent()) return report('stale', '图已改变，诊断已丢弃。')
    if (performance.now() > options.deadline)
      return report('unavailable', '诊断超过总预算，原模型仍为不可行。')
    if (
      result.request_id !== options.requestId ||
      result.document_revision !== model.request.document_revision ||
      result.compiler_fingerprint !== diagnostic.request.compiler_fingerprint
    )
      return report('unavailable', '诊断响应与当前请求不匹配。')
    const { solution } = result
    if (!solution || !['success', 'limit_reached'].includes(result.status))
      return report('unavailable', '在允许的假设和预算内未得到诊断；原模型仍为不可行。')
    if (
      solution.variable_ids.length !== diagnostic.request.variables.length ||
      solution.variable_ids.some((id, index) => id !== diagnostic.request.variables[index]?.id)
    )
      return report('unavailable', '诊断变量身份不匹配。')
    const present = createDiagnosticPresentation(model)
    // The schema aligns values with response IDs. The check above matches those IDs
    // in order to the request columns, including the appended relaxation columns.
    const relaxations = new Map(diagnostic.relaxations.map(item => [item.col, item]))
    const issues = solution.values.flatMap((value, column) => {
      const item = relaxations.get(column)
      if (!item || value <= 1e-7) return []
      return [
        {
          rowId: item.rowId,
          kind: item.kind,
          amount: value * item.scale,
          scale: item.scale,
          netId: item.origin.netId,
          ...present(item.origin),
        },
      ]
    })
    return report(
      result.status === 'success' ? 'explained' : 'incomplete',
      result.status === 'success'
        ? '以下是假设缺口的一种解释，原模型仍不可行。'
        : '诊断达到限制，缺口尚未证明最小；原模型仍不可行。',
      issues,
    )
  } catch {
    return report(options.isCurrent() ? 'unavailable' : 'stale', '诊断未完成，原模型仍为不可行。')
  }
}

/** Report capacity/bound slack; never infer objective improvement from binding alone.
 * @param model - Compiled network associated with the verified response.
 * @param response - Original verified operating response.
 * @returns Located slack evidence with explicitly unknown expansion benefit.
 */
export function explainActiveLimits(model: CompiledNetwork, response: LPResponse): ActiveLimit[] {
  const evidence = response.solution?.feasibility
  if (!evidence) return []
  const present = createDiagnosticPresentation(model)
  const rows = evidence.row_residuals.flatMap(row => {
    const origin = model.provenance.rows[row.row_id]
    if (origin?.kind !== 'capacity' || row.slack === null) return []
    return [
      {
        id: row.row_id,
        kind: origin.kind,
        slack: row.slack,
        atLimit: row.slack <= row.tolerance,
        ...present(origin),
        benefit: 'unknown' as const,
      },
    ]
  })
  let firstOrigins: Map<string, ModelOrigin | undefined> | undefined
  const bounds = evidence.bound_slacks.flatMap(bound => {
    if (bound.upper_slack === null) return []
    if (!firstOrigins) {
      const origins = new Map<string, ModelOrigin | undefined>()
      model.request.variables.forEach(({ id }, index) => {
        if (!origins.has(id)) origins.set(id, model.provenance.variables[index])
      })
      firstOrigins = origins
    }
    const origin = firstOrigins.get(bound.variable_id)
    if (!origin || !['operation', 'source', 'splitter', 'delivery', 'spill'].includes(origin.kind))
      return []
    return [
      {
        id: bound.variable_id,
        kind: origin.kind,
        slack: bound.upper_slack,
        atLimit: bound.upper_slack <= bound.tolerance,
        ...present(origin),
        benefit: 'unknown' as const,
      },
    ]
  })
  return [...rows, ...bounds]
}
