import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { productionMetrics, menuBarProps } from './source-metrics.mjs'
import { measureBundle, checkBudget } from './bundle-size.mjs'

/** Record the absolute input path and digest of its bytes. */
export function inputFile(filename, bytes = fs.readFileSync(filename)) {
  return {
    source: path.resolve(filename),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    modifiedAt: fs.statSync(filename).mtime.toISOString(),
  }
}

/** Parse the supplied test report and validate its evidence. */
export function readTestReport(filename, summaryFilename) {
  const bytes = fs.readFileSync(filename)
  const report = JSON.parse(bytes)
  if (
    !Array.isArray(report.testResults) ||
    !report.testResults.length ||
    !Number.isFinite(report.startTime) ||
    report.startTime < 0 ||
    typeof report.success !== 'boolean' ||
    report.testResults.some(
      result => !Number.isFinite(result.endTime) || result.endTime < report.startTime,
    )
  ) {
    throw new Error('Invalid or empty Vitest JSON report')
  }
  const input = inputFile(filename, bytes)
  const summary = summaryFilename ? JSON.parse(fs.readFileSync(summaryFilename, 'utf8')) : null
  if (
    summaryFilename &&
    (!summary ||
      summary.testsEvidenceSha256 !== input.sha256 ||
      summary.testsPassed !== report.numPassedTests)
  ) {
    throw new Error('Test summary does not match supplied Vitest JSON')
  }
  return {
    ...input,
    summary: summary
      ? {
          ...inputFile(summaryFilename),
          createdAt: summary.createdAt,
          commit: summary.commit,
          status: summary.status,
        }
      : null,
    startedAt: new Date(report.startTime).toISOString(),
    totalTests: report.numTotalTests ?? null,
    passedTests: report.numPassedTests ?? null,
    files: report.testResults.length,
    durationMs: Math.max(...report.testResults.map(result => result.endTime)) - report.startTime,
    success: report.success,
    scope:
      'Existing Vitest JSON run start to last testResult.endTime; excludes final reporting/coverage time',
  }
}

/**
 * Collect review metrics and retain a reason for each unavailable measurement.
 * @param options - Source tree, evidence paths, and provenance labels.
 * @param options.root - Repository root used to resolve files and identify HEAD.
 * @param options.dist - Build output directory for bundle measurement.
 * @param options.tests - Existing Vitest JSON report used for test counts and timing.
 * @param options.budget - Initial bundle budget JSON, if supplied.
 * @param options.testSummary - Optional test run summary that accompanies the report.
 * @param options.stage - Label that describes when these measurements were collected.
 * @param options.testOrigin - Label that identifies where the test evidence came from.
 * @returns The review report with metric values, provenance, and unavailable entries.
 */
export async function collectMetrics({
  root,
  dist,
  tests,
  budget,
  testSummary,
  stage = 'unspecified',
  testOrigin = 'unspecified',
}) {
  root = path.resolve(root)
  const unavailable = []
  /** Run one measurement and retain its failure reason. */
  async function read(metric, action, fallback) {
    try {
      return await action()
    } catch (error) {
      unavailable.push({ metric, reason: error.message })
      return fallback
    }
  }
  const source = await read('files/types', () => productionMetrics(root), {
    files: { total: null, over300: null },
    types: { getStateCalls: null },
    source: null,
  })
  const props = await read('api.props.MenuBar', () => menuBarProps(root), null)
  const bundle = await read(
    'bundle',
    () => {
      if (!dist) throw new Error('No build directory supplied')
      return { ...measureBundle(path.resolve(root, dist)), source: path.resolve(root, dist) }
    },
    { gzipBytes: null },
  )
  const testMetrics = await read(
    'tests',
    () => {
      if (!tests) throw new Error('No existing test JSON supplied')
      return readTestReport(
        path.resolve(root, tests),
        testSummary ? path.resolve(root, testSummary) : undefined,
      )
    },
    { files: null, durationMs: null },
  )
  const bundleBudget = await read(
    'bundleBudget',
    () => {
      if (bundle.gzipBytes === null) throw new Error('Bundle unavailable')
      if (!budget) throw new Error('No budget JSON supplied')
      const filename = path.resolve(root, budget)
      return {
        ...checkBudget(bundle, JSON.parse(fs.readFileSync(filename, 'utf8'))),
        ...inputFile(filename),
      }
    },
    { status: 'unavailable', advisory: true },
  )
  const head = await read(
    'head',
    () =>
      execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      }).trim(),
    null,
  )
  return {
    schemaVersion: 1,
    stage,
    testOrigin,
    generatedAt: new Date().toISOString(),
    head,
    root,
    sourceScope:
      'Working-tree production TS/TSX using structure-ratchet.isSource; getState counts named AST calls, not alias/dataflow inference',
    ...source,
    api: { props: { MenuBar: props } },
    bundle,
    tests: testMetrics,
    bundleBudget,
    unavailable,
  }
}

/** Parse review options and emit the requested metrics. */
export async function main(args) {
  const options = {}
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index]
    const value = args[index + 1]
    if (
      ![
        '--root',
        '--dist',
        '--tests',
        '--budget',
        '--output',
        '--test-summary',
        '--stage',
        '--test-origin',
      ].includes(key) ||
      key in options ||
      !value ||
      value.startsWith('--')
    ) {
      throw new Error(`Invalid option: ${key}`)
    }
    options[key] = value
  }
  if (!options['--root'] || !options['--output'])
    throw new Error('Explicit --root and --output required')
  const root = path.resolve(options['--root'])
  const output = path.resolve(root, options['--output'])
  const report = await collectMetrics({
    root,
    dist: options['--dist'],
    tests: options['--tests'],
    testSummary: options['--test-summary'],
    stage: options['--stage'],
    testOrigin: options['--test-origin'],
    budget: options['--budget'],
  })
  fs.mkdirSync(path.dirname(output), { recursive: true })
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n')
  const warning =
    report.bundleBudget.status === 'warning'
      ? `Initial bundle ${report.bundle.gzipBytes} exceeds advisory budget ${report.bundleBudget.maxGzipBytes}`
      : report.unavailable.length
        ? 'Review metrics incomplete; see unavailable in JSON'
        : null
  if (warning) console.warn(`::warning::${warning}`)
  console.log(`Review metrics: ${output}`)
  return report
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.warn(`::warning::Review metrics failed: ${error.message.replace(/[\r\n]/g, ' ')}`)
    process.exitCode = 1
  })
}
