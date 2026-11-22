import { describe, expect, it } from 'vitest'
import { selectQualityTests } from '../../scripts/validation/quality-test-selection.mjs'

describe('quality test selection', () => {
  it('needs no Vitest suites for maintained Markdown or an empty change set', () => {
    const empty = { full: false, configTests: [], sourceFiles: [] }
    expect(selectQualityTests([])).toEqual(empty)
    expect(selectQualityTests(['README.md', 'AGENTS.md', 'docs/testing/quality.md'])).toEqual(empty)
  })

  it('selects source tests explicitly and combines source paths with direct contracts', () => {
    const changedTest = 'src/common/utils/id.test.ts'
    expect(selectQualityTests([changedTest])).toEqual({
      full: false,
      configTests: [],
      sourceFiles: [changedTest],
    })

    const source = 'src/features/calculation/graphPorts.ts'
    const contract = 'tests/config/graph-node-types.test.ts'
    const selected = selectQualityTests([source, changedTest, source, contract])
    expect(selected.full).toBe(false)
    expect(selected.sourceFiles).toEqual([changedTest, source])
    expect(selected.configTests).not.toContain('tests/config/eslint-boundaries.test.ts')
    expect(selected.configTests).toContain('tests/config/port-address-dependencies.test.ts')
    expect(selected.configTests.filter(file => file === contract)).toHaveLength(1)
  })

  it.each(['eslint.strict.config.js', 'eslint.strict-suppressions.json'])(
    'checks lint behavior and blocking gate wiring for %s',
    file => {
      expect(selectQualityTests([file])).toEqual({
        full: false,
        configTests: [
          'tests/config/eslint-boundaries.test.ts',
          'tests/config/quality-gate.test.ts',
        ],
        sourceFiles: [],
      })
    },
  )

  it('selects transitive review-metrics and coverage contracts for their tools', () => {
    expect(selectQualityTests(['scripts/validation/bundle-size.mjs']).configTests).toEqual([
      'tests/config/bundle-size.test.ts',
      'tests/config/review-metrics-wiring.test.ts',
      'tests/config/review-metrics.test.ts',
    ])
    expect(
      selectQualityTests([
        'scripts/validation/python-coverage-helper.py',
        'tests/coverage-contracts/coverage-gate.test.ts',
      ]).configTests,
    ).toEqual([
      'tests/coverage-contracts/coverage-gate.test.ts',
      'tests/coverage-contracts/python-coverage-gate.test.ts',
    ])
  })

  it.each([
    'vite.config.ts',
    'src/vite-env.d.ts',
    'backend/solver/service.py',
    'scripts/validation/production-source-paths.mjs',
    'scripts/validation/unknown.mjs',
  ])('runs all suites for shared or unclassified input %s', file => {
    const known = ['src/a.ts', 'tests/coverage-contracts/python-coverage-gate.test.ts']
    expect(selectQualityTests(['README.md', ...known, file])).toEqual({
      ...selectQualityTests(known),
      full: true,
    })
  })
  it('traces product tests that import shared helpers and typed fixtures', () => {
    const paths = ['fixtures/graphNodes.ts', 'tests/helpers/reactDom.ts']
    expect(selectQualityTests(paths)).toEqual({ full: true, configTests: [], sourceFiles: paths })
  })
})
