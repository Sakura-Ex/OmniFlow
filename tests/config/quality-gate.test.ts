import { expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { globSync, mkdtempSync, readFileSync, rmSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))

it.each(['src/nonexistent-quality-gate.test.ts', 'src/../tests/config/eslint-boundaries.test.ts'])(
  'fails visibly instead of silently omitting a requested test: %s',
  selected => {
    const artifacts = path.join(root, 'artifacts')
    mkdirSync(artifacts, { recursive: true })
    const output = mkdtempSync(path.join(artifacts, 'quality-contract-'))
    if (!output.startsWith(artifacts + path.sep))
      throw new Error('Unexpected test output directory')
    try {
      const result = spawnSync(
        process.execPath,
        ['scripts/quality-gate.mjs', '--test', selected, '--output', output],
        { cwd: root, encoding: 'utf8' },
      )
      expect(result.status).toBe(1)
      const report = JSON.parse(readFileSync(path.join(output, 'summary.json'), 'utf8'))
      expect(report).toMatchObject({ status: 'fail', phase: 'tool-error' })
      expect(report.error).toBeTruthy()
    } finally {
      // mkdtemp is constrained to this workspace's disposable artifact directory.
      rmSync(output, { recursive: true, force: true })
    }
  },
)

it.each([false, true])(
  'discovers every maintained test once with independent budgets (coverage=%s)',
  async coverage => {
    const { createVitest } = await import('vitest/node')
    const { testExecutionBudget } =
      await import('../../scripts/validation/test-execution-budget.mts')
    const runner = await createVitest({
      root,
      watch: false,
      run: true,
      coverage: { enabled: coverage },
    })
    try {
      const specifications = await runner.globTestSpecifications()
      const expected = globSync(
        [
          'src/**/*.test.{ts,tsx}',
          'tests/config/**/*.test.ts',
          'tests/coverage-contracts/**/*.test.ts',
        ],
        { cwd: root },
      )
        .map(file => path.resolve(root, file))
        .sort()
      expect(specifications.map(spec => path.resolve(spec.moduleId)).sort()).toEqual(expected)
      const budget = testExecutionBudget()
      expect(
        runner.projects.map(project => ({
          name: project.name,
          workers: project.config.maxWorkers,
          timeout: project.config.testTimeout,
          hookTimeout: project.config.hookTimeout,
          order: project.config.sequence.groupOrder,
          isolate: project.config.isolate,
        })),
      ).toEqual([
        {
          name: 'source',
          workers: budget.sourceMaxWorkers,
          timeout: 5_000,
          hookTimeout: 10_000,
          order: 0,
          isolate: true,
        },
        {
          name: 'infrastructure',
          workers: budget.infrastructureMaxWorkers,
          timeout: 60_000,
          hookTimeout: 30_000,
          order: 1,
          isolate: true,
        },
      ])
      const packageScripts = JSON.parse(
        readFileSync(path.join(root, 'package.json'), 'utf8'),
      ).scripts
      expect(packageScripts.test).toBe('vitest run')
      expect(packageScripts['test:coverage']).toBe('vitest run --coverage')
      expect(packageScripts['quality:check']).toBe('node scripts/quality-gate.mjs')
    } finally {
      await runner.close()
    }
  },
)
