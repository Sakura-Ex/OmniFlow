import { expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { collectMetrics, readTestReport } from '../../scripts/validation/review-metrics.mjs'
import { algorithm } from '../../scripts/validation/bundle-size.mjs'
import { fixture, buildFiles } from './review-metrics.fixture'

it('uses Vitest testResults for file count and labels JSON-derived elapsed time and failed runs', () => {
  const p = fixture()
  const filename = path.join(p.root, 'fullcoverage/coverage/tests.json')
  p.write(
    'fullcoverage/coverage/tests.json',
    JSON.stringify({
      numPassedTestSuites: 262,
      startTime: 1000,
      success: false,
      testResults: [{ endTime: 1200 }, { endTime: 1450.5 }],
    }),
  )
  expect(readTestReport(filename)).toMatchObject({
    files: 2,
    durationMs: 450.5,
    success: false,
    source: filename,
  })
  for (const invalid of [
    { testResults: [] },
    { startTime: 1000, success: true, testResults: [{ endTime: 999 }] },
  ]) {
    fs.writeFileSync(filename, JSON.stringify(invalid))
    expect(() => readTestReport(filename)).toThrow()
  }
})

it('records unavailable inputs as null with reasons; preserves independently available metrics', async () => {
  const p = fixture()
  const report = await collectMetrics({ root: p.root })
  expect(report.files).toEqual({ total: 1, over300: 0 })
  expect(report.api.props.MenuBar).toBe(1)
  expect(report.bundle.gzipBytes).toBeNull()
  expect(report.tests).toEqual({ files: null, durationMs: null })
  expect(report.unavailable.map(item => item.metric)).toEqual(
    expect.arrayContaining(['bundle', 'tests', 'bundleBudget']),
  )
  p.write('src/app/components/MenuBar.tsx', 'type MenuBarProps = Missing')
  expect((await collectMetrics({ root: p.root })).api.props.MenuBar).toBeNull()
})

it('CLI emits an advisory CI warning and exits zero above budget using fixtures only', () => {
  const p = fixture(buildFiles)
  p.write(
    'budget.json',
    JSON.stringify({ schemaVersion: 1, algorithm, baselineGzipBytes: 1, maxGzipBytes: 1 }),
  )
  p.write(
    'coverage/tests.json',
    JSON.stringify({ startTime: 1000, success: true, testResults: [{ endTime: 1200 }] }),
  )
  const cli = path.resolve(import.meta.dirname, '../../scripts/validation/review-metrics.mjs')
  const result = spawnSync(
    process.execPath,
    [
      cli,
      '--root',
      p.root,
      '--dist',
      'dist',
      '--tests',
      'coverage/tests.json',
      '--budget',
      'budget.json',
      '--output',
      'output/metrics.json',
    ],
    { cwd: p.root, encoding: 'utf8', windowsHide: true },
  )
  expect(result.status, result.stderr).toBe(0)
  expect(result.stderr).toContain('::warning::Initial bundle')
  const report = JSON.parse(fs.readFileSync(path.join(p.root, 'output/metrics.json'), 'utf8'))
  expect(report.bundleBudget.status).toBe('warning')
  expect(report.tests.files).toBe(1)
  const bad = spawnSync(process.execPath, [cli, '--unknown', 'value'], {
    cwd: p.root,
    encoding: 'utf8',
    windowsHide: true,
  })
  expect(bad.status).toBe(1)
  expect(bad.stderr).toContain('::warning::Review metrics failed')
  const outputError = spawnSync(process.execPath, [cli, '--root', p.root, '--output', 'src'], {
    cwd: p.root,
    encoding: 'utf8',
    windowsHide: true,
  })
  expect(outputError.status).toBe(1)
  expect(outputError.stderr).toContain('::warning::Review metrics failed')
})

it('keeps malformed existing JSON and unavailable build data explicit without losing source metrics', async () => {
  const p = fixture({ 'coverage/tests.json': '{broken' })
  const report = await collectMetrics({
    root: p.root,
    tests: 'coverage/tests.json',
    dist: 'missing-dist',
  })
  expect(report.types.getStateCalls).toBe(0)
  expect(report.tests.durationMs).toBeNull()
  expect(report.bundle.gzipBytes).toBeNull()
  expect(report.unavailable).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ metric: 'tests', reason: expect.any(String) }),
      expect.objectContaining({ metric: 'bundle', reason: expect.any(String) }),
    ]),
  )
})
