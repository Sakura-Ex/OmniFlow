import { verifyCalculationEvidence } from './verifyCalculationEvidence'
import { LPResponseSchema, type LPRequest, type LPResponse } from '@/common/types/lp'
import type { CalculateResponse } from '@/common/types/api'

/**
 * Read a versioned LP response and bind all numerical evidence to its request.
 * @param response - HTTP response from the solver.
 * @param request - Exact submitted model and identity.
 * @returns Validated, request-bound solver evidence.
 */
export async function readCalculationResponse(
  response: Response,
  request: LPRequest,
): Promise<LPResponse> {
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new Error(`HTTP ${response.status}: Invalid JSON response`)
  }
  const parsed = LPResponseSchema.safeParse(body)
  if (!parsed.success)
    throw new Error(`计算服务返回格式不兼容（HTTP ${response.status}），请从当前项目重新启动后端。`)
  const result = parsed.data
  // A parser rejection occurs before the server can read request identity. It
  // may explain input failure, but must never carry model or solver evidence.
  const parserRejection =
    response.status === 422 &&
    result.status === 'invalid_model' &&
    result.request_id === null &&
    result.document_revision === null &&
    result.compiler_fingerprint === null &&
    result.solution === null &&
    result.model_stats === null &&
    result.objective_results.length === 0 &&
    result.diagnostics.length > 0 &&
    result.diagnostics.every(
      issue =>
        issue.path[0] === 'body' &&
        issue.row_id === null &&
        issue.variable_id === null &&
        issue.objective_id === null,
    )
  if (parserRejection) return result
  if (
    result.request_id !== request.request_id ||
    result.document_revision !== request.document_revision ||
    result.compiler_fingerprint !== request.compiler_fingerprint
  )
    throw new Error('Calculation response identity does not match the requested document')
  if (!response.ok && result.status === 'success')
    throw new Error(`HTTP ${response.status}: Unexpected success response`)
  const stats = result.model_stats
  if (
    stats &&
    (stats.variables !== request.variables.length ||
      stats.equality_rows !== request.equalities.row_ids.length ||
      stats.inequality_rows !== request.inequalities.row_ids.length ||
      stats.objective_layers !== request.objectives.length)
  )
    throw new Error('Calculation response model dimensions do not match')
  verifyCalculationEvidence(request, result)
  return result
}

/**
 * Format domain diagnostics already mapped through the compiled origin table.
 * @param result - Internal presentation result.
 * @returns Located diagnostic text.
 */
export function formatCalculationError(result: CalculateResponse): string {
  const details =
    result.errors?.map(
      issue =>
        `${issue.node_id ? `${issue.node_id}: ` : ''}${issue.path.join('.')} — ${issue.message}`,
    ) ?? []
  return [`${result.status}: ${result.message ?? 'Calculation failed.'}`, ...details].join('\n')
}
