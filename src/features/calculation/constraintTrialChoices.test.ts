import { describe, expect, it } from 'vitest'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { splitterFixture } from '../../../fixtures/compiler/splitterCases'
import { fixtureValue } from '../../../fixtures/assertions'
import { splitterNode } from '../../../fixtures/graphNodes'
import { constraintTrialChoices, constraintTrialInstallation } from './constraintTrialChoices'
import { portKey } from '@/common/utils/portAddress'
import { installationInputs } from '../../../fixtures/compiler/installationCases'
import solverResponses from '../../../fixtures/compiler/installation-responses.json'
import { LPResponseSchema } from '@/common/types/lp'
import { compileNetwork } from './networkCompiler'

it('uses verified fractional and fixed installation evidence and leaves absent solutions unknown', () => {
  for (const { id, input } of installationInputs(compilerFixture)) {
    const model = compileNetwork(input)
    const response = LPResponseSchema.parse(
      fixtureValue(solverResponses.find(item => item.id === id)).response,
    )
    const before = structuredClone(response)
    const [row] = constraintTrialInstallation(model, response)
    expect(fixtureValue(row).nodeId).toBe('r')
    if (id.startsWith('T14'))
      expect(fixtureValue(row).quantities).toMatchObject({
        planned_installed: 2,
        existing_installed: null,
        additional_installed: null,
        utilization: 0.6,
      })
    else if (id.startsWith('T18'))
      expect(fixtureValue(row).quantities).toMatchObject({
        fixed_installed: 100,
        planned_installed: 100,
        utilization: 0.6,
      })
    else
      expect(fixtureValue(row).quantities?.planned_installed).toBe(id.includes('-fixed-') ? 3 : 0)
    expect(response).toEqual(before)
    expect(
      fixtureValue(constraintTrialInstallation(model, { ...response, solution: null })[0])
        .quantities,
    ).toBeNull()
    // Existing inventory changes presentation only, not the solved mathematical model.
    const { quantities } = fixtureValue(row)
    if (quantities === null) throw new Error('Expected installation quantities')
    model.configuration.machines.r = {
      ...model.configuration.machines.r,
      installed: quantities.fixed_installed ?? null,
      operatingUpper: null,
      existing: 1,
    }
    expect(
      fixtureValue(constraintTrialInstallation(model, response)[0]).quantities
        ?.additional_installed,
    ).toBe(Math.max(0, fixtureValue(quantities.planned_installed) - 1))
  }
})

describe('invalid direct trial installation inputs', () => {
  /**
   * Compile an installation fixture for trial quantity choices.
   * @returns Compiled installation model and matching accepted solver result.
   */
  const trialFixture = () => {
    const { id, input } = fixtureValue(installationInputs(compilerFixture)[0])
    const model = compileNetwork(input)
    const response = LPResponseSchema.parse(
      fixtureValue(solverResponses.find(item => item.id === id)).response,
    )
    const { values } = fixtureValue(response.solution ?? undefined)
    return { model, response, values }
  }

  it('rejects a short vector even when the operation value is present', () => {
    const { model, response, values } = trialFixture()
    values.pop()
    expect(() => constraintTrialInstallation(model, response)).toThrow(
      `Solution vector has ${values.length} values for ${model.request.variables.length} compiled columns`,
    )
  })

  it.each([false, true])('rejects a missing operation value with inherited=%s', inherited => {
    const { model, response, values } = trialFixture()
    const column = model.provenance.variables.findIndex(origin => origin.kind === 'operation')
    const operation = fixtureValue(values[column])
    Reflect.deleteProperty(values, column)
    if (inherited) {
      const prototype = { [column]: operation }
      Object.setPrototypeOf(prototype, Array.prototype)
      Object.setPrototypeOf(values, prototype)
    }
    expect(() => constraintTrialInstallation(model, response)).toThrow(
      `Solution value is missing at column ${column}`,
    )
  })
})

it('offers finite adjustable constraints and excludes exact delivery and unbounded operation', () => {
  const input = compilerFixture()
  fixtureValue(fixtureValue(input.configuration).ports[portKey('t', 't')]).boundary = {
    kind: 'delivery',
    mode: 'exact',
    amount: 5,
    capacity: 10,
  }
  expect(constraintTrialChoices(input).choices.map(item => item.kind)).toEqual(['source'])
  fixtureValue(input.configuration).machines.r = { installed: 3, operatingUpper: 2 }
  const choice = fixtureValue(
    constraintTrialChoices(input).choices.find(item => item.kind === 'operation'),
  )
  expect(choice.change).toEqual({ kind: 'operation', nodeId: 'r', upper: 2 })
  expect(choice.unit).toBe('operating_equivalent')
})

it('lists finite splitter throughput and each explicit boundary in compiled column order', () => {
  const input = splitterFixture()
  splitterNode(input.nodes.find(node => node.id === 'f')).data.capacity = 2.5
  const configuration = fixtureValue(input.configuration)
  const source = portKey('s', 's'),
    delivery = portKey('t', 't'),
    spill = portKey('u', 'u')
  fixtureValue(configuration.ports[delivery]).boundary = {
    kind: 'delivery',
    mode: 'at_least',
    amount: 0.5,
    capacity: 1,
  }
  fixtureValue(configuration.ports[spill]).boundary = { kind: 'spill', capacity: 3 }
  const before = structuredClone(input)

  const { model, choices } = constraintTrialChoices(input)

  expect(choices).toEqual([
    {
      id: 'splitter:f',
      kind: 'splitter',
      change: { kind: 'splitter', nodeId: 'f', upper: 2.5 },
      nodeIds: ['f'],
      resourceId: 'item:ore',
      unit: '个/s',
    },
    {
      id: `source:${source}`,
      kind: 'source',
      change: { kind: 'boundary', portKey: source, upper: 10 },
      nodeIds: ['s'],
      resourceId: 'item:ore',
      unit: '个/s',
    },
    {
      id: `delivery:${delivery}`,
      kind: 'delivery',
      change: { kind: 'boundary', portKey: delivery, upper: 1 },
      nodeIds: ['t'],
      resourceId: 'item:ore',
      unit: '个/s',
    },
    {
      id: `spill:${spill}`,
      kind: 'spill',
      change: { kind: 'boundary', portKey: spill, upper: 3 },
      nodeIds: ['u'],
      resourceId: 'item:ore',
      unit: '个/s',
    },
  ])
  expect(model.request.variables).toEqual([
    { id: 'splitter:f', lower: 0, upper: 2.5 },
    { id: `source:${source}`, lower: 0, upper: 10 },
    { id: `delivery:${delivery}`, lower: 0.5, upper: 1 },
    { id: `spill:${spill}`, lower: 0, upper: 3 },
  ])
  expect(input).toEqual(before)
})

it('offers one entry per shared capacity pool in quantity units', () => {
  const input = compilerFixture()
  for (const id of ['a', 'b']) {
    fixtureValue(input.recipes.r).inputs.push({
      portId: id,
      category: 'item',
      id: 'service',
      amount: 1,
      routing_mode: 'global',
    })
    fixtureValue(input.configuration).ports[portKey('r', id)] = {
      scopeId: 'document',
      busId: 'pool',
      semantics: { kind: 'capacity', available: 5 },
    }
  }
  const choices = constraintTrialChoices(input).choices.filter(item => item.kind === 'capacity')
  expect(choices).toHaveLength(1)
  expect(choices[0]).toMatchObject({ unit: '个', resourceId: 'item:service', nodeIds: ['r'] })
})
