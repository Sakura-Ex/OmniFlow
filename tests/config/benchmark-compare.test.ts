import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'

const script = fileURLToPath(
  new URL('../../scripts/validation/benchmark-compare.mjs', import.meta.url),
)
const temporaryDirectory = realpathSync(tmpdir())
const fixturePrefix = 'omniflow benchmark '
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) {
    const target = realpathSync(root)
    if (
      target !== root ||
      path.dirname(target) !== temporaryDirectory ||
      !path.basename(target).startsWith(fixturePrefix)
    ) {
      throw new Error(`Unexpected benchmark fixture directory: ${target}`)
    }
    rmSync(target, { recursive: true, force: true })
  }
})

/** Invoke the comparison CLI in the temporary fixture directory. */
function run(root: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' })
  expect(result.error).toBeUndefined()
  return result
}

/** Create an isolated directory for the report pair. */
function fixture() {
  const root = realpathSync(mkdtempSync(path.join(temporaryDirectory, fixturePrefix)))
  roots.push(root)
  return {
    root,
    /** Write both input reports and invoke their comparison. */
    compare(baseline: unknown, current: unknown) {
      const reports = {
        'baseline report.json': typeof baseline === 'string' ? baseline : JSON.stringify(baseline),
        'current report.json': typeof current === 'string' ? current : JSON.stringify(current),
      }
      const filenames = Object.keys(reports)
      for (const [name, contents] of Object.entries(reports))
        writeFileSync(path.join(root, name), contents)
      const result = run(root, ...filenames)
      expect(readdirSync(root).sort()).toEqual(filenames)
      for (const [name, contents] of Object.entries(reports))
        expect(readFileSync(path.join(root, name), 'utf8')).toBe(contents)
      return result
    },
  }
}

/** Create a compatible HTTP benchmark report for mutation. */
function report() {
  return {
    recorded_at: '2026-11-14T05:34:01+0800',
    mode: 'http',
    hardware: {
      platform: 'Windows',
      processor: 'Test CPU',
      logical_cpus: 16,
      physical_memory_bytes: 32_000_000_000,
    },
    versions: { python: '3.12.14', numpy: '2.4.4', scipy: '1.17.1', pydantic: '2.13.3' },
    native_threads: 1,
    server: {
      ownership: 'dedicated subprocess launched from current checkout',
      workers: 2,
      queue_capacity: 8,
      native_threads_per_solve: 1,
      peak_working_set_bytes: 12345,
    },
    results: [
      {
        dataset: 'chain:100',
        samples: 20,
        concurrency: 4,
        milliseconds: { solve_ms: { p50: 0.95, p95: 5 } },
      },
      {
        dataset: 'ratio:1000',
        samples: 20,
        concurrency: 4,
        milliseconds: { solve_ms: { p50: 100, p95: 150 } },
      },
    ],
  }
}

it('compares datasets by ID and warns only for P50 increases strictly above 30%', () => {
  const baseline = report()
  const current = report()
  current.recorded_at = '2026-11-15T05:34:01+0800'
  current.server.peak_working_set_bytes = 23456
  current.results[0].milliseconds.solve_ms = { p50: 1.235, p95: 1000 }
  current.results[1].milliseconds.solve_ms = { p50: 0, p95: 1000 }
  current.results.reverse()
  const files = fixture()
  const exact = files.compare(baseline, current)
  expect(exact.status).toBe(0)
  expect(exact.stderr).toBe('')
  expect(exact.stdout.trim().split(/\r?\n/)).toEqual([
    '"chain:100" solve_ms.p50 0.95 ms -> 1.235 ms',
    '"ratio:1000" solve_ms.p50 100 ms -> 0 ms',
  ])

  const above = files.compare(
    JSON.stringify(baseline).replace('0.95', '9.5000e-1'),
    JSON.stringify(current).replace('1.235', '1.235000000000000001E+0'),
  )
  expect(above.status).toBe(0)
  expect(above.stderr.trim()).toBe(
    'Warning: "chain:100" solve_ms.p50 9.5000e-1 ms -> 1.235000000000000001E+0 ms (increase > 30%)',
  )
})

it('compares valid in-process and external HTTP pairs with producer-optional metadata', () => {
  const input = report()
  const hardware = { platform: input.hardware.platform, processor: '', logical_cpus: null }
  const external = { ...input, server: undefined, hardware }
  const inProcess = {
    ...external,
    mode: 'in-process',
    results: external.results.map(row => ({ ...row, concurrency: 1 })),
  }
  const files = fixture()
  for (const input of [inProcess, external]) {
    const result = files.compare(input, input)
    expect(result.status).toBe(0)
    expect(result.stderr).toBe('')
    expect(result.stdout).toContain('"chain:100" solve_ms.p50 0.95 ms -> 0.95 ms')
  }
})

/** Benchmark report fixture before mutations for compatibility and validation cases. */
type Report = ReturnType<typeof report>

it.each<[string, (input: Report) => unknown]>([
  [
    'incompatible mode',
    input => ({
      ...input,
      mode: 'in-process',
      server: undefined,
      results: input.results.map(row => ({ ...row, concurrency: 1 })),
    }),
  ],
  [
    'incompatible hardware',
    input => ({ ...input, hardware: { ...input.hardware, logical_cpus: 8 } }),
  ],
  [
    'incompatible hardware',
    input => ({ ...input, hardware: { ...input.hardware, physical_memory_bytes: 16_000_000_000 } }),
  ],
  [
    'incompatible versions',
    input => ({ ...input, versions: { ...input.versions, scipy: '1.17.2' } }),
  ],
  ['incompatible native_threads', input => ({ ...input, native_threads: 2 })],
  ['incompatible server', input => ({ ...input, server: { ...input.server, workers: 1 } })],
  ['incompatible server', input => ({ ...input, server: { ...input.server, queue_capacity: 0 } })],
  [
    'incompatible server',
    input => ({ ...input, server: { ...input.server, native_threads_per_solve: 2 } }),
  ],
  [
    'incompatible server',
    input => ({ ...input, server: { ...input.server, ownership: 'other owner' } }),
  ],
  ['incompatible server', input => ({ ...input, server: undefined })],
  [
    'incompatible dataset sets',
    input => ({
      ...input,
      results: [input.results[0], { ...input.results[1], dataset: 'fan:100' }],
    }),
  ],
  ['incompatible dataset sets', input => ({ ...input, results: input.results.slice(0, 1) })],
  [
    'incompatible samples or concurrency',
    input => ({ ...input, results: [input.results[0], { ...input.results[1], samples: 21 }] }),
  ],
  [
    'incompatible samples or concurrency',
    input => ({ ...input, results: [input.results[0], { ...input.results[1], concurrency: 3 }] }),
  ],
])('rejects %s before printing any rows or warnings', (message, change) => {
  const current = report()
  current.results[0].milliseconds.solve_ms.p50 = 2
  const result = fixture().compare(report(), change(current))
  expect(result.status).toBe(2)
  expect(result.stdout).toBe('')
  expect(result.stderr).toContain(message)
  expect(result.stderr).not.toContain('Warning')
})

it.each<[string, (input: Report) => unknown]>([
  ['mode', input => ({ ...input, mode: 'browser' })],
  ['hardware', input => ({ ...input, hardware: {} })],
  ['dependency versions', input => ({ ...input, versions: { ...input.versions, numpy: null } })],
  ['native_threads', input => ({ ...input, native_threads: 0 })],
  ['HTTP server metadata', input => ({ ...input, server: { workers: 2 } })],
  ['at least one dataset', input => ({ ...input, results: [] })],
  ['duplicate dataset', input => ({ ...input, results: [...input.results, input.results[1]] })],
  ['samples', input => ({ ...input, results: [{ ...input.results[0], samples: 0 }] })],
  ['concurrency', input => ({ ...input, results: [{ ...input.results[0], concurrency: 1.5 }] })],
  [
    'milliseconds.solve_ms.p50',
    input => ({
      ...input,
      results: [...input.results, { ...input.results[1], dataset: 'fan:100', milliseconds: {} }],
    }),
  ],
  ['milliseconds.solve_ms.p50', input => JSON.stringify(input).replace('"p50":100', '"p50":"100"')],
  ['milliseconds.solve_ms.p50', input => JSON.stringify(input).replace('"p50":100', '"p50":-100')],
  ['milliseconds.solve_ms.p50', input => JSON.stringify(input).replace('"p50":100', '"p50":1e999')],
])('rejects malformed %s before printing any rows or warnings', (message, change) => {
  const current = report()
  current.results[0].milliseconds.solve_ms.p50 = 2
  const result = fixture().compare(report(), change(current))
  expect(result.status).toBe(2)
  expect(result.stdout).toBe('')
  expect(result.stderr).toContain(message)
  expect(result.stderr).not.toContain('Warning')
})

it('rejects zero baselines, unreadable or invalid JSON files and incorrect CLI usage', () => {
  const files = fixture()
  const baseline = report()
  baseline.results[1].milliseconds.solve_ms.p50 = 0
  for (const [result, message] of [
    [files.compare(baseline, report()), 'milliseconds.solve_ms.p50 must be positive'],
    [files.compare(report(), '{'), 'Current "current report.json"'],
    [run(files.root, 'baseline report.json', 'missing.json'), 'missing.json'],
    [run(files.root, 'baseline report.json'), 'Usage:'],
  ] as const) {
    expect(result.status).toBe(2)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain(message)
    expect(result.stderr).not.toContain('Warning')
  }
})
