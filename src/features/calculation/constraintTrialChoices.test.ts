import { expect, it } from 'vitest'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { constraintTrialChoices, constraintTrialInstallation } from './constraintTrialChoices'
import { portKey } from '@/common/utils/portAddress'
import { installationInputs } from '../../../fixtures/compiler/installationCases'
import solverResponses from '../../../fixtures/compiler/installation-responses.json'
import { LPResponseSchema } from '@/common/types/lp'
import { compileNetwork } from './networkCompiler'

it('uses verified fractional and fixed installation evidence and leaves absent solutions unknown', () => {
  for (const { id, input } of installationInputs(compilerFixture)) {
    const model = compileNetwork(input)
    const response = LPResponseSchema.parse(solverResponses.find(item => item.id === id)!.response)
    const before = structuredClone(response)
    const [row] = constraintTrialInstallation(model, response)
    expect(row.nodeId).toBe('r')
    if (id.startsWith('T14')) expect(row.quantities).toMatchObject({ planned_installed: 2, existing_installed: null, additional_installed: null, utilization: 0.6 })
    else if (id.startsWith('T18')) expect(row.quantities).toMatchObject({ fixed_installed: 100, planned_installed: 100, utilization: 0.6 })
    else expect(row.quantities?.planned_installed).toBe(id.includes('-fixed-') ? 3 : 0)
    expect(response).toEqual(before)
    expect(constraintTrialInstallation(model, { ...response, solution: null })[0].quantities).toBeNull()
    // Existing inventory changes presentation only, not the solved mathematical model.
    model.configuration.machines.r = { ...model.configuration.machines.r, installed: row.quantities!.fixed_installed ?? null, operatingUpper: null, existing: 1 }
    expect(constraintTrialInstallation(model, response)[0].quantities?.additional_installed).toBe(Math.max(0, row.quantities!.planned_installed! - 1))
  }
})

it('offers finite adjustable constraints and excludes exact delivery and unbounded operation', () => {
  const input = compilerFixture()
  input.configuration!.ports[portKey('t', 't')].boundary = { kind: 'delivery', mode: 'exact', amount: 5, capacity: 10 }
  expect(constraintTrialChoices(input).choices.map(item => item.kind)).toEqual(['source'])
  input.configuration!.machines.r = { installed: 3, operatingUpper: 2 }
  const choice = constraintTrialChoices(input).choices.find(item => item.kind === 'operation')!
  expect(choice.change).toEqual({ kind: 'operation', nodeId: 'r', upper: 2 })
  expect(choice.unit).toBe('operating_equivalent')
})

it('offers one entry per shared capacity pool in quantity units', () => {
  const input = compilerFixture()
  for (const id of ['a', 'b']) {
    input.recipes.r.inputs.push({ portId: id, category: 'item', id: 'service', amount: 1, routing_mode: 'global' })
    input.configuration!.ports[portKey('r', id)] = { scopeId: 'document', busId: 'pool', semantics: { kind: 'capacity', available: 5 } }
  }
  const choices = constraintTrialChoices(input).choices.filter(item => item.kind === 'capacity')
  expect(choices).toHaveLength(1)
  expect(choices[0]).toMatchObject({ unit: '个', resourceId: 'item:service', nodeIds: ['r'] })
})
