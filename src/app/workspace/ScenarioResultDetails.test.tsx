import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { LPResponseSchema } from '@/common/types/lp'
import { compileNetwork, type CompiledNetwork } from '@/features/calculation/networkCompiler'
import { fixtureValue } from '../../../fixtures/assertions'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import responses from '../../../fixtures/diagnostics/responses.json'
import { ScenarioResultDetails } from './ScenarioResultDetails'

/**
 * Build a calculation result for the scenario comparison fixtures.
 * @param model - Compiled fixture model.
 * @param operation - Operation value in the scenario fixture.
 * @returns Calculated scenario result for comparison.
 */
const scenario = (model: CompiledNetwork, operation = 10) => {
  const response = LPResponseSchema.parse(fixtureValue(responses[0]).response)
  const solution = fixtureValue(response.solution ?? undefined)
  solution.variable_ids = model.request.variables.map(variable => variable.id)
  solution.values = solution.variable_ids.map(() => operation)
  return { model, response }
}

it('shows unknown inventory and independently labeled resource units instead of a zero baseline', () => {
  const result = scenario(compileNetwork(compilerFixture()))
  const html = renderToStaticMarkup(<ScenarioResultDetails baseline={result} candidate={result} />)
  expect(html).toContain('未知')
  expect(html).toContain('已建数量')
  expect(html).toContain('item:plate')
  expect(html).toContain('0 个百分点')
  expect(html).not.toContain('改善</td>')
})

it('shows absent entries and incompatible quantities distinctly from unknown solutions', () => {
  const model = compileNetwork(compilerFixture()),
    candidate = structuredClone(model)
  fixtureValue(candidate.request.variables[1]).id = 'new-supply'
  candidate.environment.ticksPerSecond = 60
  const html = renderToStaticMarkup(
    <ScenarioResultDetails baseline={scenario(model)} candidate={scenario(candidate)} />,
  )
  expect(html).toContain('此方案无此项')
  expect(html).toContain('含义或单位不同')
  expect(html).toContain('不计算')
})

it('preserves small physical quantities and normalizes solver negative zero', () => {
  const model = compileNetwork(compilerFixture())
  const html = renderToStaticMarkup(
    <ScenarioResultDetails
      baseline={scenario(model, 0.000123456)}
      candidate={scenario(model, -0)}
    />,
  )
  expect(html).toContain('0.000123456 等效台数')
  expect(html).toContain('0 等效台数')
  expect(html).not.toContain('-0 等效台数')
})
