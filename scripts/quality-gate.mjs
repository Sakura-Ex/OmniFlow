import { spawn, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { availableParallelism, totalmem } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { selectQualityTests } from './validation/quality-test-selection.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
let reportDirectory = path.join(root, 'artifacts/quality/latest')
/** Run the selected quality checks and write their evidence under the output directory. */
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
  for (let i = 2; i < process.argv.length; i++) {
    if (process.argv[i] === '--full') {
      options.full = true
      continue
    }
    const name = names[process.argv[i]],
      value = process.argv[++i]
    if (!name || !value || value.startsWith('--'))
      throw new Error(`Invalid quality-gate option: ${process.argv[i - 1]}`)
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
  // Parallel ESLint workers each load the typed project; leave room for the compiler and tests.
  const memoryLimit = Math.min(totalmem(), process.constrainedMemory() || Infinity)
  const wideRunner = availableParallelism() >= 12 && memoryLimit >= 16 * 1024 ** 3
  /** Fingerprint gate inputs with SHA-256. */
  const digest = data => createHash('sha256').update(data).digest('hex')
  /** Run Git at the candidate repository root. */
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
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
    'scripts/validation/quality-test-selection.mjs',
    'scripts/validation/changed-file-check.mjs',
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
  ]
  for (const file of protectedPaths) await readFile(path.join(root, file))
  // Bind evidence to source and guardrail inputs, including untracked additions.
  /** Fingerprint tracked inputs and protected files for the gate receipt. */
  async function captureInputs() {
    const files = [
      ...new Set([
        ...protectedPaths,
        ...git('ls-files', '--cached', '--others', '--exclude-standard', '-z').split('\0'),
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
  const head = git('rev-parse', 'HEAD').trim()
  const baseCommit = git(
    'rev-parse',
    '--verify',
    '--end-of-options',
    options.base + '^{commit}',
  ).trim()
  const changes = git('diff', '--name-status', '-z', '--no-renames', baseCommit, '--').split('\0')
  const deleted = new Set()
  const paths = new Set(
    git('ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean),
  )
  for (let i = 0; i < changes.length - 1; i += 2) {
    paths.add(changes[i + 1])
    if (changes[i] === 'D') deleted.add(changes[i + 1])
  }
  const selection = selectQualityTests([...paths])
  const full = Boolean(options.full || selection.full || deleted.size)
  const sourceFiles = selection.sourceFiles.filter(file => !deleted.has(file))
  const selected = new Set([
    ...relatedTests,
    ...selection.configTests.filter(file => !deleted.has(file)),
  ])
  const launcherTest = 'tests/config/start-launcher.test.ts'
  if (process.platform !== 'win32' && !relatedTests.includes(launcherTest))
    selected.delete(launcherTest)
  const sourceTests = sourceFiles.filter(file => /\.test\.tsx?$/.test(file))
  for (const file of sourceTests) selected.add(file)
  const implementations = sourceFiles.filter(file => !sourceTests.includes(file))
  const allSource = [...paths].some(
    file =>
      /^(?:package(?:-lock)?\.json|(?:tsconfig[^/]*\.json|vitest\.config\.ts|vite\.config\.ts))$/.test(
        file,
      ) ||
      (file.startsWith('src/') && (!/\.tsx?$/.test(file) || file.endsWith('.d.ts'))) ||
      (file.startsWith('fixtures/') &&
        !/\.tsx?$/.test(file) &&
        !file.startsWith('fixtures/validation/')) ||
      (deleted.has(file) && /^(?:src|tests\/helpers|fixtures)\//.test(file)),
  )
  if (implementations.length && !allSource) {
    const { createVitest } = await import('vitest/node')
    const runner = await createVitest({
      root,
      watch: false,
      run: true,
      related: implementations.map(file => path.resolve(root, file).replaceAll('\\', '/')),
    })
    try {
      // Include infrastructure suites that import production code or its browser harness.
      for (const spec of await runner.getRelevantTestSpecifications([
        'src/',
        'tests/config/geometry-',
        'tests/config/node-geometry-observation',
      ])) {
        selected.add(path.relative(root, spec.moduleId).replaceAll('\\', '/'))
      }
    } finally {
      await runner.close()
    }
  }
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
    'tests/config/diff-budget.test.ts',
    'tests/config/type-diagnostic-ratchet.test.ts',
    'tests/config/structure-ratchet.test.ts',
    'tests/config/quality-gate.test.ts',
    'tests/config/changed-file-check.test.ts',
    // The launcher harness runs in isolated child processes. Require its assertions
    // only on Windows, since the suite deliberately skips unsupported platforms.
    ...(process.platform === 'win32' ? ['tests/config/start-launcher.test.ts'] : []),
  ]
  const infrastructure = isolatedTests.filter(file => full || selected.has(file))
  const guardrails = [...selected].filter(file => !isolatedTests.includes(file))
  const requiredGuardrails = [
    ...new Set([...(full ? ['tests/config/eslint-boundaries.test.ts'] : []), ...guardrails]),
  ]
  // A broad source change can exceed Windows' command-line limit with individual paths.
  const runSourceDirectory =
    allSource || guardrails.filter(file => file.startsWith('src/')).join(' ').length > 12000
  const filters = [
    ...(full ? ['tests/config'] : []),
    ...(runSourceDirectory ? ['src'] : []),
    ...guardrails.filter(
      file =>
        !(full && file.startsWith('tests/config/')) &&
        !(runSourceDirectory && file.startsWith('src/')),
    ),
  ]
  const steps = [
    { id: 'type-ratchet', args: ratchetArgs },
    // Typed findings depend on other files and tsconfig contents, not just each file's bytes.
    {
      id: 'source-lint',
      args: [
        'node_modules/eslint/bin/eslint.js',
        '.',
        '--config',
        'eslint.strict.config.js',
        '--suppressions-location',
        'eslint.strict-suppressions.json',
        ...(wideRunner ? ['--concurrency', '3'] : []),
      ],
    },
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
      enabled: infrastructure.length > 0,
      report: 'infrastructure-tests.json',
      requiredTests: infrastructure,
      args: [
        'node_modules/vitest/vitest.mjs',
        'run',
        ...infrastructure,
        // The other Vitest process owns the shared result and transformed-module caches.
        ...(wideRunner ? ['--maxWorkers', '6', '--no-cache', '--no-fsModuleCache'] : []),
        '--reporter=default',
        '--reporter=json',
        `--outputFile=${path.join(output, 'infrastructure-tests.json')}`,
      ],
    },
    {
      id: 'guardrail-tests',
      enabled: filters.length > 0,
      report: 'tests.json',
      requiredTests: requiredGuardrails,
      args: [
        'node_modules/vitest/vitest.mjs',
        'run',
        ...filters,
        ...isolatedTests.map(file => `--exclude=${file}`),
        '--reporter=default',
        '--reporter=json',
        `--outputFile=${path.join(output, 'tests.json')}`,
      ],
    },
  ].filter(step => step.enabled !== false)

  /** Collect a child check’s exit status, output and elapsed time. */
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

  // Custom suites may touch the checkout. Run those after the scans, as on smaller runners.
  const deferGuardrails = !wideRunner || relatedTests.length > 0
  const results = await Promise.all(
    steps.filter(step => !deferGuardrails || step.id !== 'guardrail-tests').map(runStep),
  )
  const deferred = steps.find(step => deferGuardrails && step.id === 'guardrail-tests')
  if (deferred) results.push(await runStep(deferred))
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
    testSelection: {
      mode: full ? 'full-guardrails' : 'affected',
      baseCommit,
      paths: [...paths].sort(),
      allSource: runSourceDirectory,
      selectedTests: [...selected].sort(),
    },
    status:
      results.every(step => step.status === 'pass') && changedDuringRun.length === 0
        ? 'pass'
        : 'fail',
    durationMs,
    fastTargetMs: 10000,
    fastTargetMet: durationMs < 10000,
    scope:
      'Full type-aware lint, type and structure ratchets, formatting, and tests recorded in testSelection.',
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
