import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  backendBaselinePath,
  changedLines,
  evaluateCoverage,
  runCoverageGate,
  sha256,
  verifyBaseline,
  policyPath,
} from '../../scripts/validation/coverage-gate.mjs'
import { measurePythonFile } from '../../scripts/validation/python-coverage.mjs'
import { isBackendSource, layerFor } from '../../scripts/validation/coverage-policy.mjs'

const repository = fileURLToPath(new URL('../../', import.meta.url))
const python =
  process.env.COVERAGE_TEST_PYTHON ||
  (process.platform === 'win32'
    ? path.join(repository, 'artifacts/runtime/python/Scripts/python.exe')
    : 'python')
const temporary: string[] = []
/** Run Git inside the temporary Python coverage repository. */
const git = (root: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
/** Write a nested file into the coverage fixture. */
const write = (root: string, name: string, contents: string) => {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
  fs.writeFileSync(path.join(root, name), contents)
}
const baseline = {
  schemaVersion: 1,
  scope: 'backend',
  provenance: { description: 'Independent fixture' },
  metrics: { lines: { total: 100, covered: 50 }, branches: { total: 100, covered: 50 } },
}
/** Create a repository containing executable Python gate inputs. */
function project() {
  fs.mkdirSync(path.join(repository, 'artifacts'), { recursive: true })
  const root = fs.mkdtempSync(path.join(repository, 'artifacts/python-coverage-contract-'))
  temporary.push(root)
  git(root, 'init', '-q')
  git(root, 'config', 'user.email', 'coverage@example.invalid')
  git(root, 'config', 'user.name', 'Coverage contract')
  write(root, '.gitignore', 'artifacts/\n__pycache__/\n.pytest_cache/\n')
  write(
    root,
    'backend/example.py',
    'def choose(value):\n    if (\n        value\n    ):\n        return 1\n    return 2\n',
  )
  write(root, backendBaselinePath, JSON.stringify(baseline) + '\n')
  write(root, policyPath, fs.readFileSync(path.join(repository, policyPath), 'utf8'))
  write(
    root,
    'pyproject.toml',
    '[tool.pytest.ini_options]\ntestpaths = ["backend/tests"]\npythonpath = ["."]\n[tool.coverage.run]\nsource = ["backend"]\nbranch = true\nomit = ["backend/tests/*"]\n',
  )
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'fixture')
  return root
}
/** Build a coverage.py file record with hit and missing arcs. */
const record = () => ({
  executed_lines: [1, 2, 5],
  missing_lines: [6],
  excluded_lines: [],
  executed_branches: [[2, 5]],
  missing_branches: [[2, -1]],
  summary: {
    num_statements: 4,
    covered_lines: 3,
    missing_lines: 1,
    excluded_lines: 0,
    num_branches: 2,
    covered_branches: 1,
    missing_branches: 1,
  },
})
/** Wrap a file record in a branch coverage report. */
const report = (value = record()) => ({
  meta: { branch_coverage: true },
  files: { 'backend/example.py': value },
})
const options = { scope: 'backend', python }
afterEach(() => {
  for (const root of temporary.splice(0)) {
    if (!root.startsWith(path.join(repository, 'artifacts') + path.sep))
      throw new Error('Unexpected path')
    fs.rmSync(root, { recursive: true, force: true })
  }
})

describe('Python shared coverage gate', () => {
  it('keeps backend scope conservative and frontend classifications isolated', () => {
    expect(isBackendSource('backend/solver/new.py')).toBe(true)
    expect(isBackendSource('backend/tests/test_example.py')).toBe(false)
    expect(isBackendSource('backend/benchmarks/run.py')).toBe(false)
    expect(layerFor('backend/main.py')).toBe('core')
    expect(layerFor('src/app/Editor.tsx')).toBe('application')
  })
  it('maps a changed condition continuation to every branch arm, retaining negative exits', () => {
    const root = project()
    const measured = measurePythonFile(
      record(),
      new Set([3]),
      path.join(root, 'backend/example.py'),
      python,
    )
    expect(measured.diff.branches).toEqual({ total: 2, covered: 1 })
    expect(measured.uncovered).toContainEqual({ metric: 'branches', from: 2, to: -1 })
    const result = evaluateCoverage(
      root,
      report(),
      new Map([['backend/example.py', { lines: [3] }]]),
      baseline,
      options,
    )
    expect(result.status).toBe('fail')
    expect(result.unsupportedMetrics).toEqual(['statements', 'functions'])
    expect(Object.keys(result.overall)).toEqual(['lines', 'branches'])
    expect(result.mutationRequired).toEqual(['backend/example.py'])
    expect(result.violations).toContainEqual(
      expect.objectContaining({ rule: 'core-diff', metric: 'branches' }),
    )
  })
  it('attributes a deleted condition continuation to the surviving executable condition', () => {
    const root = project()
    write(
      root,
      'backend/example.py',
      'def choose(value):\n    if (\n        value\n        and value > 0\n    ):\n        return 1\n    return 2\n',
    )
    git(root, 'add', '.')
    git(root, 'commit', '-qm', 'multiline condition')
    write(
      root,
      'backend/example.py',
      'def choose(value):\n    if (\n        value\n    ):\n        return 1\n    return 2\n',
    )
    const changes = changedLines(root, 'HEAD', 'backend')
    expect(changes.get('backend/example.py')?.lines).toContain(3)
    const result = evaluateCoverage(root, report(), changes, baseline, options)
    expect(result.violations).toContainEqual(
      expect.objectContaining({ rule: 'core-diff', metric: 'branches' }),
    )
  })
  it('treats comments as N/A, owns decorators and fails closed without an executable owner', () => {
    const root = project()
    write(root, 'backend/example.py', '# comment\nvalue = (\n    2\n)\n')
    const value = {
      executed_lines: [2],
      missing_lines: [],
      excluded_lines: [],
      executed_branches: [],
      missing_branches: [],
      summary: {
        num_statements: 1,
        covered_lines: 1,
        missing_lines: 0,
        excluded_lines: 0,
        num_branches: 0,
        covered_branches: 0,
        missing_branches: 0,
      },
    }
    expect(
      measurePythonFile(value, new Set([1]), path.join(root, 'backend/example.py'), python).diff
        .lines.total,
    ).toBe(0)
    expect(
      measurePythonFile(value, new Set([3]), path.join(root, 'backend/example.py'), python).diff
        .lines.total,
    ).toBe(1)
    const result = evaluateCoverage(root, report(value), new Map(), baseline, options)
    expect(result.diff.lines.pct).toBeNull()
    write(root, 'backend/example.py', '@decorate\ndef example():\n    return 2\n')
    const decorated = measurePythonFile(
      value,
      new Set([1]),
      path.join(root, 'backend/example.py'),
      python,
    )
    expect(decorated.fallback).toBeNull()
    expect(decorated.diff.lines.total).toBe(1)
    write(root, 'backend/example.py', '"""Module documentation."""\nvalue = 2\n')
    const fallback = measurePythonFile(
      value,
      new Set([1]),
      path.join(root, 'backend/example.py'),
      python,
    )
    expect(fallback.fallback).toBe('Statement has no executable coverage owner')
    expect(fallback.diff.lines.total).toBe(1)
  })
  it.each([
    {
      name: 'function docstring',
      source:
        'def target(x):\n    """changed"""\n    if x:\n        return 1\n    return 0\ntarget(True)\n',
      changed: 2,
      branch: true,
    },
    {
      name: 'class docstring',
      source:
        'class Target:\n    """changed"""\n    def choose(self, x):\n        if x:\n            return 1\n        return 0\nTarget().choose(True)\n',
      changed: 2,
      branch: true,
    },
    {
      name: 'top-level decorator',
      source:
        'def decorate(fn):\n    return fn\n@decorate\ndef target(x):\n    if x:\n        return 1\n    return 0\ntarget(True)\n',
      changed: 3,
      branch: true,
    },
    {
      name: 'async decorator',
      source:
        'import asyncio\ndef decorate(fn):\n    return fn\n@decorate\nasync def target(x):\n    if x:\n        return 1\n    return 0\nasyncio.run(target(True))\n',
      changed: 4,
      branch: true,
    },
    {
      name: 'multiline decorator argument',
      source:
        'def decorate(option):\n    return lambda fn: fn\n@decorate(\n    True\n)\ndef target(x):\n    if x:\n        return 1\n    return 0\ntarget(True)\n',
      changed: 4,
      branch: true,
    },
    {
      name: 'nested decorator',
      source:
        'def decorate(fn):\n    return fn\ndef outer():\n    @decorate\n    def target(x):\n        if x:\n            return 1\n        return 0\n    def sibling():\n        return 98\n    return target(True)\nouter()\n',
      changed: 4,
      branch: true,
    },
    {
      name: 'same-line docstring and return',
      source: 'def target():\n    """changed"""; return 1\ntarget()\n',
      changed: 2,
      branch: false,
    },
    {
      name: 'module docstring',
      source:
        '"""changed"""\ndef target(x):\n    if x:\n        return 1\n    return 0\ntarget(True)\n',
      changed: 1,
      branch: true,
      fallback: 'Statement has no executable coverage owner',
    },
    {
      name: 'unmapped parenthesized decorator prefix',
      source:
        'def decorate(fn):\n    return fn\n@(\n    decorate\n)\ndef target(x):\n    if x:\n        return 1\n    return 0\ntarget(True)\n',
      changed: 3,
      branch: true,
      fallback: 'Unmapped significant Python token',
    },
  ])('attributes $name with real Python coverage', ({ source, changed, branch, fallback }) => {
    const root = project()
    const fullSource = source + 'def unrelated():\n    return 99\n'
    const sourcePath = path.join(root, 'backend/example.py')
    const reportPath = path.join(root, 'real-coverage.json')
    write(root, 'backend/example.py', fullSource)
    execFileSync(
      python,
      [
        '-I',
        '-c',
        'import coverage, runpy, sys\ncov = coverage.Coverage(config_file=False, data_file=None, branch=True, include=[sys.argv[1]])\ncov.start()\nrunpy.run_path(sys.argv[1])\ncov.stop()\ncov.json_report(outfile=sys.argv[2])',
        sourcePath,
        reportPath,
      ],
      { encoding: 'utf8' },
    )
    const records = Object.values(JSON.parse(fs.readFileSync(reportPath, 'utf8')).files)
    expect(records).toHaveLength(1)
    const measured = measurePythonFile(records[0], new Set([changed]), sourcePath, python)
    expect(measured.diff.lines.total).toBeGreaterThan(0)
    expect(measured.fallback).toBe(fallback ?? null)
    const unrelatedLine = fullSource.split('\n').findIndex(line => line.includes('return 99')) + 1
    expect(
      measured.uncovered.some(item => item.metric === 'lines' && item.line === unrelatedLine),
    ).toBe(Boolean(fallback))
    const siblingLine = fullSource.split('\n').findIndex(line => line.includes('return 98')) + 1
    if (siblingLine)
      expect(measured.uncovered).not.toContainEqual({ metric: 'lines', line: siblingLine })
    if (branch) {
      expect(measured.diff.branches).toEqual({ total: 2, covered: 1 })
      expect(measured.uncovered.some(item => item.metric === 'branches')).toBe(true)
    }
  })
  it('rejects inconsistent summaries, duplicate arcs and non-branch reports', () => {
    const root = project()
    const value = record()
    value.summary.num_branches = 3
    expect(() => evaluateCoverage(root, report(value), new Map(), baseline, options)).toThrow(
      /summary/,
    )
    const duplicate = record()
    duplicate.missing_branches = [[2, 5]]
    expect(() => evaluateCoverage(root, report(duplicate), new Map(), baseline, options)).toThrow(
      /overlapping/,
    )
    expect(() =>
      evaluateCoverage(
        root,
        { ...report(), meta: { branch_coverage: false } },
        new Map(),
        baseline,
        options,
      ),
    ).toThrow(/branch coverage/)
  })
  it('normalizes Windows paths before validation and rejects missing, duplicate and extra sources', () => {
    const root = project()
    expect(
      evaluateCoverage(
        root,
        { meta: { branch_coverage: true }, files: { 'backend\\example.py': record() } },
        new Map(),
        baseline,
        options,
      ).status,
    ).toBe('pass')
    expect(() =>
      evaluateCoverage(
        root,
        { meta: { branch_coverage: true }, files: { '../backend/example.py': record() } },
        new Map(),
        baseline,
        options,
      ),
    ).toThrow(/Unexpected/)
    expect(() =>
      evaluateCoverage(
        root,
        {
          meta: { branch_coverage: true },
          files: { 'backend/example.py': record(), 'backend\\example.py': record() },
        },
        new Map(),
        baseline,
        options,
      ),
    ).toThrow(/duplicate/)
    write(root, 'backend/unimported.py', 'value = 1\n')
    expect(() => evaluateCoverage(root, report(), new Map(), baseline, options)).toThrow(
      /Source omitted/,
    )
    fs.unlinkSync(path.join(root, 'backend/unimported.py'))
    expect(() =>
      evaluateCoverage(
        root,
        {
          meta: { branch_coverage: true },
          files: { ...report().files, 'backend/absent.py': record() },
        },
        new Map(),
        baseline,
        options,
      ),
    ).toThrow(/absent source/)
  })
  it('uses the same Git change and baseline trust lifecycle for backend', () => {
    const root = project()
    const base = git(root, 'rev-parse', 'HEAD')
    git(root, 'mv', 'backend/example.py', 'backend/renamed.py')
    write(root, 'backend/added.py', 'value = 1\n')
    git(root, 'add', 'backend/added.py')
    git(root, 'commit', '-qm', 'added')
    write(root, 'backend/added.py', 'value = 2\n')
    git(root, 'add', 'backend/added.py')
    write(root, 'backend/renamed.py', 'value = 3\n')
    write(root, 'backend/new.py', 'value = 4\n')
    const changes = changedLines(root, base, 'backend')
    expect(changes.get('backend/example.py')?.deleted).toBe(true)
    for (const name of ['renamed', 'added', 'new'])
      expect(changes.get(`backend/${name}.py`)?.lines).toContain(1)
    expect(changedLines(root, base).size).toBe(0)
    expect(verifyBaseline(root, base, undefined, 'backend').trust).toBe('git')
    const lowered = structuredClone(baseline)
    lowered.metrics.lines.covered = 49
    const bytes = JSON.stringify(lowered) + '\n'
    write(root, backendBaselinePath, bytes)
    expect(() => verifyBaseline(root, base, sha256(bytes), 'backend')).toThrow(/cannot decrease/)
    git(root, 'rm', '-f', backendBaselinePath)
    git(root, 'commit', '-qm', 'no baseline')
    const original = JSON.stringify(baseline) + '\n'
    write(root, backendBaselinePath, original)
    expect(() => verifyBaseline(root, 'HEAD', undefined, 'backend')).toThrow(/explicit SHA-256/)
    expect(verifyBaseline(root, 'HEAD', sha256(original), 'backend').trust).toBe(
      'explicit-bootstrap-hash',
    )
  })
  it('invalidates stale evidence if Python cannot run', () => {
    const root = project()
    write(root, 'artifacts/coverage-gate/backend-latest/coverage/coverage.json', '{}')
    const result = runCoverageGate({
      root,
      base: 'HEAD',
      scope: 'backend',
      python: path.join(root, 'missing-python'),
    })
    expect(result.status).toBe('tool-error')
    expect(result.error).toMatch(/process failed/)
    expect(
      fs.existsSync(
        path.join(root, 'artifacts/coverage-gate/backend-latest/coverage/coverage.json'),
      ),
    ).toBe(false)
  })
  it('clears every stale report even when trust validation fails before execution', () => {
    const root = project()
    for (const name of [
      'coverage/coverage.json',
      'coverage/tests.xml',
      'coverage/html/index.html',
      'execution.json',
      'coverage.log',
    ])
      write(root, `artifacts/coverage-gate/backend-latest/${name}`, 'stale success')
    fs.unlinkSync(path.join(root, backendBaselinePath))
    const gate = runCoverageGate({ root, base: 'HEAD', scope: 'backend', python })
    expect(gate.status).toBe('tool-error')
    expect(gate.error).toMatch(/^ENOENT:/)
    expect(gate.error).toContain(path.join(root, backendBaselinePath))
    for (const name of [
      'coverage/coverage.json',
      'coverage/tests.xml',
      'coverage/html/index.html',
      'execution.json',
    ])
      expect(fs.existsSync(path.join(root, `artifacts/coverage-gate/backend-latest/${name}`))).toBe(
        false,
      )
    expect(
      fs.readFileSync(
        path.join(root, 'artifacts/coverage-gate/backend-latest/coverage.log'),
        'utf8',
      ),
    ).toBe('')
  })
  it('enforces the same exact overall drop boundary for backend', () => {
    const root = project()
    const value = {
      executed_lines: Array.from({ length: 995 }, (_, index) => index + 1),
      missing_lines: [996, 997, 998, 999, 1000],
      excluded_lines: [],
      executed_branches: [],
      missing_branches: [],
      summary: {
        num_statements: 1000,
        covered_lines: 995,
        missing_lines: 5,
        excluded_lines: 0,
        num_branches: 0,
        covered_branches: 0,
        missing_branches: 0,
      },
    }
    const waterline = structuredClone(baseline)
    waterline.metrics.lines = { total: 1000, covered: 1000 }
    expect(evaluateCoverage(root, report(value), new Map(), waterline, options).violations).toEqual(
      [],
    )
    value.executed_lines.pop()
    value.missing_lines.unshift(995)
    value.summary.covered_lines--
    value.summary.missing_lines++
    expect(
      evaluateCoverage(root, report(value), new Map(), waterline, options).violations,
    ).toContainEqual(expect.objectContaining({ rule: 'overall-drop', actual: 99.4 }))
  })
  it.each(['backend/example.py', 'backend/tests/test_example.py', 'pyproject.toml'])(
    'rejects changed inputs during real Python instrumentation: %s',
    name => {
      const root = project()
      write(
        root,
        'backend/tests/test_example.py',
        `from pathlib import Path\n\ndef test_mutation():\n    target = Path(${JSON.stringify(name)})\n    target.write_text(target.read_text() + "\\n# changed during execution\\n")\n`,
      )
      const result = runCoverageGate({ root, base: 'HEAD', scope: 'backend', python })
      expect(result.status).toBe('tool-error')
      expect(result.error).toMatch(/inputs changed/)
    },
    30000,
  )
  it('writes measurement candidates only under ignored evidence, never a gate pass or trusted baseline', () => {
    const root = project()
    fs.unlinkSync(path.join(root, backendBaselinePath))
    write(
      root,
      'backend/tests/test_example.py',
      'from backend.example import choose\n\ndef test_both():\n    assert choose(True) == 1\n    assert choose(False) == 2\n',
    )
    const result = runCoverageGate({
      root,
      base: 'HEAD',
      scope: 'backend',
      python,
      mode: 'measure',
    })
    expect(result.error).toBeUndefined()
    expect(result.status).toBe('measurement-only')
    expect(result.baseline).toBeNull()
    expect(result.candidateSha256).toHaveLength(64)
    expect(fs.existsSync(path.join(root, backendBaselinePath))).toBe(false)
    const bytes = fs.readFileSync(
      path.join(root, 'artifacts/coverage-gate/backend-latest/baseline-candidate.json'),
    )
    expect(sha256(bytes)).toBe(result.candidateSha256)
    const gate = runCoverageGate({ root, base: 'HEAD', scope: 'backend', python })
    expect(gate.status).toBe('tool-error')
    expect(gate.error).toMatch(/^ENOENT:/)
    expect(gate.error).toContain(path.join(root, backendBaselinePath))
    expect(
      fs.existsSync(
        path.join(root, 'artifacts/coverage-gate/backend-latest/baseline-candidate.json'),
      ),
    ).toBe(false)
  }, 30000)
  it.each([
    ['empty', '# no tests\n', /process failed/],
    ['failed', 'def test_failure():\n    assert False\n', /process failed/],
    [
      'skipped',
      'import pytest\n\ndef test_skipped():\n    pytest.skip("fixture")\n',
      /execution evidence/,
    ],
  ])(
    'rejects %s test runs',
    (_label, source, error) => {
      const root = project()
      write(root, 'backend/tests/test_example.py', source as string)
      const result = runCoverageGate({ root, base: 'HEAD', scope: 'backend', python })
      expect(result.status).toBe('tool-error')
      expect(result.error).toMatch(error as RegExp)
    },
    30000,
  )
  it('runs actual pytest coverage and rejects an uncovered changed branch', () => {
    const root = project()
    write(
      root,
      'backend/example.py',
      fs
        .readFileSync(path.join(root, 'backend/example.py'), 'utf8')
        .replace('        value', '        value == 1'),
    )
    write(
      root,
      'backend/tests/test_example.py',
      'from backend.example import choose\n\ndef test_positive():\n    assert choose(1) == 1\n',
    )
    const result = runCoverageGate({ root, base: 'HEAD', scope: 'backend', python })
    const evidence = path.join(
      repository,
      'artifacts/fixes/30/python-implementation/instrumentation',
    )
    fs.mkdirSync(evidence, { recursive: true })
    fs.cpSync(path.join(root, 'artifacts/coverage-gate/backend-latest'), evidence, {
      recursive: true,
    })
    expect(result.error).toBeUndefined()
    expect(result.status).toBe('fail')
    expect(result.testsPassed).toBe(1)
    expect(result.testEvidence.versions.coverage).toBeTruthy()
    expect(result.testsEvidenceSha256).toHaveLength(64)
    expect(result.violations).toContainEqual(
      expect.objectContaining({ rule: 'core-diff', metric: 'branches' }),
    )
  }, 30000)
})
