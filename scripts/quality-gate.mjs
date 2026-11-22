import { spawn, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
let reportDirectory = path.join(root, 'artifacts/quality/latest')
async function main() {
  const options = {
    base: process.env.QUALITY_BASE_REF || 'HEAD',
    output: 'artifacts/quality/latest',
  }
  const relatedTests = []
  const names = {
    '--base': 'base',
    '--output': 'output',
    '--expected-baseline-sha256': 'hash',
    '--expected-structure-baseline-sha256': 'structureHash',
    '--test': 'test',
  }
  for (let i = 2; i < process.argv.length; i += 2) {
    const name = names[process.argv[i]],
      value = process.argv[i + 1]
    if (!name || !value || value.startsWith('--'))
      throw new Error(`Invalid quality-gate option: ${process.argv[i]}`)
    if (name === 'test') relatedTests.push(value)
    else options[name] = value
  }
  const output = path.resolve(root, options.output)
  const artifactRoot = path.resolve(root, 'artifacts') + path.sep
  if (!output.startsWith(artifactRoot))
    throw new Error('Quality evidence must be written beneath artifacts/')
  reportDirectory = output
  await mkdir(output, { recursive: true })
  await writeFile(
    path.join(output, 'summary.json'),
    JSON.stringify({ status: 'running', createdAt: new Date().toISOString() }) + '\n',
  )
  await Promise.all(
    ['tests.json', 'infrastructure-tests.json', 'ratchet.json', 'structure.json'].map(file =>
      rm(path.join(output, file), { force: true }),
    ),
  )
  for (const file of relatedTests) {
    if (
      !/^(?:src\/.*|tests\/(?:config|coverage-contracts)\/[^/]+)\.test\.tsx?$/.test(file) ||
      file.split('/').includes('..')
    ) {
      throw new Error(
        `--test must name an existing maintained test file under src/, tests/config/ or tests/coverage-contracts/: ${file}`,
      )
    }
    await readFile(path.resolve(root, file))
  }
  const started = performance.now()
  const digest = data => createHash('sha256').update(data).digest('hex')
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).trim()
  const protectedPaths = [
    'scripts/validation/type-diagnostic-baseline.json',
    'scripts/validation/type-diagnostic-ratchet.mjs',
    'scripts/validation/diagnostic-syntax-identity.mjs',
    'scripts/validation/structure-baseline.json',
    'scripts/validation/structure-ratchet.mjs',
    'scripts/validation/structure-metrics.mjs',
    'scripts/validation/get-state-calls.mjs',
    'scripts/validation/production-source-paths.mjs',
    'scripts/format-source.mjs',
    'scripts/validation/test-execution-budget.mts',
    'vitest.config.ts',
    '.prettierrc.json',
    '.prettierignore',
    '.gitattributes',
    '.gitignore',
    'scripts/quality-gate.mjs',
    'scripts/validation/changed-file-check.mjs',
    'eslint.config.js',
    'eslint.audit.config.js',
    'tsconfig.audit.json',
    'tests/config/eslint-boundaries.test.ts',
    'tests/config/type-diagnostic-ratchet.test.ts',
    'tests/config/structure-ratchet.test.ts',
    'tests/config/quality-gate.test.ts',
    'package.json',
    '.github/workflows/ci.yml',
  ]
  for (const file of protectedPaths) await readFile(path.join(root, file))
  // Bind evidence to source and guardrail inputs, including untracked additions.
  async function captureInputs() {
    const files = [
      ...new Set([
        ...protectedPaths,
        ...git('ls-files', '-z').split('\0'),
        ...git('ls-files', '--others', '--exclude-standard', '-z').split('\0'),
      ]),
    ]
      .filter(
        file =>
          protectedPaths.includes(file) || /\.(?:[cm]?[jt]sx?|json|ya?ml|toml|py)$/.test(file),
      )
      .sort()
    return Object.fromEntries(
      await Promise.all(
        files.map(async file => {
          try {
            return [file, digest(await readFile(path.join(root, file)))]
          } catch (error) {
            if (error.code === 'ENOENT') return [file, null]
            throw error
          }
        }),
      ),
    )
  }
  const inputs = await captureInputs()
  const head = git('rev-parse', 'HEAD')
  const ratchetArgs = [
    'scripts/validation/type-diagnostic-ratchet.mjs',
    'check',
    '--base',
    options.base,
    '--report',
    path.join(output, 'ratchet.json'),
  ]
  if (options.hash) ratchetArgs.push('--expected-baseline-sha256', options.hash)
  const structureArgs = [
    'scripts/validation/structure-ratchet.mjs',
    'check',
    '--base',
    options.base,
    '--report',
    path.join(output, 'structure.json'),
  ]
  if (options.structureHash) structureArgs.push('--expected-baseline-sha256', options.structureHash)
  const formatter = JSON.parse(
    await readFile(path.join(root, 'node_modules/prettier/package.json'), 'utf8'),
  )
  const formatterCli = path.resolve(root, 'node_modules/prettier', formatter.bin)
  const isolatedTests = [
    'tests/config/type-diagnostic-ratchet.test.ts',
    'tests/config/structure-ratchet.test.ts',
    'tests/config/quality-gate.test.ts',
    'tests/config/changed-file-check.test.ts',
    // The launcher harness runs in isolated child processes. Require its assertions
    // only on Windows, since the suite deliberately skips unsupported platforms.
    ...(process.platform === 'win32' ? ['tests/config/start-launcher.test.ts'] : []),
  ]
  const steps = [
    { id: 'type-ratchet', args: ratchetArgs },
    // Typed findings depend on other files and tsconfig contents, not just each file's bytes.
    { id: 'source-lint', args: ['node_modules/eslint/bin/eslint.js', '.'] },
    {
      id: 'format-check',
      args: [
        formatterCli,
        '--check',
        'src/**/*.{ts,tsx}',
        'tests/**/*.{ts,tsx}',
        'scripts/**/*.{mjs,mts,ts}',
      ],
    },
    { id: 'structure-ratchet', args: structureArgs },
    {
      id: 'infrastructure-tests',
      report: 'infrastructure-tests.json',
      requiredTests: isolatedTests,
      args: [
        'node_modules/vitest/vitest.mjs',
        'run',
        ...isolatedTests,
        '--reporter=default',
        '--reporter=json',
        `--outputFile=${path.join(output, 'infrastructure-tests.json')}`,
      ],
    },
    {
      id: 'guardrail-tests',
      report: 'tests.json',
      requiredTests: [
        'tests/config/eslint-boundaries.test.ts',
        ...relatedTests.filter(file => !isolatedTests.includes(file)),
      ],
      args: [
        'node_modules/vitest/vitest.mjs',
        'run',
        'tests/config',
        ...relatedTests,
        ...isolatedTests.map(file => `--exclude=${file}`),
        '--reporter=default',
        '--reporter=json',
        `--outputFile=${path.join(output, 'tests.json')}`,
      ],
    },
  ]

  async function runStep(step) {
    const begin = performance.now()
    const chunks = []
    const result = await new Promise(resolve => {
      const child = spawn(process.execPath, step.args, {
        cwd: root,
        shell: false,
        windowsHide: true,
      })
      child.stdout.on('data', data => chunks.push(data))
      child.stderr.on('data', data => chunks.push(data))
      let spawnError
      child.on('error', error => {
        spawnError = error.message
      })
      child.on('close', (code, signal) => resolve({ code, signal, spawnError }))
    })
    const log = Buffer.concat(chunks)
    const logPath = path.join(output, `${step.id}.log`)
    await writeFile(logPath, log)
    return {
      id: step.id,
      command: [process.execPath, ...step.args],
      ...result,
      durationMs: Math.round(performance.now() - begin),
      log: path.relative(root, logPath).replaceAll('\\', '/'),
      logSha256: digest(log),
      status: result.code === 0 && !result.spawnError ? 'pass' : 'fail',
    }
  }

  // Infrastructure tests use isolated repositories or child-process harnesses. Boundary tests
  // create real source fixtures, so those run only after repository scans end.
  const results = await Promise.all(steps.slice(0, -1).map(runStep))
  results.push(await runStep(steps.at(-1)))
  for (const step of steps.filter(item => item.report)) {
    const tests = results.find(item => item.id === step.id)
    try {
      const evidence = JSON.parse(await readFile(path.join(output, step.report), 'utf8'))
      tests.requiredSuites = step.requiredTests.map(file => {
        const suite = evidence.testResults.find(
          item => path.resolve(item.name) === path.resolve(root, file),
        )
        return {
          file,
          executedAssertions:
            suite?.assertionResults?.filter(item => ['passed', 'failed'].includes(item.status))
              .length ?? 0,
        }
      })
      if (tests.requiredSuites.some(suite => suite.executedAssertions === 0))
        throw new Error('A required suite did not execute any assertions')
    } catch (error) {
      tests.status = 'fail'
      tests.evidenceError = error.message
    }
  }
  const finalInputs = await captureInputs()
  const changedDuringRun = [
    ...new Set([...Object.keys(inputs), ...Object.keys(finalInputs)]),
  ].filter(file => inputs[file] !== finalInputs[file])
  const durationMs = Math.round(performance.now() - started)
  const report = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    head,
    base: options.base,
    status:
      results.every(step => step.status === 'pass') && changedDuringRun.length === 0
        ? 'pass'
        : 'fail',
    durationMs,
    fastTargetMs: 10000,
    fastTargetMet: durationMs < 10000,
    scope:
      'One uncached full default L1 type-aware lint, strict TypeScript and structure ratchets, formatting check, maintained guardrail tests and explicitly selected related tests; not the full product suite.',
    inputs,
    changedDuringRun,
    steps: results,
  }
  await writeFile(path.join(output, 'summary.json'), JSON.stringify(report, null, 2) + '\n')
  for (const step of results)
    console.log(`${step.status.toUpperCase()} ${step.id}: ${step.durationMs} ms; ${step.log}`)
  console.log(
    `${report.status.toUpperCase()} quality gate: ${durationMs} ms; 10s target ${report.fastTargetMet ? 'met' : 'exceeded (checks retained)'}`,
  )
  console.log(`Evidence: ${path.relative(root, path.join(output, 'summary.json'))}`)
  if (changedDuringRun.length)
    console.error(`Inputs changed during validation: ${changedDuringRun.join(', ')}`)
  process.exitCode = report.status === 'pass' ? 0 : 1
}

await main().catch(async error => {
  const result = {
    status: 'fail',
    phase: 'tool-error',
    error: error.message,
    createdAt: new Date().toISOString(),
  }
  console.error(JSON.stringify(result))
  try {
    await mkdir(reportDirectory, { recursive: true })
    await writeFile(
      path.join(reportDirectory, 'summary.json'),
      JSON.stringify(result, null, 2) + '\n',
    )
  } catch (reportError) {
    console.error(`Cannot persist failure report: ${reportError.message}`)
  }
  process.exitCode = 1
})
