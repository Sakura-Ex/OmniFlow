import { expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { readTestReport, inputFile } from '../../scripts/validation/review-metrics.mjs'
import { checkBudget } from '../../scripts/validation/bundle-size.mjs'
import { fixture } from './review-metrics.fixture'

const repository = path.resolve(import.meta.dirname, '../..')
it('binds historical JSON to its summary provenance and rejects mismatched evidence', () => {
  const p = fixture({
    'coverage/tests.json': JSON.stringify({
      startTime: 1000,
      success: true,
      numTotalTests: 3,
      numPassedTests: 3,
      testResults: [{ endTime: 1500 }],
    }),
  })
  const filename = path.join(p.root, 'coverage/tests.json')
  const summaryPath = path.join(p.root, 'summary.json')
  const summary = {
    testsEvidenceSha256: inputFile(filename).sha256,
    testsPassed: 3,
    createdAt: '2026-10-31T00:00:00Z',
    commit: 'frozen-head',
    status: 'pass',
  }
  p.write('summary.json', JSON.stringify(summary))
  expect(readTestReport(filename, summaryPath)).toMatchObject({
    totalTests: 3,
    passedTests: 3,
    summary: { source: summaryPath, createdAt: summary.createdAt, commit: summary.commit },
  })
  p.write('summary.json', JSON.stringify({ ...summary, testsEvidenceSha256: 'wrong' }))
  expect(() => readTestReport(filename, summaryPath)).toThrow('does not match')
  p.write('summary.json', 'null')
  expect(() => readTestReport(filename, summaryPath)).toThrow('does not match')
})

it('keeps the measured budget nonnull and CI advisory after existing build/coverage with current inputs', () => {
  const budget = JSON.parse(
    fs.readFileSync(path.join(repository, 'scripts/validation/bundle-budget.json'), 'utf8'),
  )
  expect(
    checkBudget({ gzipBytes: budget.baselineGzipBytes, algorithm: budget.algorithm }, budget)
      .status,
  ).toBe('within-budget')
  expect(
    budget.baseline.files.every((file: { sha256: string }) => /^[a-f0-9]{64}$/.test(file.sha256)),
  ).toBe(true)
  expect(budget.baseline.runtime).toMatchObject({
    node: expect.any(String),
    zlib: expect.any(String),
  })
  const scripts = JSON.parse(fs.readFileSync(path.join(repository, 'package.json'), 'utf8')).scripts
  expect(scripts['metrics:review']).toBe('node scripts/validation/review-metrics.mjs')
  const workflow = fs.readFileSync(path.join(repository, '.github/workflows/ci.yml'), 'utf8')
  const steps = workflow.split(/(?=^ {6}- )/m)
  const index = steps.findIndex(step => step.includes('name: Advisory review metrics'))
  expect(index).toBeGreaterThan(steps.findIndex(step => step.includes('run: npm run build')))
  expect(index).toBeGreaterThan(
    steps.findIndex(step => step.includes('run: npm run coverage:gate')),
  )
  expect(steps[index]).toContain('continue-on-error: true')
  expect(steps[index]).toContain('--tests artifacts/coverage-gate/latest/coverage/tests.json')
  expect(steps[index]).toContain('--test-summary artifacts/coverage-gate/latest/summary.json')
  expect(steps[index]).toContain('--test-origin current-ci --stage ci')
  expect(steps.find(step => step.includes('name: review-metrics'))).toMatch(
    /actions\/upload-artifact@v4[\s\S]*if: always\(\)[\s\S]*path: artifacts\/metrics\/latest.json/,
  )
})
