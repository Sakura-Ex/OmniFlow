import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { LPResponseSchema } from '@/common/types/lp'
import { compileNetwork } from '@/features/calculation/networkCompiler'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import responses from '../../../fixtures/diagnostics/responses.json'
import { ScenarioResultDetails } from './ScenarioResultDetails'

it('shows unknown inventory and independently labeled resource units instead of a zero baseline', () => {
  const model = compileNetwork(compilerFixture()),
    response = LPResponseSchema.parse(responses[0].response)
  const html = renderToStaticMarkup(
    <ScenarioResultDetails baseline={{ model, response }} candidate={{ model, response }} />,
  )
  expect(html).toContain('未知')
  expect(html).toContain('已建数量')
  expect(html).toContain('item:plate')
  expect(html).toContain('0 个百分点')
  expect(html).not.toContain('改善</td>')
})

it('shows absent entries and incompatible quantities distinctly from unknown solutions', () => {
  const model = compileNetwork(compilerFixture()),
    candidate = structuredClone(model)
  const response = LPResponseSchema.parse(responses[0].response)
  candidate.request.variables[1].id = 'new-supply'
  candidate.environment.ticksPerSecond = 60
  const html = renderToStaticMarkup(
    <ScenarioResultDetails
      baseline={{ model, response }}
      candidate={{ model: candidate, response }}
    />,
  )
  expect(html).toContain('此方案无此项')
  expect(html).toContain('含义或单位不同')
  expect(html).toContain('不计算')
})

it('preserves small physical quantities and normalizes solver negative zero', () => {
  const model = compileNetwork(compilerFixture()),
    response = LPResponseSchema.parse(responses[0].response)
  response.solution!.values[0] = 0.000123456
  const candidate = structuredClone(response)
  candidate.solution!.values[0] = -0
  const html = renderToStaticMarkup(
    <ScenarioResultDetails
      baseline={{ model, response }}
      candidate={{ model, response: candidate }}
    />,
  )
  expect(html).toContain('0.000123456 等效台数')
  expect(html).toContain('0 等效台数')
  expect(html).not.toContain('-0 等效台数')
})
