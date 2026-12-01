import { describe, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import modelJson from '../../../fixtures/lp/models.json?raw'
import responseJson from '../../../fixtures/lp/responses.json?raw'
import rejectionJson from '../../../fixtures/lp/input-rejections.json?raw'
import { LPRequestSchema, LPResponseSchema } from '@/common/types/lp'
import { readCalculationResponse, formatCalculationError } from './calculationClient'

const models = JSON.parse(modelJson) as Array<{ id: string; request: unknown }>
const responses = JSON.parse(responseJson) as Array<{ id: string; response: unknown }>
/**
 * Parse a real fixture LP request.
 * @returns A validated copy of the first shared LP request.
 */
const request = () => LPRequestSchema.parse(fixtureValue(models[0]).request)
/**
 * Parse the corresponding solver evidence.
 * @returns A validated copy of the first recorded LP response.
 */
const response = () => LPResponseSchema.parse(fixtureValue(responses[0]).response)
const rejections = JSON.parse(rejectionJson) as Array<{
  id: string
  http_status: number
  response: unknown
}>
/**
 * Parse a recorded solver rejection.
 * @returns Validated solver evidence for the first HTTP rejection fixture.
 */
const rejection = () => LPResponseSchema.parse(rejections[0]?.response)

describe('versioned LP response acceptance', () => {
  it('rejects an unknown row replacing a requested row even when counts and numeric evidence match', async () => {
    const result = response()
    const rows = fixtureValue(result.solution ?? undefined).feasibility.row_residuals
    fixtureValue(rows.find(row => row.kind === 'equality')).row_id = 'unrequested-row'
    expect(LPResponseSchema.safeParse(result).success).toBe(true)
    await expect(readCalculationResponse(Response.json(result), request())).rejects.toThrow(
      'Solution violates or omits row:',
    )
  })

  it.each([
    'extra-stage',
    'invalid-model-stage',
    'mismatched-status',
    'value-without-vector',
  ] as const)('rejects shape-valid failure evidence: %s', async mutation => {
    const result = response()
    result.status = 'limit_reached'
    result.solution = null
    if (mutation === 'extra-stage')
      result.objective_results.push(structuredClone(fixtureValue(result.objective_results[0])))
    if (mutation === 'invalid-model-stage') result.status = 'invalid_model'
    if (mutation === 'mismatched-status' || mutation === 'value-without-vector') {
      result.objective_results = result.objective_results.slice(0, 1)
      Object.assign(fixtureValue(result.objective_results[0]), {
        status: mutation === 'mismatched-status' ? 'solver_error' : 'limit_reached',
        proven_optimal: false,
        lock_upper: null,
        ...(mutation === 'value-without-vector' ? { feasibility: null } : {}),
      })
    }
    expect(LPResponseSchema.safeParse(result).success).toBe(true)
    const message = {
      'extra-stage': 'objective identities',
      'invalid-model-stage': 'cannot contain optimization stages',
      'mismatched-status': 'stage status',
      'value-without-vector': 'omits vector evidence',
    }[mutation]
    await expect(readCalculationResponse(Response.json(result), request())).rejects.toThrow(message)
  })

  it('accepts a feasible interrupted stage without claiming an optimality lock', async () => {
    const result = response()
    result.status = 'limit_reached'
    result.solution = null
    result.objective_results = result.objective_results.slice(0, 1)
    Object.assign(fixtureValue(result.objective_results[0]), {
      status: 'limit_reached',
      proven_optimal: false,
      lock_upper: null,
    })
    expect(LPResponseSchema.safeParse(result).success).toBe(true)
    expect(await readCalculationResponse(Response.json(result), request())).toEqual(
      JSON.parse(JSON.stringify(result)),
    )
  })

  it.each([
    'value',
    'normalized_value',
    'lock_upper',
    'normalization_scale',
    'abs_tolerance',
    'rel_tolerance',
  ] as const)('rejects forged objective %s', async key => {
    const result = response()
    const stage = fixtureValue(result.objective_results[0])
    stage[key] = (stage[key] ?? 0) + 1
    await expect(readCalculationResponse(Response.json(result), request())).rejects.toThrow()
  })
  it.each(['activity', 'rhs', 'residual', 'slack', 'tolerance'] as const)(
    'rejects forged row %s despite passed flags',
    async key => {
      const result = response()
      const row = fixtureValue(
        fixtureValue(result.solution ?? undefined).feasibility.row_residuals.find(
          item => item.kind === 'inequality',
        ),
      )
      row[key] = (row[key] ?? 0) + 1
      await expect(readCalculationResponse(Response.json(result), request())).rejects.toThrow()
    },
  )
  it.each(['lower_slack', 'upper_slack', 'tolerance'] as const)(
    'rejects forged bound %s',
    async key => {
      const result = response()
      const bound = fixtureValue(
        fixtureValue(result.solution ?? undefined).feasibility.bound_slacks[0],
      )
      bound[key] = (bound[key] ?? 0) + 1
      await expect(readCalculationResponse(Response.json(result), request())).rejects.toThrow()
    },
  )
  it.each(['missing-lock', 'wrong-lock-rhs', 'empty-history', 'inflated-tolerance'] as const)(
    'rejects %s evidence',
    async mutation => {
      const result = response()
      const evidence = fixtureValue(result.solution ?? undefined).feasibility
      if (mutation === 'missing-lock')
        evidence.row_residuals = evidence.row_residuals.filter(row => row.kind !== 'objective_lock')
      if (mutation === 'wrong-lock-rhs')
        fixtureValue(evidence.row_residuals.find(row => row.kind === 'objective_lock')).rhs += 1
      if (mutation === 'empty-history')
        fixtureValue(result.objective_results[0]).feasibility = {
          ...evidence,
          row_residuals: [],
          bound_slacks: [],
          max_violation: 0,
        }
      if (mutation === 'inflated-tolerance') evidence.absolute_tolerance = 1e10
      await expect(readCalculationResponse(Response.json(result), request())).rejects.toThrow()
    },
  )
  it.each(['limit_reached', 'solver_error', 'infeasible', 'unbounded'] as const)(
    'binds objective identities under %s',
    async status => {
      const result = response()
      result.status = status
      result.solution = null
      fixtureValue(result.objective_results[0]).objective_id = 'unrequested'
      await expect(readCalculationResponse(Response.json(result), request())).rejects.toThrow()
    },
  )
  it.each([0, 1, 2])(
    'accepts timeout after %i completed stages with no invented history',
    async count => {
      const result = response()
      result.status = 'limit_reached'
      result.solution = null
      result.objective_results = result.objective_results.slice(0, count)
      expect(await readCalculationResponse(Response.json(result), request())).toEqual(
        JSON.parse(JSON.stringify(result)),
      )
    },
  )
  it('allows an error after an optimal stage when post-stage verification failed', async () => {
    const result = response()
    result.status = 'solver_error'
    result.solution = null
    result.objective_results = result.objective_results.slice(0, 1)
    expect(await readCalculationResponse(Response.json(result), request())).toEqual(
      JSON.parse(JSON.stringify(result)),
    )
  })
  it('rejects an interrupted stage followed by another stage', async () => {
    const result = response()
    result.status = 'limit_reached'
    result.solution = null
    Object.assign(fixtureValue(result.objective_results[0]), {
      status: 'limit_reached',
      proven_optimal: false,
      lock_upper: null,
    })
    await expect(readCalculationResponse(Response.json(result), request())).rejects.toThrow(
      'prefix',
    )
  })
  it.each([1000, 10000])('looks up %i row identities with linear work', async count => {
    const model = request()
    const result = response()
    const solution = fixtureValue(result.solution ?? undefined)
    const row = fixtureValue(solution.feasibility.row_residuals[0])
    const entry = fixtureValue(model.equalities.entries[0])
    model.equalities = {
      row_ids: Array.from({ length: count }, (_, i) => `row-${i}`),
      rhs: Array.from({ length: count }, () => fixtureValue(model.equalities.rhs[0])),
      entries: Array.from({ length: count }, (_, i) =>
        model.equalities.entries.map(term => ({ ...term, row: i })),
      ).flat(),
    }
    expect(entry.row).toBe(0)
    solution.feasibility.row_residuals = [
      ...model.equalities.row_ids.map(row_id => ({ ...row, row_id })).reverse(),
      ...solution.feasibility.row_residuals.slice(1),
    ]
    fixtureValue(result.model_stats ?? undefined).equality_rows = count
    for (const stage of result.objective_results) {
      const evidence = fixtureValue(stage.feasibility ?? undefined)
      const originalRow = fixtureValue(evidence.row_residuals[0])
      evidence.row_residuals = [
        ...model.equalities.row_ids.map(row_id => ({ ...originalRow, row_id })),
        ...evidence.row_residuals.slice(1),
      ]
    }
    let reads = 0
    const original = LPResponseSchema.safeParse.bind(LPResponseSchema)
    const spy = vi.spyOn(LPResponseSchema, 'safeParse').mockImplementation((...args) => {
      const parsed = original(...args)
      if (parsed.success && parsed.data.solution) {
        for (const evidence of parsed.data.solution.feasibility.row_residuals) {
          const id = evidence.row_id
          Object.defineProperty(evidence, 'row_id', {
            enumerable: true,
            /**
             * Count reads of the request identity.
             * @returns The request ID after incrementing the read count.
             */
            get: () => {
              reads++
              return id
            },
          })
        }
      }
      return parsed
    })
    try {
      await readCalculationResponse(Response.json(result), model)
      expect(reads).toBeLessThanOrEqual(10 * count)
    } finally {
      spy.mockRestore()
    }
  })

  it.each(['duplicate', 'unknown', 'missing', 'wrong-kind'] as const)(
    'rejects %s row evidence',
    async mutation => {
      const result = response()
      const rows = fixtureValue(result.solution ?? undefined).feasibility.row_residuals
      const first = fixtureValue(rows[0])
      if (mutation === 'duplicate') rows.push({ ...first })
      if (mutation === 'unknown') rows.push({ ...first, row_id: 'unknown' })
      if (mutation === 'missing') rows.shift()
      if (mutation === 'wrong-kind') first.kind = 'inequality'
      await expect(readCalculationResponse(Response.json(result), request())).rejects.toThrow(
        /row/i,
      )
    },
  )
  it.each(['equalities', 'inequalities'] as const)(
    'independently rejects violated %s despite passed evidence',
    async kind => {
      const model = request()
      model[kind].rhs[0] = fixtureValue(model[kind].rhs[0]) - 1
      await expect(readCalculationResponse(Response.json(response()), model)).rejects.toThrow(
        'Solution violates or omits row',
      )
    },
  )

  it('accepts row evidence in arbitrary order without changing the response', async () => {
    const result = response()
    fixtureValue(result.solution ?? undefined).feasibility.row_residuals.reverse()
    expect(await readCalculationResponse(Response.json(result), request())).toEqual(
      JSON.parse(JSON.stringify(result)),
    )
  })
  it.each(['duplicate', 'unknown'] as const)(
    'rejects %s objective lock identities',
    async mutation => {
      const result = response()
      const rows = fixtureValue(result.solution ?? undefined).feasibility.row_residuals
      const lock = fixtureValue(rows.find(row => row.kind === 'objective_lock'))
      rows.push({ ...lock, row_id: mutation === 'unknown' ? 'unknown-lock' : lock.row_id })
      await expect(readCalculationResponse(Response.json(result), request())).rejects.toThrow(
        'objective lock row',
      )
    },
  )
  it('keeps constraint and objective identity namespaces separate', async () => {
    const model = request()
    const result = response()
    const rows = fixtureValue(result.solution ?? undefined).feasibility.row_residuals
    const lock = fixtureValue(rows.find(row => row.kind === 'objective_lock'))
    const first = fixtureValue(rows[0])
    model.equalities.row_ids[0] = lock.row_id
    first.row_id = lock.row_id
    for (const stage of result.objective_results)
      fixtureValue(fixtureValue(stage.feasibility ?? undefined).row_residuals[0]).row_id =
        lock.row_id
    // Locks may precede ordinary rows even when their IDs coincide.
    rows.reverse()
    expect(await readCalculationResponse(Response.json(result), model)).toEqual(
      JSON.parse(JSON.stringify(result)),
    )
  })
  it.each(rejections)(
    'preserves real parser rejection $id without inventing request identity',
    async fixture => {
      const result = await readCalculationResponse(
        Response.json(fixture.response, { status: fixture.http_status }),
        request(),
      )
      expect(result).toEqual(fixture.response)
      expect(result.status).toBe('invalid_model')
      expect(result.solution).toBeNull()
      expect(result.request_id).toBeNull()
    },
  )
  it.each(['request_id', 'document_revision', 'compiler_fingerprint'] as const)(
    'rejects a partially identified input rejection: %s',
    async key => {
      const result = { ...rejection(), [key]: request()[key] }
      await expect(
        readCalculationResponse(Response.json(result, { status: 422 }), request()),
      ).rejects.toThrow('identity')
    },
  )
  it.each([
    { status: 'solver_error' },
    { status: 'infeasible' },
    { status: 'limit_reached' },
    { diagnostics: [] },
    { model_stats: response().model_stats },
    { objective_results: response().objective_results },
    { diagnostics: [{ ...rejection().diagnostics[0], row_id: 'unbound-row' }] },
    { diagnostics: [{ ...rejection().diagnostics[0], variable_id: 'unbound-variable' }] },
    { diagnostics: [{ ...rejection().diagnostics[0], objective_id: 'unbound-objective' }] },
    { diagnostics: [{ ...rejection().diagnostics[0], path: ['variables'] }] },
  ])('does not treat unbound solver claims as parser input errors: %j', async patch => {
    await expect(
      readCalculationResponse(
        Response.json({ ...rejection(), ...patch }, { status: 422 }),
        request(),
      ),
    ).rejects.toThrow('identity')
  })
  it('requires HTTP 422 for an identity-free parser rejection', async () => {
    await expect(readCalculationResponse(Response.json(rejection()), request())).rejects.toThrow(
      'identity',
    )
  })
  it.each(models)('validates the $id response against its exact request', async model => {
    const expected = LPResponseSchema.parse(
      fixtureValue(responses.find(item => item.id === model.id)).response,
    )
    expect(
      await readCalculationResponse(Response.json(expected), LPRequestSchema.parse(model.request)),
    ).toEqual(JSON.parse(JSON.stringify(expected)))
  })
  it.each(['request_id', 'document_revision', 'compiler_fingerprint'] as const)(
    'rejects mismatched %s',
    async key => {
      const result = response()
      await expect(
        readCalculationResponse(
          Response.json({ ...result, [key]: key === 'document_revision' ? 99 : 'other' }),
          request(),
        ),
      ).rejects.toThrow('identity')
    },
  )
  it('rejects old graph responses, malformed JSON and wrong schema versions', async () => {
    await expect(
      readCalculationResponse(Response.json({ status: 'success', node_results: {} }), request()),
    ).rejects.toThrow('请从当前项目重新启动后端')
    await expect(
      readCalculationResponse(new Response('gateway', { status: 502 }), request()),
    ).rejects.toThrow('HTTP 502')
    await expect(
      readCalculationResponse(Response.json({ ...response(), schema_version: 'old' }), request()),
    ).rejects.toThrow('格式不兼容')
    await expect(
      readCalculationResponse(
        Response.json({ ...response(), schema_version: 'omniflow.lp.v1' }),
        request(),
      ),
    ).rejects.toThrow('重新启动后端')
  })
  it('rejects variable vectors from a different model', async () => {
    const result = response()
    requireSolution(result.solution).variable_ids[0] = 'other'
    fixtureValue(requireSolution(result.solution).feasibility.bound_slacks[0]).variable_id = 'other'
    await expect(readCalculationResponse(Response.json(result), request())).rejects.toThrow(
      'variable identities',
    )
  })
  it('formats mapped diagnostics with their port locations', () => {
    expect(
      formatCalculationError({
        status: 'invalid_model',
        errors: [{ node_id: 's', path: ['port'], code: 'missing', message: 'Required' }],
      }),
    ).toContain('s: port — Required')
  })
})

/**
 * Require a solved fixture while retaining the original solution object.
 * @param solution - The fixture response's solution.
 * @returns The existing solution.
 */
function requireSolution<T>(solution: T | null): T {
  if (solution === null) throw new Error('Expected a solved fixture')
  return solution
}
