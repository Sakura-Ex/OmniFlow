import { describe, expect, it } from 'vitest'
import type { LPResponse } from '@/common/types/lp'
import { splitterFixture } from '../../../fixtures/compiler/splitterCases'
import { splitterNode } from '../../../fixtures/graphNodes'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { compileNetwork, type CompiledNetwork } from './networkCompiler'
import { mapCalculationResult } from './results/calculationResult'
import { computeCapexList } from './capEx'
import { runModifierPipeline } from '@/features/modifier/modifier.pipeline'
import { portKey } from '@/common/utils/portAddress'
import { installationInputs } from '../../../fixtures/compiler/installationCases'
import solverResponses from '../../../fixtures/compiler/installation-responses.json'
import { LPResponseSchema } from '@/common/types/lp'
import { buildStartupChecklist } from './installation'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import { constraintTrialInstallation } from './constraintTrialChoices'
import { fixtureValue } from '../../../fixtures/assertions'

/**
 * Build synthetic evidence for isolated projection tests, not response validation.
 * @param model - Compiled mathematical model.
 * @param values - Exact fixture vector.
 * @returns Partial response fixture; callers may vary evidence to probe snapping.
 */
function response(model: CompiledNetwork, values: number[]): LPResponse {
  return {
    status: 'limit_reached',
    solution: {
      variable_ids: model.request.variables.map(variable => variable.id),
      values,
      feasibility: {
        passed: true,
        absolute_tolerance: 1e-7,
        relative_tolerance: 1e-9,
        max_violation: 0,
        bound_slacks: model.request.variables.map((variable, index) => ({
          variable_id: variable.id,
          value: values[index],
          lower_slack: values[index],
          upper_slack:
            variable.upper === null ? null : variable.upper - fixtureValue(values[index]),
          tolerance: 1e-7,
          violation: 0,
          passed: true,
        })),
        row_residuals: model.request.equalities.row_ids.map((row_id, index) => ({
          row_id,
          kind: 'equality',
          rhs: model.request.equalities.rhs[index],
          activity: model.request.equalities.rhs[index],
          residual: 0,
          slack: null,
          tolerance: 1e-7,
          violation: 0,
          passed: true,
        })),
      },
    },
    diagnostics: [],
  } as unknown as LPResponse
}

describe('installation, operation and startup', () => {
  const projections = {
    /**
     * Extract machine rows from the normal result projection.
     * @param model - Compiled model supplying node IDs and origin data.
     * @param solved - Matching solver evidence with installation quantities.
     * @returns Node results carrying a recommended installation count.
     */
    normal: (model: CompiledNetwork, solved: LPResponse) =>
      Object.values(fixtureValue(mapCalculationResult(model, solved).node_results)).filter(
        row => row.recommended_installed !== undefined,
      ),
    /**
     * Extract machine quantities from the trial projection.
     * @param model - Compiled model supplying machine and variable origins.
     * @param solved - Matching solver evidence with installation quantities.
     * @returns Installation quantities from the trial projection.
     */
    trial: (model: CompiledNetwork, solved: LPResponse) =>
      constraintTrialInstallation(model, solved).map(row => {
        if (row.quantities === null) throw new Error('Expected installation quantities')
        return row.quantities
      }),
  }

  describe.each(Object.entries(projections))('%s installation projection', (_, project) => {
    it('retains legacy installation when no explicit machine policy exists', () => {
      const input = compilerFixture()
      const recipe = fixtureValue(input.recipes.r)
      recipe.mode = 'limit'
      recipe.manual_machines = 3
      const model = compileNetwork(input)
      expect(model.configuration.machines.r).toBeUndefined()
      const solved = response(model, [1.2, 1.2, 1.2])
      expect(project(model, solved)[0]).toMatchObject({
        recommended_installed: 2,
        fixed_installed: 3,
        planned_installed: 3,
      })
    })

    it('reports the missing captured recipe even for an idle operation', () => {
      const model = compileNetwork(compilerFixture())
      delete model.recipeDefinitions.r
      const solved = response(
        model,
        model.request.variables.map(() => 0),
      )
      expect(() => project(model, solved)).toThrow('Missing compiled recipe for operation: r')
    })

    it.each([
      {
        name: 'bound tolerance boundary',
        boundScale: 1,
        equalityScale: 1,
        inequalityScale: 1,
        expected: 1,
      },
      {
        name: 'bound tolerance exceeded',
        boundScale: 0.5,
        equalityScale: 1,
        inequalityScale: 1,
        expected: 2,
      },
      {
        name: 'scaled equality exceeded',
        boundScale: 1,
        equalityScale: 0.5,
        inequalityScale: 1,
        expected: 2,
      },
      {
        name: 'scaled inequality exceeded',
        boundScale: 1,
        equalityScale: 1,
        inequalityScale: 0.5,
        expected: 2,
      },
    ])(
      'preserves $name with reordered residual identities',
      ({ boundScale, equalityScale, inequalityScale, expected }) => {
        const model = compileNetwork(compilerFixture())
        const value = 1.0000001,
          delta = value - 1
        // This coefficient rounds multiplication down: dividing tolerance by it
        // instead would reject the inclusive boundary despite identical inputs.
        const coefficient = 5 / 997
        expect((coefficient * delta) / coefficient).toBeLessThan(delta)
        model.request.equalities = {
          row_ids: ['eq'],
          rhs: [0],
          entries: [{ row: 0, col: 0, value: -coefficient }],
        }
        model.request.inequalities = {
          row_ids: ['ineq'],
          rhs: [0],
          entries: [{ row: 0, col: 0, value: 4096 }],
        }
        const solved = response(model, [value, value, value])
        fixtureValue(requireSolution(solved.solution).feasibility.bound_slacks[0]).tolerance =
          delta * boundScale
        const row = fixtureValue(requireSolution(solved.solution).feasibility.row_residuals[0])
        requireSolution(solved.solution).feasibility.row_residuals = [
          { ...row, row_id: 'objective-lock', tolerance: 0 },
          { ...row, row_id: 'ineq', kind: 'inequality', tolerance: 4096 * delta * inequalityScale },
          { ...row, row_id: 'eq', tolerance: coefficient * delta * equalityScale },
        ]
        expect(fixtureValue(project(model, solved)[0]).recommended_installed).toBe(expected)
        const otherResponse = structuredClone(solved)
        fixtureValue(
          requireSolution(otherResponse.solution).feasibility.bound_slacks[0],
        ).tolerance = 0
        expect(fixtureValue(project(model, otherResponse)[0]).recommended_installed).toBe(2)
      },
    )

    it('keeps missing incident evidence unsafe, and handles unconnected, idle and negative loads', () => {
      const model = compileNetwork(compilerFixture())
      const solved = response(model, [1, 1, 1])
      requireSolution(solved.solution).feasibility.row_residuals = []
      // For a near integer, missing evidence must not turn into zero tolerance.
      requireSolution(solved.solution).values[0] = 1.00000001
      expect(fixtureValue(project(model, solved)[0]).recommended_installed).toBe(2)
      model.request.equalities.entries = []
      expect(fixtureValue(project(model, solved)[0]).recommended_installed).toBe(1)
      fixtureValue(solved.solution ?? undefined).feasibility.bound_slacks = []
      expect(fixtureValue(project(model, solved)[0]).recommended_installed).toBe(2)
      for (const value of [0, -1]) {
        requireSolution(solved.solution).values[0] = value
        expect(project(model, solved)[0]).toMatchObject({
          recommended_installed: 0,
          utilization: null,
        })
      }
    })

    it('reads sparse columns and residual identities at linear growth across all machines in each mapping', () => {
      for (const count of [12, 24]) {
        const input = compilerFixture(),
          template = structuredClone(input)
        input.nodes = []
        input.edges = []
        input.recipes = {}
        fixtureValue(input.configuration).ports = {}
        for (let i = 0; i < count; i++) {
          const suffix = `-${i}`
          input.nodes.push(
            ...structuredClone(template.nodes).map(node => ({ ...node, id: node.id + suffix })),
          )
          input.edges.push(
            ...template.edges.map(edge => ({
              ...edge,
              id: edge.id + suffix,
              source: edge.source + suffix,
              target: edge.target + suffix,
            })),
          )
          input.recipes[`r${suffix}`] = structuredClone(fixtureValue(template.recipes.r))
          for (const [key, config] of Object.entries(fixtureValue(template.configuration).ports)) {
            const [node, port] = JSON.parse(key) as [string, string]
            fixtureValue(input.configuration).ports[JSON.stringify([node + suffix, port])] =
              structuredClone(config)
          }
        }
        const model = compileNetwork(input)
        const solved = response(
          model,
          model.request.variables.map(() => 1),
        )
        let columns = 0,
          identities = 0
        for (const kind of ['equalities', 'inequalities'] as const)
          for (const entry of model.request[kind].entries) {
            const col = entry.col
            Object.defineProperty(entry, 'col', {
              /**
               * Count reads of the fixture's solver column.
               * @returns The fixture column index after incrementing the access count.
               */
              get() {
                columns++
                return col
              },
            })
          }
        for (const row of requireSolution(solved.solution).feasibility.row_residuals) {
          const id = row.row_id
          Object.defineProperty(row, 'row_id', {
            /**
             * Count reads of the fixture identity.
             * @returns The fixture identity after incrementing the access count.
             */
            get() {
              identities++
              return id
            },
          })
        }
        expect(project(model, solved).map(row => row.recommended_installed)).toEqual(
          Array(count).fill(1),
        )
        const nonzeros =
          model.request.equalities.entries.length + model.request.inequalities.entries.length
        expect(columns).toBeLessThanOrEqual(2 * nonzeros)
        expect(identities).toBeLessThanOrEqual(
          2 * requireSolution(solved.solution).feasibility.row_residuals.length,
        )
      }
    })
  })

  it('does not inspect installation indexes when either mapping has no solution', () => {
    const model = compileNetwork(compilerFixture())
    Object.defineProperty(model.request.equalities, 'entries', {
      /** Fail if the result path prepares an unnecessary index. */
      get() {
        throw new Error('Unexpected index preparation')
      },
    })
    const absent: LPResponse = {
      ...response(
        model,
        model.request.variables.map(() => 0),
      ),
      solution: null,
    }
    expect(mapCalculationResult(model, absent).has_verified_solution).toBe(false)
    expect(mapCalculationResult(model, absent).node_results).toEqual({})
    expect(constraintTrialInstallation(model, absent)).toEqual([{ nodeId: 'r', quantities: null }])
  })

  it.each<[string, string, string]>([
    ['a', 'b', 'c'],
    ['z', 'x', 'y'],
  ])(
    'matches independent graph closure after renaming %s/%s/%s and reversing enumeration',
    (...ids) => {
      for (let mask = 0; mask < 512; mask++) {
        const links = ids.flatMap((a, i) =>
          ids.flatMap((b, j) => (mask & (1 << (i * 3 + j)) ? [[a, b]] : [])),
        )
        const reach = ids.map(a => ids.map(b => links.some(([s, t]) => s === a && t === b)))
        for (let k = 0; k < 3; k++)
          for (let i = 0; i < 3; i++)
            for (let j = 0; j < 3; j++)
              fixtureValue(reach[i])[j] ||=
                fixtureValue(fixtureValue(reach[i])[k]) && fixtureValue(fixtureValue(reach[k])[j])
        const expected: string[][] = []
        for (let i = 0; i < 3; i++)
          if (fixtureValue(reach[i])[i] && !expected.flat().includes(fixtureValue(ids[i])))
            expected.push(
              ids.filter((_, j) => fixtureValue(reach[i])[j] && fixtureValue(reach[j])[i]),
            )
        for (const ordered of [ids, [...ids].reverse()]) {
          const model = {
            environment: DEFAULT_UNIT_SNAPSHOT,
            recipes: {},
            provenance: { variables: ordered.map(nodeId => ({ kind: 'operation', nodeId })) },
            nets: links.map((_, i) => ({ id: String(i), semantics: 'flow' })),
            ports: links.flatMap(([source, target], i) => [
              { nodeId: source, netId: String(i), coefficient: 1, direction: 'output' },
              { nodeId: target, netId: String(i), coefficient: 1, direction: 'input' },
            ]),
          } as unknown as CompiledNetwork
          /**
           * Sort component members and components for order-independent comparison.
           * @param components - Sets of node IDs grouped by component.
           * @returns Copies sorted within and across components for comparison.
           */
          const canonical = (components: string[][]) =>
            components
              .map(members => [...members].sort())
              .sort((a, b) =>
                (a[0] ?? '') < (b[0] ?? '') ? -1 : (a[0] ?? '') > (b[0] ?? '') ? 1 : 0,
              )
          expect(
            buildStartupChecklist(
              model,
              Object.fromEntries(ids.map(id => [id, { operating_equivalent: 1 }])),
              {},
            ).cycles,
            `graph ${mask}`,
          ).toEqual(canonical(expected))
          // With the third node idle, only direct self-loops or the two opposite
          // edges can form a cycle; paths through that idle node are excluded.
          /**
           * Check for the directed edge in the fixture.
           * @param source - Source node ID of the queried edge.
           * @param target - Target node ID of the queried edge.
           * @returns Whether a fixture link has that direction.
           */
          const has = (source: string, target: string) =>
            links.some(([s, t]) => s === source && t === target)
          const activePair =
            has(ids[0], ids[1]) && has(ids[1], ids[0])
              ? [[ids[0], ids[1]]]
              : ids
                  .slice(0, 2)
                  .filter(id => has(id, id))
                  .map(id => [id])
          expect(
            buildStartupChecklist(
              model,
              Object.fromEntries(
                ids.map((id, i) => [
                  id,
                  { operating_equivalent: i === 2 ? 0 : 1, planned_installed: 1 },
                ]),
              ),
              {},
            ).cycles,
          ).toEqual(canonical(activePair))
          expect(
            buildStartupChecklist(
              model,
              Object.fromEntries(
                ids.map(id => [id, { operating_equivalent: 0, planned_installed: 1 }]),
              ),
              {},
            ).cycles,
          ).toEqual([])
        }
      }
    },
  )

  it.each([0, 0.4])('uses positive active flow branches through splitters (ratio=%s)', ratio => {
    const input = splitterFixture()
    const recipe = structuredClone(fixtureValue(compilerFixture().recipes.r))
    fixtureValue(recipe.outputs[0]).id = 'ore'
    input.nodes = input.nodes.filter(node => node.id === 'f')
    input.nodes.push(
      ...['a', 'b'].map(id => ({
        id,
        type: 'recipeNode' as const,
        position: { x: 0, y: 0 },
        data: {},
      })),
    )
    input.recipes = { a: structuredClone(recipe), b: structuredClone(recipe) }
    fixtureValue(input.configuration).ports = {
      [portKey('b', 'in')]: {
        scopeId: 'document',
        busId: 'default',
        semantics: { kind: 'flow' },
        boundary: { kind: 'source', capacity: 0 },
      },
    }
    const splitter = splitterNode(fixtureValue(input.nodes[0]))
    fixtureValue(splitter.data.outputs[0]).ratio = ratio
    fixtureValue(splitter.data.outputs[1]).ratio = 1 - ratio
    input.edges = [
      { id: 'af', source: 'a', sourceHandle: 'out', target: 'f', targetHandle: 'in' },
      { id: 'fb', source: 'f', sourceHandle: 'a', target: 'b', targetHandle: 'in' },
      { id: 'ba', source: 'b', sourceHandle: 'out', target: 'a', targetHandle: 'in' },
    ]
    const model = compileNetwork(input),
      before = structuredClone(model)
    for (const throughput of [0, 1]) {
      const results = {
        a: { operating_equivalent: 1 },
        b: { operating_equivalent: 1 },
        f: { port_throughputs: { in: throughput } },
      }
      expect(buildStartupChecklist(model, results, model.recipeDefinitions)).toEqual({
        status: 'needs_confirmation',
        catalysts: [],
        preheat: [],
        cycles: throughput > 0 && ratio > 0 ? [['a', 'b', 'f']] : [],
      })
    }
    // This exported projection accepts partial presentation records: missing
    // operation/throughput evidence must not invent an active cycle.
    expect(
      buildStartupChecklist(model, { a: { operating_equivalent: 1 } }, model.recipeDefinitions)
        .cycles,
    ).toEqual([])
    expect(model).toEqual(before)
  })

  it.each(['flow', 'capacity', 'state'] as const)(
    'only follows flow nets when building startup cycles (%s)',
    kind => {
      const input = compilerFixture()
      const recipe = structuredClone(fixtureValue(input.recipes.r))
      fixtureValue(recipe.outputs[0]).id = 'ore'
      input.nodes = ['b', 'a'].map(id => ({
        id,
        type: 'recipeNode',
        position: { x: 0, y: 0 },
        data: {},
      }))
      input.recipes = { a: structuredClone(recipe), b: structuredClone(recipe) }
      fixtureValue(input.configuration).ports = {}
      input.edges = [
        ['a', 'b'],
        ['b', 'a'],
      ].map(([source, target], i) => ({
        id: String(i),
        source: fixtureValue(source),
        target: fixtureValue(target),
        sourceHandle: 'out',
        targetHandle: 'in',
      }))
      const semantics =
        kind === 'flow'
          ? { kind }
          : kind === 'capacity'
            ? { kind, available: 2 }
            : { kind, actual: 1 }
      for (const node of input.nodes)
        for (const port of ['in', 'out'])
          fixtureValue(input.configuration).ports[portKey(node.id, port)] = {
            scopeId: 'document',
            busId: 'default',
            semantics,
          }
      const model = compileNetwork(input)
      expect(
        buildStartupChecklist(
          model,
          { a: { operating_equivalent: 1 }, b: { operating_equivalent: 1 } },
          model.recipeDefinitions,
        ).cycles,
      ).toEqual(kind === 'flow' ? [['a', 'b']] : [])
    },
  )
  it('orders disjoint active cycles by UTF-16 members regardless of node and edge enumeration', () => {
    const input = compilerFixture()
    const recipe = structuredClone(fixtureValue(input.recipes.r))
    fixtureValue(recipe.outputs[0]).id = 'ore'
    const ids = ['\uE000', 'a-2', 'z', 'Z', 'a', '\u{10000}', 'a-1']
    input.nodes = ids.map(id => ({ id, type: 'recipeNode', position: { x: 0, y: 0 }, data: {} }))
    input.recipes = Object.fromEntries(ids.map(id => [id, structuredClone(recipe)]))
    fixtureValue(input.configuration).ports = {}
    const links: [string, string][] = [
      ['z', 'a'],
      ['a', 'z'],
      ['a-2', 'a-1'],
      ['a-1', 'a-2'],
      ['\uE000', '\u{10000}'],
      ['\u{10000}', '\uE000'],
      ['Z', 'Z'],
    ]
    input.edges = links.map(([source, target], index) => ({
      id: `cycle-${index}`,
      source,
      target,
      sourceHandle: 'out',
      targetHandle: 'in',
    }))
    const results = Object.fromEntries(ids.map(id => [id, { operating_equivalent: 1 }]))
    for (const reverse of [false, true]) {
      const model = compileNetwork({
        ...input,
        nodes: reverse ? [...input.nodes].reverse() : input.nodes,
        edges: reverse ? [...input.edges].reverse() : input.edges,
      })
      expect(buildStartupChecklist(model, results, input.recipes).cycles).toEqual([
        ['Z'],
        ['a', 'z'],
        ['a-1', 'a-2'],
        ['\u{10000}', '\uE000'],
      ])
    }
  })
  it.each(installationInputs(compilerFixture))(
    'projects actual solver evidence for $id',
    ({ id, input }) => {
      const model = compileNetwork(input)
      const solved = LPResponseSchema.parse(
        fixtureValue(solverResponses.find(item => item.id === id)).response,
      )
      expect(solved.compiler_fingerprint).toBe(model.fingerprint)
      expect(requireSolution(solved.solution).feasibility.passed).toBe(true)
      const result = mapCalculationResult(model, solved)
      if (id.startsWith('T14')) {
        expect(fixtureValue(result.node_results).r).toMatchObject({
          operating_equivalent: 1.2,
          recommended_installed: 2,
          planned_installed: 2,
          utilization: 0.6,
        })
        expect(result.bom).toEqual({ 'item:catalyst': 2 })
      } else if (id.startsWith('T24')) {
        expect(fixtureValue(fixtureValue(result.node_results).r).operating_equivalent).toBe(0)
        expect(result.bom).toEqual(id.includes('-fixed-') ? { 'item:catalyst': 3 } : {})
      } else {
        expect(fixtureValue(result.node_results).r).toMatchObject({
          operating_equivalent: 60,
          fixed_installed: 100,
          utilization: 0.6,
        })
        expect(
          fixtureValue(requireSolution(solved.solution).feasibility.bound_slacks[0]).upper_slack,
        ).toBe(40)
        expect(result.system_spills).toEqual({})
      }
    },
  )
  it('T14 uses 1.2 operation, two installed, 60% utilization and two catalysts', () => {
    const input = compilerFixture()
    fixtureValue(input.recipes.r).inputs.push({
      category: 'item',
      id: 'catalyst',
      portId: 'seed',
      amount: 1,
      consumable: false,
    })
    fixtureValue(input.configuration).machines.r = {
      installed: null,
      existing: 1,
      operatingUpper: null,
    }
    const model = compileNetwork(input),
      result = mapCalculationResult(model, response(model, [1.2, 1.2, 1.2]))
    expect(fixtureValue(result.node_results).r).toMatchObject({
      operating_equivalent: 1.2,
      recommended_installed: 2,
      planned_installed: 2,
      existing_installed: 1,
      additional_installed: 1,
      utilization: 0.6,
    })
    expect(result.bom).toEqual({ 'item:catalyst': 2 })
    expect(fixtureValue(fixtureValue(result.startup).catalysts[0]).canonicalAmount).toBe(2)
    expect(
      fixtureValue(fixtureValue(fixtureValue(result.node_results).r).port_throughputs).out,
    ).toBe(1.2)
  })
  it('T24 excludes idle automatic occupancy but charges fixed installed occupancy', () => {
    const input = compilerFixture()
    fixtureValue(input.recipes.r).inputs.push({
      category: 'item',
      id: 'catalyst',
      portId: 'seed',
      amount: 1,
      probability: 0,
    })
    let model = compileNetwork(input)
    expect(mapCalculationResult(model, response(model, [0, 0, 0])).bom).toEqual({})
    fixtureValue(input.configuration).machines.r = { installed: 3, operatingUpper: null }
    model = compileNetwork(input)
    expect(mapCalculationResult(model, response(model, [0, 0, 0])).bom).toEqual({
      'item:catalyst': 3,
    })
  })

  it('maps compiler-owned constant flow loads independently of operating equivalents', () => {
    const input = compilerFixture()
    fixtureValue(fixtureValue(input.recipes.r).inputs[0]).scaling = 'per_installed_machine'
    fixtureValue(input.configuration).machines.r = { installed: 3, operatingUpper: null }
    const model = compileNetwork(input)
    expect(model.ports.find(port => port.key === portKey('r', 'in'))).toMatchObject({
      semantics: 'flow',
      variable: null,
      constant: 3,
    })
    const values = model.provenance.variables.map(origin => (origin.kind === 'source' ? 3 : 1.25))
    const result = mapCalculationResult(model, response(model, values))
    expect(fixtureValue(fixtureValue(result.node_results).r).port_throughputs).toEqual({
      in: 3,
      out: 1.25,
    })
    expect(result.system_inputs).toEqual({ 'item:ore': 3 })
    expect(result.system_outputs).toEqual({ 'item:plate': 1.25 })
  })
  it('T19 rejects automatic fixed loads and explicit automatic override clears legacy limit', () => {
    const input = compilerFixture()
    fixtureValue(input.recipes.r).mode = 'limit'
    fixtureValue(input.recipes.r).manual_machines = 3
    fixtureValue(input.configuration).machines.r = { installed: null, operatingUpper: null }
    expect(fixtureValue(compileNetwork(input).request.variables[0]).upper).toBeNull()
    fixtureValue(fixtureValue(input.recipes.r).inputs[0]).scaling = 'per_installed_machine'
    expect(() => compileNetwork(input)).toThrow('Fixed installation required')
  })
  it('T12 identifies an active self-reproducing cycle and declared preheat without claiming startup', () => {
    const input = compilerFixture()
    input.nodes = input.nodes.filter(node => node.id === 'r')
    input.edges = [
      { id: 'cycle', source: 'r', target: 'r', sourceHandle: 'out', targetHandle: 'in' },
    ]
    fixtureValue(input.recipes.r).outputs[0] = {
      ...fixtureValue(fixtureValue(input.recipes.r).outputs[0]),
      id: 'ore',
      amount: 2,
    }
    fixtureValue(input.recipes.r).metadata.startup_requirement = 'Seed ore and preheat'
    fixtureValue(input.configuration).ports = {
      [portKey('r', 'out')]: {
        scopeId: 'document',
        busId: 'default',
        semantics: { kind: 'flow' },
        boundary: { kind: 'spill', capacity: null },
      },
    }
    const model = compileNetwork(input),
      result = mapCalculationResult(model, response(model, [1, 1]))
    expect(result.startup).toMatchObject({
      status: 'needs_confirmation',
      cycles: [['r']],
      preheat: [{ nodeId: 'r', requirement: 'Seed ore and preheat' }],
    })
  })
  it('counts explicit global occupancy once and retains final per-slot amounts', () => {
    const input = compilerFixture()
    fixtureValue(input.recipes.r).inputs = [
      {
        category: 'item',
        id: 'shared',
        portId: 'global',
        amount: 3,
        consumable: false,
        occupancy_basis: 'global',
      },
    ]
    const payload = runModifierPipeline(fixtureValue(input.recipes.r))
    expect(
      computeCapexList(
        { a: payload, b: payload },
        { a: { planned_installed: 2 }, b: { planned_installed: 5 } },
      ),
    ).toEqual({ 'item:shared': 3 })
  })
  it('projects each startup declaration in canonical units while retaining per-node startup and global BOM semantics', () => {
    const input = compilerFixture()
    input.environment = structuredClone(DEFAULT_UNIT_SNAPSHOT)
    fixtureValue(input.recipes.r).inputs.push(
      {
        category: 'item',
        id: 'catalyst',
        portId: 'kg',
        amount: 2,
        consumable: false,
        unit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }],
      },
      {
        category: 'item',
        id: 'catalyst',
        portId: 'grams',
        amount: 3,
        consumable: false,
        occupancy_basis: 'global',
        unit: [{ baseUnitId: 'g', exponent: 1 }],
      },
    )
    input.recipes.active = structuredClone(fixtureValue(input.recipes.r))
    input.recipes.idle = structuredClone(fixtureValue(input.recipes.r))
    input.nodes.push(
      ...['active', 'idle'].map(id => ({
        id,
        type: 'recipeNode' as const,
        position: { x: 0, y: 0 },
        data: {},
      })),
    )
    input.edges.push(
      ...['active', 'idle'].flatMap(id => [
        { id: `${id}-supply`, source: 's', sourceHandle: 's', target: id, targetHandle: 'in' },
        { id: `${id}-delivery`, source: id, sourceHandle: 'out', target: 't', targetHandle: 't' },
      ]),
    )
    const model = compileNetwork(input)
    const results = {
      r: { operating_equivalent: 1.2, planned_installed: 2 },
      active: { operating_equivalent: 1, planned_installed: 1 },
      idle: { operating_equivalent: 0, planned_installed: 3 },
    }
    const bom = computeCapexList(model.recipes, results, model.environment)
    const checklist = buildStartupChecklist(model, results, model.recipeDefinitions)
    expect(checklist.catalysts).toHaveLength(4)
    expect(checklist.catalysts).toEqual(
      expect.arrayContaining([
        { nodeId: 'r', resourceId: 'item:catalyst', canonicalAmount: 4000 },
        { nodeId: 'r', resourceId: 'item:catalyst', canonicalAmount: 3 },
        { nodeId: 'active', resourceId: 'item:catalyst', canonicalAmount: 2000 },
        { nodeId: 'active', resourceId: 'item:catalyst', canonicalAmount: 3 },
      ]),
    )
    // Fixed idle installations still contribute to BOM; startup is only for active nodes.
    expect(bom).toEqual({ 'item:catalyst': 12003 })
    expect(computeCapexList(model.recipes, results, model.environment)).toEqual(bom)
  })
  it('uses the captured unit scale and does not apply parallel slot scaling twice', () => {
    const input = compilerFixture()
    input.environment = structuredClone(DEFAULT_UNIT_SNAPSHOT)
    fixtureValue(input.environment.prefixes.find(prefix => prefix.id === 'k')).scale = 250
    Object.assign(fixtureValue(input.recipes.r), {
      system: 'gregtech',
      recipe_type_id: 'gt_electric',
      recipe_type_parameters: { eu_per_tick: 32 },
      metadata: {},
      recipe_type_configuration: { energyHatches: [{ tier: 'HV', amps: 1 }] },
      active_modifiers: [
        { instance_id: 'parallel', definition_id: 'gt_parallel', uiState: { parallelLimit: 4 } },
      ],
    })
    fixtureValue(input.recipes.r).inputs.push(
      {
        category: 'item',
        id: 'tool',
        portId: 'tool',
        amount: 2,
        consumable: false,
        scaling: 'per_parallel_slot',
        unit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }],
      },
      {
        category: 'item',
        id: 'chassis',
        portId: 'chassis',
        amount: 1,
        consumable: false,
        scaling: 'per_installed_machine',
      },
    )
    fixtureValue(input.configuration).ports[portKey('r', 'utility-gt_energy')] = {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'flow' },
      boundary: { kind: 'source', capacity: null },
    }
    const model = compileNetwork(input),
      results = { r: { operating_equivalent: 1, planned_installed: 3 } }
    expect(fixtureValue(model.recipes.r).actual_parallel).toBe(4)
    expect(fixtureValue(model.recipes.r).bom_occupancy.map(entry => entry.amount)).toEqual([8, 1])
    expect(buildStartupChecklist(model, results, model.recipeDefinitions).catalysts).toEqual([
      { nodeId: 'r', resourceId: 'item:tool', canonicalAmount: 6000 },
      { nodeId: 'r', resourceId: 'item:chassis', canonicalAmount: 3 },
    ])
    expect(computeCapexList(model.recipes, results, model.environment)).toEqual({
      'item:tool': 6000,
      'item:chassis': 3,
    })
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
