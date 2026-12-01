import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import * as prettier from 'prettier'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  baselinePath,
  changedLines,
  evaluateCoverage,
  measureFile,
  percentage,
  runCoverageGate,
  sha256,
  verifyBaseline,
  verifyPolicy,
  policyPath,
} from '../../scripts/validation/coverage-gate.mjs'
import { testExecutionBudget } from '../../scripts/validation/test-execution-budget.mts'
import { isSource, layerFor, policy } from '../../scripts/validation/coverage-policy.mjs'

const repository = fileURLToPath(new URL('../../', import.meta.url))
const temporary: string[] = []
const baseline = {
  schemaVersion: 1,
  scope: 'frontend',
  provenance: { description: 'Independent fixture' },
  metrics: Object.fromEntries(
    ['lines', 'statements', 'branches', 'functions'].map(name => [
      name,
      { total: 100, covered: 50 },
    ]),
  ),
}
/** Run Git inside the temporary coverage repository. */
const git = (root: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
/** Write a file under the coverage fixture root. */
const write = (root: string, name: string, contents: string) => {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
  fs.writeFileSync(path.join(root, name), contents)
}
/** Create an isolated repository and its gate inputs. */
function project() {
  const parent = path.join(repository, 'artifacts')
  fs.mkdirSync(parent, { recursive: true })
  const root = fs.mkdtempSync(path.join(parent, 'coverage-contract-'))
  temporary.push(root)
  git(root, 'init', '-q')
  git(root, 'config', 'user.email', 'coverage@example.invalid')
  git(root, 'config', 'user.name', 'Coverage contract')
  write(root, '.gitignore', 'artifacts/\nnode_modules/\n')
  write(root, 'src/common/utils/example.ts', 'export const value = 1\nexport const other = 2\n')
  write(root, baselinePath, `${JSON.stringify(baseline)}\n`)
  write(root, policyPath, fs.readFileSync(path.join(repository, policyPath), 'utf8'))
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'fixture')
  return root
}
// Config-less legacy fixtures deliberately exercise the conservative raw path.
// Formatting fixtures use the actual repository options and installed formatter.
const formatOptions = JSON.parse(fs.readFileSync(path.join(repository, '.prettierrc.json'), 'utf8'))
/** Format the fixture source with the reference Prettier settings. */
const formatted = (source: string, file = 'example.ts') =>
  prettier.format(source, { ...formatOptions, filepath: file })
/** Install the reference formatting configuration in the fixture. */
function enableFormatting(root: string) {
  write(
    root,
    '.prettierrc.json',
    fs.readFileSync(path.join(repository, '.prettierrc.json'), 'utf8'),
  )
}
/** Write, stage and commit a fixture source revision. */
function commitSource(root: string, source: string, file = 'src/common/utils/example.ts') {
  write(root, file, source)
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'unformatted trusted source')
}
/** Construct a measured Istanbul source span. */
const loc = (line: number, end = line) => ({
  start: { line, column: 0 },
  end: { line: end, column: 20 },
})
/** Build a two-statement coverage record with controllable hit counts. */
function coverage(hits = [1, 1]) {
  return {
    statementMap: { 0: loc(1), 1: loc(2) },
    s: { 0: hits[0], 1: hits[1] },
    fnMap: { 0: { loc: loc(1, 2) } },
    f: { 0: 1 },
    branchMap: { 0: { loc: loc(1), locations: [loc(1), loc(2)] } },
    b: { 0: hits },
  }
}
afterEach(() => {
  for (const directory of temporary.splice(0)) {
    if (!directory.startsWith(path.join(repository, 'artifacts') + path.sep))
      throw new Error('Unexpected fixture path')
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

describe('coverage policy and executable locations', () => {
  it('keeps interaction hooks and TSX logic covered; pure domain helpers get core rules', () => {
    expect(isSource('tests/helpers/reactDom.ts')).toBe(false)
    expect(layerFor('src/app/useEditor.ts')).toBe('application')
    expect(layerFor('src/features/foo/hooks/useThing.tsx')).toBe('application')
    expect(layerFor('src/features/foo/components/Editor.tsx')).toBe('application')
    expect(layerFor('src/features/foo/foo.store.ts')).toBe('application')
    expect(layerFor('src/features/calculation/networkCompiler.ts')).toBe('core')
    expect(layerFor('src/features/calculation/calculationTransport.ts')).toBe('integration')
  })
  it('does not let covered statements on the same line hide uncovered logic or branch arms', () => {
    const record = coverage([1, 0])
    record.statementMap[1] = loc(1)
    const result = measureFile(record, new Set([1]))
    expect(result.diff.lines).toEqual({ total: 1, covered: 1 })
    expect(result.diff.statements).toEqual({ total: 2, covered: 1 })
    expect(result.diff.branches).toEqual({ total: 2, covered: 1 })
  })
  it('includes changed multiline executable expressions and uses null for empty denominators', () => {
    const record = coverage()
    record.statementMap[0] = loc(1, 5)
    expect(measureFile(record, new Set([4])).diff.statements).toEqual({ total: 1, covered: 1 })
    expect(percentage({ total: 0, covered: 0 })).toBeNull()
    expect(measureFile(record, new Set([20])).diff.statements).toEqual({ total: 0, covered: 0 })
  })
  it('rejects incomplete counters, malformed locations and invalid hits', () => {
    const incomplete = coverage()
    delete (incomplete.s as Record<string, number>)[1]
    expect(() => measureFile(incomplete, new Set([1]))).toThrow(/Malformed/)
    expect(() => measureFile(coverage([1, -1]), new Set([1]))).toThrow(/Invalid/)
    const invalid = coverage()
    invalid.branchMap[0].locations[1] = loc(0)
    expect(() => measureFile(invalid, new Set([1]))).toThrow(/Invalid/)
  })
})

describe('actual Git change and baseline contracts', () => {
  it('keeps the maintained suite Git-visible and snapshots its actual source', () => {
    const relative = path.relative(repository, fileURLToPath(import.meta.url)).replaceAll('\\', '/')
    expect(
      git(repository, 'ls-files', '--cached', '--others', '--exclude-standard', '--', relative),
    ).toBe(relative)
  })
  it('rejects changed thresholds and classifier exceptions despite replacement hashes', () => {
    const root = project()
    expect(verifyPolicy(root, 'HEAD').trust).toBe('git')
    const original = fs.readFileSync(path.join(root, policyPath), 'utf8')
    for (const bytes of [
      original.replace('diffMinimum: 85', 'diffMinimum: 0'),
      original.replace(
        'presentationFiles: []',
        "presentationFiles: ['src/common/utils/example.ts']",
      ),
      original.replace("return 'core'", "return 'application'"),
    ]) {
      write(root, policyPath, bytes)
      expect(() => verifyPolicy(root, 'HEAD', sha256(bytes))).toThrow(/policy changed/)
    }
  })
  it('requires a pinned first-introduction policy and rejects in-memory weakening', () => {
    const root = project()
    const bytes = fs.readFileSync(path.join(root, policyPath), 'utf8').replaceAll('\r\n', '\n')
    git(root, 'rm', policyPath)
    git(root, 'commit', '-qm', 'no policy')
    write(root, policyPath, bytes)
    expect(() => verifyPolicy(root, 'HEAD')).toThrow(/explicit SHA-256/)
    expect(verifyPolicy(root, 'HEAD', sha256(bytes)).trust).toBe('explicit-bootstrap-hash')
    expect(() => {
      policy.diffMinimum = 0
    }).toThrow(TypeError)
    expect(() => {
      policy.presentationFiles.push('src/common/utils/example.ts')
    }).toThrow(TypeError)
  })
  it('includes committed, staged, unstaged, untracked, renamed and deleted paths against the base', () => {
    const root = project()
    const base = git(root, 'rev-parse', 'HEAD')
    write(root, 'src/committed.ts', 'export const a = 1\n')
    git(root, 'add', 'src/committed.ts')
    git(root, 'commit', '-qm', 'added')
    git(root, 'mv', 'src/common/utils/example.ts', 'src/renamed.ts')
    write(root, 'src/staged.ts', 'export const staged = 1\n')
    git(root, 'add', 'src/staged.ts')
    write(root, 'src/committed.ts', 'export const a = 2\n')
    write(root, 'src/untracked.tsx', 'export const added = 3\n')
    write(root, 'src/ignored.test.ts', 'test content')
    const changes = changedLines(root, base)
    expect(changes.get('src/common/utils/example.ts')).toEqual({ deleted: true, lines: [] })
    expect(changes.get('src/renamed.ts')?.lines).toEqual([1, 2])
    expect(changes.get('src/committed.ts')?.lines).toEqual([1])
    expect(changes.get('src/staged.ts')?.lines).toEqual([1])
    expect(changes.get('src/untracked.tsx')?.lines).toContain(1)
    expect(changes.has('src/ignored.test.ts')).toBe(false)
  })
  it('removes only mechanical TS/TSX formatting against the fixed cumulative base', async () => {
    const root = project()
    enableFormatting(root)
    const sources = {
      'src/common/utils/example.ts':
        'export function choose(value:boolean){if(value){return "first";}return "other";}\n',
      'src/View.tsx':
        'export const View=()=>{return <section title="hello"><span>World</span></section>;};\n',
    }
    for (const [file, source] of Object.entries(sources)) write(root, file, source)
    git(root, 'add', '.')
    git(root, 'commit', '-qm', 'unformatted cumulative base')
    const base = git(root, 'rev-parse', 'HEAD')
    for (const [file, source] of Object.entries(sources))
      write(root, file, await formatted(source, file))
    git(root, 'add', '.')
    git(root, 'commit', '-qm', 'mechanical formatting')
    const changes = changedLines(root, base)
    expect(changedLines(path.relative(repository, root), base)).toEqual(changes)
    for (const file of Object.keys(sources)) {
      expect(changes.get(file)?.lines).toEqual([])
      expect(changes.get(file)?.comparison).toMatchObject({
        mode: 'prettier',
        version: '3.9.10',
        configSha256: sha256(fs.readFileSync(path.join(root, '.prettierrc.json'))),
      })
    }
    const current = fs.readFileSync(path.join(root, 'src/common/utils/example.ts'), 'utf8')
    write(root, 'src/common/utils/example.ts', current.replace("'other'", "'third'"))
    const cumulative = changedLines(root, base).get('src/common/utils/example.ts')
    expect(cumulative?.lines).toEqual([
      current.split('\n').findIndex(line => line.includes("'other'")) + 1,
    ])
  })
  it.each([
    { from: 'value > 0', to: 'value < 0' },
    { from: 'return 2', to: 'return 3' },
  ])('retains equal-length semantic edits: $from -> $to', async ({ from, to }) => {
    const root = project()
    enableFormatting(root)
    const original = 'export function choose(value:number){if(value > 0){return 1;}return 2;}\n'
    commitSource(root, original)
    const current = await formatted(original.replace(from, to))
    write(root, 'src/common/utils/example.ts', current)
    const change = changedLines(root, 'HEAD').get('src/common/utils/example.ts')
    const changed = current.split('\n').findIndex(line => line.includes(to)) + 1
    expect(change?.comparison.mode).toBe('prettier')
    expect(change?.lines).toEqual([changed])
  })
  it('keeps canonical multiline hunks in current coverage coordinates', async () => {
    const root = project()
    enableFormatting(root)
    const original =
      'export const payload={firstResourceIdentifier:"aaaaaaaaaaaaaaaaaaaaaaaaa",secondResourceIdentifier:"bbbbbbbbbbbbbbbbbbbbbbbbb",thirdResourceIdentifier:"ccccccccccccccccccccccccc"};export function choose(value:boolean){return value ? payload : null;}\n'
    commitSource(root, original)
    const current = await formatted(
      original.replace('bbbbbbbbbbbbbbbbbbbbbbbbb', 'ddddddddddddddddddddddddd'),
    )
    write(root, 'src/common/utils/example.ts', current)
    const line =
      current.split('\n').findIndex(text => text.includes('ddddddddddddddddddddddddd')) + 1
    expect(line).toBeGreaterThan(1)
    const change = changedLines(root, 'HEAD').get('src/common/utils/example.ts')
    expect(change?.lines).toEqual([line])
    const record = coverage([1, 0])
    record.statementMap[0] = loc(1, line)
    record.statementMap[1] = loc(line + 2)
    expect(measureFile(record, new Set(change?.lines)).diff.statements).toEqual({
      total: 1,
      covered: 1,
    })
  })
  it('keeps raw fallback explicit for non-clean and config-less current sources', async () => {
    const root = project()
    const original = 'export const value=1;export const other=2;\n'
    commitSource(root, original)
    write(root, 'src/common/utils/example.ts', await formatted(original))
    expect(changedLines(root, 'HEAD').get('src/common/utils/example.ts')?.comparison).toMatchObject(
      { mode: 'raw', reason: 'no-prettier-config' },
    )
    enableFormatting(root)
    write(root, 'src/common/utils/example.ts', original.replace('other=2', 'other=3'))
    const raw = changedLines(root, 'HEAD').get('src/common/utils/example.ts')
    expect(raw?.comparison).toMatchObject({ mode: 'raw', reason: 'current-not-format-clean' })
    expect(raw?.lines).toEqual([1])
    write(root, '.prettierignore', 'src/common/utils/example.ts\n')
    write(root, 'src/common/utils/example.ts', await formatted(original))
    const ignored = changedLines(root, 'HEAD').get('src/common/utils/example.ts')
    expect(ignored?.comparison).toMatchObject({ mode: 'raw', reason: 'prettier-ignored' })
    expect(ignored?.lines).toEqual([1, 2])
  })
  it('covers every current line of new/renamed files and keeps deleted paths empty', async () => {
    const root = project()
    enableFormatting(root)
    const original = 'export function choose(value:boolean){if(value){return 1;}return 2;}\n'
    commitSource(root, original)
    git(root, 'mv', 'src/common/utils/example.ts', 'src/renamed.ts')
    const current = await formatted(original)
    write(root, 'src/renamed.ts', current)
    write(root, 'src/added.ts', current)
    git(root, 'add', 'src/added.ts')
    write(root, 'src/untracked.tsx', current)
    const changes = changedLines(root, 'HEAD')
    const all = current
      .trimEnd()
      .split('\n')
      .map((_, index) => index + 1)
    for (const file of ['src/renamed.ts', 'src/added.ts', 'src/untracked.tsx'])
      expect(changes.get(file)?.lines).toEqual(all)
    expect(changes.get('src/common/utils/example.ts')).toEqual({ deleted: true, lines: [] })
  })
  it.each([
    {
      source: 'export function choose(){const removed=1;return 2;}\n',
      removed: 'const removed=1;',
      lines: [1, 2],
    },
    {
      source: 'export function choose(value:boolean){if(value)return 1;return 2;}\n',
      removed: 'if(value)return 1;',
      lines: [1, 2],
    },
    {
      source: 'export function choose(value:boolean){if(value)return 1;return 2;}\n',
      removed: 'return 2;',
      lines: [2, 3],
    },
  ])(
    'attributes zero-added-line semantic deletion of $removed to surviving lines',
    async ({ source, removed, lines }) => {
      const root = project()
      enableFormatting(root)
      commitSource(root, source)
      write(root, 'src/common/utils/example.ts', await formatted(source.replace(removed, '')))
      const change = changedLines(root, 'HEAD').get('src/common/utils/example.ts')
      expect(change?.comparison.mode).toBe('prettier')
      expect(change?.lines).toEqual(lines)
      const result = evaluateCoverage(
        root,
        { 'src/common/utils/example.ts': coverage([1, 0]) },
        changedLines(root, 'HEAD'),
        baseline,
      )
      expect(result.violations).toContainEqual(expect.objectContaining({ rule: 'core-diff' }))
      write(root, 'src/common/utils/example.ts', '')
      expect(changedLines(root, 'HEAD').get('src/common/utils/example.ts')?.lines).toEqual([])
    },
  )
  it('fails visibly on current/base parse failures and malformed formatter config', async () => {
    const root = project()
    enableFormatting(root)
    write(root, 'src/common/utils/example.ts', 'export const value = (\n')
    expect(() => changedLines(root, 'HEAD')).toThrow(
      /Coverage diff formatting failed: src\/common\/utils\/example.ts/,
    )
    commitSource(root, 'export const value = (\n')
    write(root, 'src/common/utils/example.ts', await formatted('export const value = 1'))
    expect(() => changedLines(root, 'HEAD')).toThrow(
      /Coverage diff formatting failed: src\/common\/utils\/example.ts/,
    )
    write(root, '.prettierrc.json', '{invalid')
    expect(() => changedLines(root, 'HEAD')).toThrow(/Coverage diff formatting failed/)
  })
  it('retains backend raw hunks and deletion ownership without loading frontend configuration', () => {
    const root = project()
    write(
      root,
      'backend/example.py',
      'def choose(value):\n    if (\n        value\n        and value > 0\n    ):\n        return 1\n    return 2\n',
    )
    git(root, 'add', '.')
    git(root, 'commit', '-qm', 'backend condition')
    write(root, '.prettierrc.json', '{invalid')
    write(
      root,
      'backend/example.py',
      'def choose(value):\n    if (\n        value\n    ):\n        return 1\n    return 2\n',
    )
    expect(changedLines(root, 'HEAD', 'backend').get('backend/example.py')).toEqual({
      deleted: false,
      lines: [3, 4],
    })
  })
  it('never permits a new hash to bypass a decreased trusted baseline', () => {
    const root = project()
    expect(verifyBaseline(root, 'HEAD').trust).toBe('git')
    const reduced = structuredClone(baseline)
    reduced.metrics.lines.covered = 49
    const bytes = `${JSON.stringify(reduced)}\n`
    write(root, baselinePath, bytes)
    expect(() => verifyBaseline(root, 'HEAD', sha256(bytes))).toThrow(/cannot decrease/)
    expect(() => verifyBaseline(root, 'missing-ref', sha256(bytes))).toThrow()
  })
  it('requires an exact explicit hash for first introduction and does not rewrite it', () => {
    const root = project()
    git(root, 'rm', baselinePath)
    git(root, 'commit', '-qm', 'no baseline')
    const bytes = `${JSON.stringify(baseline)}\n`
    write(root, baselinePath, bytes)
    expect(() => verifyBaseline(root, 'HEAD')).toThrow(/explicit SHA-256/)
    expect(() => verifyBaseline(root, 'HEAD', 'bad')).toThrow(/explicit SHA-256/)
    expect(verifyBaseline(root, 'HEAD', sha256(bytes)).trust).toBe('explicit-bootstrap-hash')
    expect(fs.readFileSync(path.join(root, baselinePath), 'utf8')).toBe(bytes)
  })
})

describe('gate decisions and fail-closed execution', () => {
  it('bounds worker contention on large hosts and respects small CI CPU allocations', () => {
    expect(testExecutionBudget(1)).toEqual({
      availableParallelism: 1,
      sourceMaxWorkers: 1,
      infrastructureMaxWorkers: 1,
    })
    expect(testExecutionBudget(2)).toEqual({
      availableParallelism: 2,
      sourceMaxWorkers: 2,
      infrastructureMaxWorkers: 2,
    })
    expect(testExecutionBudget(32)).toEqual({
      availableParallelism: 32,
      sourceMaxWorkers: 4,
      infrastructureMaxWorkers: 2,
    })
    expect(() => testExecutionBudget(0)).toThrow(/Invalid/)
  })
  it('requires every current source report even when summary coverage appears perfect', () => {
    const root = project()
    expect(() => evaluateCoverage(root, {}, new Map(), baseline)).toThrow(/Source omitted/)
    expect(() => evaluateCoverage(root, { total: { pct: 100 } }, new Map(), baseline)).toThrow(
      /Unexpected/,
    )
    write(root, 'src/untracked.ts', 'export const x = 1')
    expect(() =>
      evaluateCoverage(root, { 'src/common/utils/example.ts': coverage() }, new Map(), baseline),
    ).toThrow(/untracked/)
  })
  it('fails uncovered core changes regardless of overall coverage and reports no-change as N/A', () => {
    const root = project()
    const name = 'src/common/utils/example.ts'
    const changes = new Map([[name, { deleted: false, lines: [2] }]])
    const result = evaluateCoverage(root, { [name]: coverage([1, 0]) }, changes, baseline)
    expect(result.status).toBe('fail')
    expect(result.violations).toContainEqual(
      expect.objectContaining({ rule: 'core-diff', metric: 'statements', actual: 0, minimum: 100 }),
    )
    const untouched = evaluateCoverage(root, { [name]: coverage() }, new Map(), baseline)
    expect(untouched.status).toBe('pass')
    expect(untouched.diff.statements.pct).toBeNull()
  })
  it('enforces an exact 0.5 percentage-point overall tolerance without rounded comparisons', () => {
    const root = project()
    const record = coverage() as {
      statementMap: Record<string, ReturnType<typeof loc>>
      s: Record<string, number>
      fnMap: object
      f: object
      branchMap: object
      b: object
    }
    const waterline = structuredClone(baseline)
    waterline.metrics.lines = { total: 1000, covered: 1000 }
    record.statementMap = Object.fromEntries(
      Array.from({ length: 1000 }, (_, index) => [index, loc(index + 1)]),
    )
    record.s = Object.fromEntries(
      Array.from({ length: 1000 }, (_, index) => [index, index < 995 ? 1 : 0]),
    )
    const atBoundary = evaluateCoverage(
      root,
      { 'src/common/utils/example.ts': record },
      new Map(),
      waterline,
    )
    expect(
      atBoundary.violations.some((item: { rule: string }) => item.rule === 'overall-drop'),
    ).toBe(false)
    record.s[994] = 0
    const belowBoundary = evaluateCoverage(
      root,
      { 'src/common/utils/example.ts': record },
      new Map(),
      waterline,
    )
    expect(belowBoundary.violations).toContainEqual(
      expect.objectContaining({
        rule: 'overall-drop',
        metric: 'lines',
        actual: 99.4,
        maximumDrop: 0.5,
      }),
    )
  })
  it('invalidates previous green evidence and fails when the real coverage tool cannot start', () => {
    const root = project()
    write(root, 'artifacts/coverage-gate/latest/summary.json', '{"status":"pass"}')
    write(root, 'artifacts/coverage-gate/latest/coverage/coverage-final.json', '{}')
    const result = runCoverageGate({ root, base: 'HEAD' })
    expect(result.status).toBe('tool-error')
    expect(result.error).toMatch(/process failed/)
    const output = path.join(root, 'artifacts/coverage-gate/latest')
    expect(JSON.parse(fs.readFileSync(path.join(output, 'summary.json'), 'utf8')).status).toBe(
      'tool-error',
    )
    expect(fs.existsSync(path.join(output, 'coverage/coverage-final.json'))).toBe(false)
    expect(fs.readFileSync(path.join(output, 'coverage.log'), 'utf8')).toContain('MODULE_NOT_FOUND')
  })
  it('runs real instrumentation for pure formatting and uncovered semantic changes', async () => {
    const root = project()
    fs.symlinkSync(
      path.join(repository, 'node_modules'),
      path.join(root, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir',
    )
    write(root, 'package.json', '{"type":"module"}')
    write(
      root,
      'vitest.config.mjs',
      `export default { test: { include: ['src/**/*.test.ts'], coverage: { provider: 'v8', include: ['src/**/*.ts'], exclude: ['src/**/*.test.ts'] } } }`,
    )
    enableFormatting(root)
    const original = 'export function choose(value:boolean){if(value)return 1;return 2;}\n'
    commitSource(root, original)
    const base = git(root, 'rev-parse', 'HEAD')
    const current = await formatted(original)
    write(root, 'src/common/utils/example.ts', current)
    write(
      root,
      'src/common/utils/example.test.ts',
      `import { expect, it } from 'vitest'\nimport { choose } from './example'\nit('positive case', () => { expect(choose(true)).toBe(1) })\n`,
    )
    const formatOnly = runCoverageGate({ root, base })
    expect(formatOnly.error).toBeUndefined()
    expect(formatOnly.status, JSON.stringify(formatOnly.violations)).toBe('pass')
    expect(formatOnly.base).toBe(base)
    expect(formatOnly.coreDiff.branches.pct).toBeNull()
    expect(formatOnly.overall.branches.covered).toBeLessThan(formatOnly.overall.branches.total)
    const formatChange = formatOnly.changes['src/common/utils/example.ts']
    expect(formatChange.lines).toEqual([])
    expect(formatChange.comparison.mode).toBe('prettier')
    expect(formatChange.comparison.currentSha256).toBe(
      formatOnly.inputs['src/common/utils/example.ts'],
    )
    expect(formatChange.comparison.configSha256).toBe(formatOnly.inputs['.prettierrc.json'])
    const saved = JSON.parse(
      fs.readFileSync(path.join(root, 'artifacts/coverage-gate/latest/summary.json'), 'utf8'),
    )
    expect(saved.changes['src/common/utils/example.ts'].comparison).toEqual(formatChange.comparison)
    write(root, 'src/common/utils/example.ts', current.replace('return 2', 'return 3'))
    const semantic = runCoverageGate({ root, base })
    expect(semantic.error).toBeUndefined()
    expect(semantic.status).toBe('fail')
    expect(semantic.violations).toContainEqual(expect.objectContaining({ rule: 'core-diff' }))

    write(root, 'src/common/utils/example.ts', current.replace('if (value)', 'if (value === true)'))
    git(root, 'add', '.')
    git(root, 'commit', '-qm', 'semantic coverage change')

    const previousBaseRef = process.env.COVERAGE_BASE_REF
    let result: ReturnType<typeof runCoverageGate>
    try {
      process.env.COVERAGE_BASE_REF = base
      result = runCoverageGate({ root })
    } finally {
      if (previousBaseRef === undefined) delete process.env.COVERAGE_BASE_REF
      else process.env.COVERAGE_BASE_REF = previousBaseRef
    }
    expect(result.base).toBe(base)
    const evidenceParent = path.join(repository, 'artifacts/coverage-gate')
    fs.mkdirSync(evidenceParent, { recursive: true })
    fs.cpSync(
      path.join(root, 'artifacts/coverage-gate/latest'),
      fs.mkdtempSync(path.join(evidenceParent, 'instrumentation-')),
      { recursive: true },
    )
    expect(result.error).toBeUndefined()
    expect(result.status).toBe('fail')
    expect(result.testsPassed).toBe(1)
    expect(result.violations).toContainEqual(
      expect.objectContaining({ rule: 'core-diff', metric: 'branches' }),
    )
    expect(result.mutationRequired).toEqual(['src/common/utils/example.ts'])
    const evidence = JSON.parse(
      fs.readFileSync(
        path.join(root, 'artifacts/coverage-gate/latest/coverage/coverage-final.json'),
        'utf8',
      ),
    )
    expect(Object.values(evidence)).toHaveLength(1)
    expect(result.coverageSha256).toHaveLength(64)
    const execution = JSON.parse(
      fs.readFileSync(path.join(root, 'artifacts/coverage-gate/latest/execution.json'), 'utf8'),
    )
    expect(execution.executionBudget).toEqual(testExecutionBudget())
    // CLI overrides apply to every project and would erase the separate budgets.
    expect(execution.command.some((argument: string) => argument.startsWith('--maxWorkers'))).toBe(
      false,
    )
    expect(
      execution.command.some((argument: string) => /timeout|exclude|isolate/i.test(argument)),
    ).toBe(false)
  })
})

it('normalizes the pinned formatter second pass without reporting formatting as changed code', async () => {
  const root = project()
  enableFormatting(root)
  // Reduced from compactDocument's port mapping; the pinned formatter needs two passes.
  const original =
    'export const outputs = ports.slice(1).map((port, index) => ({ ...encodePort(port, document), portId: port.portId, ratio: node.data.outputs[index].ratio }))\n'
  const first = await formatted(original)
  const second = await formatted(first)
  const third = await formatted(second)
  expect(first).not.toBe(second)
  expect(second).toBe(third)
  commitSource(root, original)
  const file = 'src/common/utils/example.ts'
  write(root, file, first)
  const notClean = changedLines(root, 'HEAD').get(file)
  expect(notClean?.comparison).toMatchObject({ mode: 'raw', reason: 'current-not-format-clean' })
  expect(notClean?.lines.length).toBeGreaterThan(0)
  write(root, file, second)
  const clean = changedLines(root, 'HEAD').get(file)
  expect(clean?.comparison.mode).toBe('prettier')
  expect(clean?.lines).toEqual([])

  // Exercise the same official CLI wrapper used by npm run format, once.
  write(root, file, original)
  execFileSync(
    process.execPath,
    [fileURLToPath(new URL('../../scripts/format-source.mjs', import.meta.url)), file],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  expect(fs.readFileSync(path.join(root, file), 'utf8')).toBe(second)
  execFileSync(
    process.execPath,
    [
      fileURLToPath(new URL('../../node_modules/prettier/bin/prettier.cjs', import.meta.url)),
      '--check',
      file,
    ],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
  )
})
