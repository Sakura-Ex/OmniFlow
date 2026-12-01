import { describe, expect, it } from 'vitest'
import casesJson from '../../../fixtures/lp/acceptance-policy.json?raw'
import { LPRequestSchema, type LPResponse } from '@/common/types/lp'
import { verifyCalculationEvidence } from './verifyCalculationEvidence'

const cases = JSON.parse(casesJson) as Array<{
  id: string
  request: unknown
  values: number[]
  accept: boolean
  evidence: NonNullable<LPResponse['solution']>['feasibility']
}>

describe('independent v2 original-unit acceptance', () => {
  it.each(cases)('$id', fixture => {
    const request = LPRequestSchema.parse(fixture.request)
    // No stage has completed at this legal interrupted prefix. Numeric evidence
    // comes from mathematical fixtures, not a solver-selected tolerance policy.
    const response: LPResponse = {
      schema_version: 'omniflow.solver.lp.v2',
      request_id: request.request_id,
      document_revision: 1,
      compiler_fingerprint: request.compiler_fingerprint,
      status: 'limit_reached',
      objective_results: [],
      diagnostics: [],
      model_stats: null,
      timings: { queue_ms: 0, solve_ms: 0, total_ms: 0 },
      solution: {
        variable_ids: request.variables.map(v => v.id),
        values: fixture.values,
        feasibility: fixture.evidence,
      },
    }
    if (fixture.accept) expect(() => verifyCalculationEvidence(request, response)).not.toThrow()
    else expect(() => verifyCalculationEvidence(request, response)).toThrow()
  })
})
