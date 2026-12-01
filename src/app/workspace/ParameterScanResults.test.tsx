import { expect, it } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { renderToStaticMarkup } from 'react-dom/server'
import { LPResponseSchema } from '@/common/types/lp'
import { compileNetwork } from '@/features/calculation/networkCompiler'
import type { ParameterScanRun } from '@/features/calculation/parameterScan'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import responses from '../../../fixtures/diagnostics/responses.json'
import { ParameterScanResults } from './ParameterScanResults'

/**
 * Build a solved scan sample from a numeric value.
 * @param value - Value chosen for this test case.
 * @returns Solver result shaped as a scan sample.
 */
const sample = (value: number) => {
  const input = compilerFixture(),
    model = compileNetwork(input)
  const response = LPResponseSchema.parse(fixtureValue(responses[0]).response)
  fixtureValue(response.solution ?? undefined).values = model.request.variables.map(
    (_, column) => value + column * 10,
  )
  return { status: response.status, value, input, model, response }
}
/**
 * Build a completed parameter scan from the supplied sample points.
 * @param points - Sample points to include in the completed scan.
 * @returns Completed scan result for the supplied points.
 */
const run = (points: ParameterScanRun['points']): ParameterScanRun => ({
  status: 'complete',
  parameter: { kind: 'operation', nodeId: 'r' },
  before: 1,
  unit: 'operating_equivalent',
  values: points.map(point => point.value),
  points,
})

it('maps cross-sample quantities by meaning and each model column, with single-point installation evidence', () => {
  const first = sample(2),
    second = sample(3)
  second.model.request.variables.reverse()
  second.model.provenance.variables.reverse()
  fixtureValue(second.response.solution ?? undefined).values.reverse()
  const html = renderToStaticMarkup(<ParameterScanResults result={run([first, second])} />)
  const overview = html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>'))
  expect(overview).toMatch(/<td>2 [^<]+<\/td>/)
  expect(overview).toMatch(/<td>3 [^<]+<\/td>/)
  expect(overview).not.toMatch(/<td>23 [^<]+<\/td>/)
  expect(html).toContain('item:plate')
  expect(html).toContain('已建数量')
  expect(html).toContain('未知')
  expect(html.match(/<details>/g)).toHaveLength(2)
  expect(html).not.toContain('<th>基准</th>')
})

it('retains limited feasible quantities but leaves unsolved and invalid samples unknown', () => {
  const limited = sample(2),
    infeasible = sample(3)
  limited.status = limited.response.status = 'limit_reached'
  infeasible.status = infeasible.response.status = 'infeasible'
  infeasible.response.solution = null
  const result = run([
    limited,
    infeasible,
    {
      status: 'invalid_input',
      value: 4,
      input: compilerFixture(),
      model: null,
      response: null,
      error: '<bad input>',
    },
  ])
  result.status = 'budget_exhausted'
  const html = renderToStaticMarkup(<ParameterScanResults result={result} />)
  expect(html).toContain('输入无效')
  expect(html).toContain('不可行')
  expect(html).toContain('尚未证明最优')
  expect(html).not.toContain('已证最优')
  expect(html).toContain('未获得可行解，数量未知')
  expect(html).toContain('&lt;bad input&gt;')
  expect(html).toContain('扫描预算已用完')
  const overview = html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>'))
  expect(overview).toMatch(/<td>2 [^<]+<\/td>/)
  expect(overview.match(/未知/g)).toHaveLength(2)
})

it('does not combine quantities whose captured units or meaning changed', () => {
  const first = sample(2),
    changed = sample(3)
  changed.model.environment = structuredClone(changed.model.environment)
  changed.model.environment.ticksPerSecond = 60
  const html = renderToStaticMarkup(<ParameterScanResults result={run([first, changed])} />)
  const overview = html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>'))
  expect(overview).toContain('此点无相同含义与单位的数量')
  expect(overview).not.toMatch(/<td>3 [^<]+<\/td>/)
})

it('presents solver negative zero as zero', () => {
  const point = sample(0)
  fixtureValue(point.response.solution ?? undefined).values[0] = -0
  const html = renderToStaticMarkup(<ParameterScanResults result={run([point])} />)
  expect(html).toContain('0 等效台数')
  expect(html).not.toContain('-0 等效台数')
})

it('keeps small nonzero sample bounds and quantities visible', () => {
  const point = sample(0.000123456)
  const html = renderToStaticMarkup(<ParameterScanResults result={run([point])} />)
  expect(html).toContain('0.000123456 等效台数')
})
