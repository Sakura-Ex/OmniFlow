import { expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  globSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  symlinkSync,
} from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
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

it('runs the blocking quality gate once without another full ESLint job', () => {
  const workflow = readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8')
  expect(workflow.match(/^\s*run: npm run quality:check\s*$/gm)).toHaveLength(1)
  expect(workflow).not.toMatch(/^\s*(?:run:\s*)?(?:npm run (?:lint|audit:lint)|npx eslint)\b/m)
})

it.each([false, true])(
  'binds six gate steps, bootstrap trust and required evidence (tamper=%s)',
  tamper => {
    const fixture = mkdtempSync(path.join(os.tmpdir(), 'omniflow quality '))
    /** Write a file beneath the isolated quality-gate checkout. */
    const write = (file: string, text: string) => {
      mkdirSync(path.dirname(path.join(fixture, file)), { recursive: true })
      writeFileSync(path.join(fixture, file), text)
    }
    /** Run Git with the fixture’s local settings. */
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        [
          '-c',
          'core.autocrlf=false',
          '-c',
          'core.hooksPath=',
          '-c',
          'user.name=Quality Test',
          '-c',
          'user.email=quality@example.invalid',
          ...args,
        ],
        { cwd: fixture, stdio: 'pipe' },
      )
    try {
      const protectedFiles = [
        'scripts/validation/type-diagnostic-baseline.json',
        'scripts/validation/type-diagnostic-ratchet.mjs',
        'scripts/validation/diagnostic-syntax-identity.mjs',
        'scripts/validation/structure-baseline.json',
        'scripts/validation/structure-ratchet.mjs',
        'scripts/validation/structure-metrics.mjs',
        'scripts/validation/production-source-paths.mjs',
        'scripts/validation/get-state-calls.mjs',
        'scripts/quality-gate.mjs',
        'scripts/validation/quality-test-selection.mjs',
        'scripts/validation/changed-file-check.mjs',
        'scripts/format-source.mjs',
        'scripts/validation/test-execution-budget.mts',
        'vitest.config.ts',
        'eslint.config.js',
        'eslint.audit.config.js',
        'eslint.strict.config.js',
        'eslint.strict-suppressions.json',
        'tsconfig.audit.json',
        'tests/config/eslint-boundaries.test.ts',
        'tests/config/type-diagnostic-ratchet.test.ts',
        'tests/config/structure-ratchet.test.ts',
        'tests/config/quality-gate.test.ts',
        'package.json',
        '.github/workflows/ci.yml',
        '.prettierrc.json',
        '.prettierignore',
        '.gitattributes',
        '.gitignore',
      ]
      for (const file of protectedFiles) write(file, readFileSync(path.join(root, file), 'utf8'))
      write('.gitignore', 'node_modules/\nartifacts/\n')
      write('package.json', '{"type":"module"}\n')
      mkdirSync(path.join(fixture, 'node_modules'), { recursive: true })
      symlinkSync(
        path.join(root, 'node_modules/typescript'),
        path.join(fixture, 'node_modules/typescript'),
        'junction',
      )
      write('src/common/utils/healthy.ts', 'export const value = 1\n')
      const baseline =
        JSON.stringify(
          {
            schemaVersion: 3,
            metadata: { tool: 'structure', version: 3 },
            getStateCalls: 0,
            files: {},
          },
          null,
          2,
        ) + '\n'
      write('scripts/validation/structure-baseline.json', baseline)
      // Only expensive tools are stand-ins; Git, the gate and structure child remain real.
      write('scripts/validation/type-diagnostic-ratchet.mjs', 'process.exit(0)\n')
      symlinkSync(
        path.join(root, 'node_modules/prettier'),
        path.join(fixture, 'node_modules/prettier'),
        'junction',
      )
      write(
        'node_modules/eslint/bin/eslint.js',
        [
          "if (process.env.QUALITY_CONTRACT_MODE === 'tamper') {",
          "const fs = require('node:fs');",
          "for (const file of ['.prettierignore', '.gitattributes', '.gitignore']) fs.appendFileSync(file, '\\n# changed\\n')",
          '}',
        ].join('\n'),
      )
      write(
        'node_modules/vitest/vitest.mjs',
        [
          "import fs from 'node:fs'; import path from 'node:path'",
          'const args = process.argv.slice(2)',
          "const output = args.find(arg => arg.startsWith('--outputFile=')).slice('--outputFile='.length)",
          "const suites = args.includes('tests/config') ? ['tests/config/eslint-boundaries.test.ts'] : args.filter(arg => arg.endsWith('.test.ts'))",
          'fs.writeFileSync(output, JSON.stringify({testResults: suites.map(file => ({ name: path.resolve(file), assertionResults:',
          "process.env.QUALITY_CONTRACT_MODE === 'tamper' && file.endsWith('/structure-ratchet.test.ts') ? [] : [{status:'passed'}] }))}))",
        ].join('\n'),
      )
      git('init', '--quiet')
      git('add', '.', ':!scripts/validation/structure-baseline.json')
      git('commit', '--quiet', '-m', 'fixture before structure adoption')
      git('tag', 'fixture-base')
      /** Execute the quality gate and capture its result. */
      const run = (hash?: string, base = 'fixture-base') => {
        const result = spawnSync(
          process.execPath,
          [
            'scripts/quality-gate.mjs',
            '--output',
            'artifacts/result',
            ...(hash ? ['--expected-structure-baseline-sha256', hash] : []),
          ],
          {
            cwd: fixture,
            encoding: 'utf8',
            env: {
              ...process.env,
              QUALITY_BASE_REF: base,
              QUALITY_CONTRACT_MODE: tamper ? 'tamper' : '',
            },
          },
        )
        const report = JSON.parse(
          readFileSync(path.join(fixture, 'artifacts/result/summary.json'), 'utf8'),
        )
        return { code: result.status, report }
      }
      const hash = createHash('sha256').update(baseline).digest('hex')
      if (!tamper) {
        const missingHash = run()
        expect(missingHash.code).toBe(1)
        expect(missingHash.report.steps.find(step => step.id === 'structure-ratchet').status).toBe(
          'fail',
        )
      }
      const result = run(hash)
      expect(result.code, JSON.stringify(result.report.steps)).toBe(tamper ? 1 : 0)
      expect(result.report.steps.map(step => step.id)).toEqual([
        'type-ratchet',
        'source-lint',
        'format-check',
        'structure-ratchet',
        'infrastructure-tests',
        'guardrail-tests',
      ])
      const structure = result.report.steps.find(step => step.id === 'structure-ratchet')
      const lint = result.report.steps.filter(step =>
        step.command.includes('node_modules/eslint/bin/eslint.js'),
      )
      expect(lint).toHaveLength(1)
      const packageScripts = JSON.parse(
        readFileSync(path.join(root, 'package.json'), 'utf8'),
      ).scripts
      const [eslint, ...lintArgs] = packageScripts.lint.split(' ')
      const concurrency = lint[0].command.slice(2 + lintArgs.length)
      expect([[], ['--concurrency', '3']]).toContainEqual(concurrency)
      expect(lint[0].command).toEqual([
        process.execPath,
        `node_modules/${eslint}/bin/eslint.js`,
        ...lintArgs,
        ...concurrency,
      ])
      expect(structure.status).toBe('pass')
      expect(structure.command).toContain(hash)
      for (const id of ['structure-ratchet', 'type-ratchet']) {
        const args = result.report.steps.find(step => step.id === id).command
        expect(args[args.indexOf('--base') + 1]).toBe('fixture-base')
      }
      expect(
        JSON.parse(readFileSync(path.join(fixture, 'artifacts/result/structure.json'), 'utf8')),
      ).toMatchObject({ status: 'pass', trust: 'explicit-bootstrap-hash' })
      const format = result.report.steps.find(step => step.id === 'format-check')
      expect(format.command.slice(1)).toEqual([
        path.join(fixture, 'node_modules/prettier/bin/prettier.cjs'),
        '--check',
        'src/**/*.{ts,tsx}',
        'tests/**/*.{ts,tsx}',
        'scripts/**/*.{mjs,mts,ts}',
      ])
      const infrastructure = result.report.steps.find(step => step.id === 'infrastructure-tests')
      expect(infrastructure.requiredSuites).toContainEqual({
        file: 'tests/config/diff-budget.test.ts',
        executedAssertions: 1,
      })
      expect(infrastructure.requiredSuites).toContainEqual({
        file: 'tests/config/structure-ratchet.test.ts',
        executedAssertions: tamper ? 0 : 1,
      })
      for (const file of protectedFiles)
        expect(result.report.inputs[file]).toMatch(/^[a-f0-9]{64}$/)
      expect(result.report.changedDuringRun.sort()).toEqual(
        tamper ? ['.gitattributes', '.gitignore', '.prettierignore'] : [],
      )
      if (tamper) expect(infrastructure.status).toBe('fail')
      else {
        git('add', 'scripts/validation/structure-baseline.json')
        git('commit', '--quiet', '-m', 'fixture with trusted baseline')
        write('README.md', 'fixture documentation\n')
        const docsOnly = run(undefined, 'HEAD')
        expect(docsOnly.code).toBe(0)
        expect(docsOnly.report.steps.map(step => step.id)).toEqual([
          'type-ratchet',
          'source-lint',
          'format-check',
          'structure-ratchet',
        ])
        write('scripts/validation/diff-budget.mjs', 'export {}\n')
        const budget = run(undefined, 'HEAD')
        expect(budget.code).toBe(0)
        expect(budget.report.steps.at(-1).requiredSuites).toEqual([
          { file: 'tests/config/diff-budget.test.ts', executedAssertions: 1 },
        ])

        // Exercise the exact gate command with installed tools and a tiny typed project.
        renameSync(path.join(fixture, 'node_modules'), path.join(fixture, 'artifacts/mock-tools'))
        symlinkSync(path.join(root, 'node_modules'), path.join(fixture, 'node_modules'), 'junction')
        write('tsconfig.app.json', readFileSync(path.join(root, 'tsconfig.app.json'), 'utf8'))
        const probe = 'src/common/utils/healthy.ts'
        write('eslint.strict-suppressions.json', '{}\n')
        write(probe, 'export const read = (value: string | null) => value!\n')
        git('add', '.')
        git('commit', '--quiet', '-m', 'new strict violation')
        const red = run(undefined, 'HEAD')
        expect(red.code).toBe(1)
        expect(
          red.report.steps.filter(step => step.status === 'fail').map(step => step.id),
        ).toEqual(['source-lint'])
        expect(
          readFileSync(path.join(fixture, 'artifacts/result/source-lint.log'), 'utf8'),
        ).toContain('@typescript-eslint/no-non-null-assertion')
        write(probe, "export const read = (value: string | null) => value ?? ''\n")
        git('add', probe)
        git('commit', '--quiet', '-m', 'handle absent value')
        const green = run(undefined, 'HEAD')
        expect(
          green.code,
          readFileSync(path.join(fixture, 'artifacts/result/source-lint.log'), 'utf8'),
        ).toBe(0)
      }
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  },
)
