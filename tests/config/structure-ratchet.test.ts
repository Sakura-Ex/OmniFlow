import { afterEach, expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  baselinePath,
  runRatchet,
  sha256,
  validateBaseline,
} from '../../scripts/validation/structure-ratchet.mjs'

const temporary: string[] = []
afterEach(() => {
  for (const root of temporary.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})
const source = (lines: number, width = 1) => Array(lines).fill('x'.repeat(width)).join('\n') + '\n'

function project(initial: Record<string, string> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omniflow structure '))
  temporary.push(root)
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.autocrlf=false',
        '-c',
        'core.hooksPath=',
        '-c',
        'user.name=Structure Test',
        '-c',
        'user.email=structure@example.invalid',
        ...args,
      ],
      { cwd: root, encoding: 'utf8', stdio: 'pipe' },
    )
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), text)
  }
  const commit = () => {
    git('add', '.')
    git('commit', '--allow-empty', '-m', 'fixture')
  }
  for (const [file, text] of Object.entries(initial)) write(file, text)
  git('init')
  commit()
  const run = (options = {}) => runRatchet({ root, ...options })
  const read = () => fs.readFileSync(path.join(root, baselinePath), 'utf8')
  const bootstrap = () => {
    const candidate = run({ command: 'candidate' })
    run({ command: 'bootstrap', expectedHash: candidate.baselineSha256 })
    commit()
  }
  return { root, write, commit, run, read, bootstrap }
}

it('allows healthy growth to 300/120 and rejects new debt without rewriting the baseline', () => {
  const p = project({ 'src/existing.ts': source(10, 10) })
  p.bootstrap()
  const bytes = p.read()
  expect(JSON.parse(bytes).files).toEqual({})
  p.write('src/existing.ts', source(300, 120))
  p.write('src/new.tsx', source(300, 120))
  expect(p.run().status).toBe('pass')
  p.write('src/new.tsx', source(301, 120))
  expect(p.run().regressions).toEqual([
    { file: 'src/new.tsx', metric: 'lines', actual: 301, allowed: 300 },
  ])
  p.write('src/new.tsx', source(1, 121))
  expect(p.run().regressions).toEqual([
    { file: 'src/new.tsx', metric: 'maxLineLength', actual: 121, allowed: 120 },
    { file: 'src/new.tsx', metric: 'longLines', actual: 1, allowed: 0 },
  ])
  expect(p.read()).toBe(bytes)
})

it('ratchets each debt metric while healthy metrics stay free, then prunes real improvements', () => {
  const p = project({ 'src/large.ts': source(310), 'src/wide.ts': source(3, 125) })
  p.bootstrap()
  p.write('src/large.ts', source(311))
  expect(p.run().status).toBe('regression')
  p.write('src/large.ts', source(310, 120))
  p.write('src/wide.ts', source(300, 120))
  expect(p.run().status).toBe('pass')
  p.write('src/wide.ts', source(4, 124))
  expect(p.run().regressions).toEqual([
    { file: 'src/wide.ts', metric: 'longLines', actual: 4, allowed: 3 },
  ])
  p.write('src/wide.ts', source(2, 126))
  expect(p.run().regressions[0].metric).toBe('maxLineLength')
  expect(() => p.run({ command: 'prune' })).toThrow('new or increased')
  p.write('src/large.ts', source(305))
  p.write('src/wide.ts', source(2, 124))
  expect(p.run().status).toBe('pass')
  expect(JSON.parse(p.read()).files['src/large.ts'].lines).toBe(310)
  expect(p.run({ command: 'prune' }).status).toBe('pruned')
  expect(p.run()).toMatchObject({ status: 'pass', baselineChange: 'monotonic-prune' })
  expect(() => p.run({ command: 'prune' })).toThrow('strict reduction')
  p.commit()
  p.write('src/large.ts', source(306))
  expect(p.run().status).toBe('regression')
})

it('rejects replacement/increased allowances even with their exact hash and validates obvious bad input', () => {
  const p = project({ 'src/debt.ts': source(305) })
  p.bootstrap()
  const original = p.read()
  const baseline = JSON.parse(original)
  for (const files of [{ 'src/debt.ts': { lines: 306 } }, { 'src/other.ts': { lines: 305 } }]) {
    const bytes = JSON.stringify({ ...baseline, files })
    p.write(baselinePath, bytes)
    expect(() => p.run({ expectedHash: sha256(bytes) })).toThrow('Baseline changed')
  }
  p.write(baselinePath, original + ' ')
  expect(() => p.run({ expectedHash: sha256(original + ' ') })).toThrow('Baseline changed')
  for (const files of [
    { '../escape.ts': { lines: 301 } },
    { 'src/debt.ts': { lines: -1 } },
    { 'src/debt.ts': { lines: 1.5 } },
    { 'src/debt.ts': { lines: 300 } },
    { 'src/debt.ts': { unknown: 301 } },
    { 'src/debt.ts': { maxLineLength: 121, longLines: 301 } },
  ])
    expect(() => validateBaseline({ ...baseline, files })).toThrow('Malformed')
})

it('clears deleted or fixed debt through prune, rejects recurrence and cannot bootstrap over trusted debt', () => {
  const p = project({ 'src/deleted.ts': source(301), 'src/fixed.ts': source(1, 121) })
  p.bootstrap()
  const original = p.read()
  fs.unlinkSync(path.join(p.root, 'src/deleted.ts'))
  p.write('src/fixed.ts', source(1, 120))
  expect(p.run().status).toBe('pass')
  expect(p.run({ command: 'prune' }).status).toBe('pruned')
  expect(JSON.parse(p.read()).files).toEqual({})
  p.commit()
  p.write('src/deleted.ts', source(300))
  expect(p.run().status).toBe('pass')
  p.write('src/deleted.ts', source(301))
  expect(p.run().status).toBe('regression')
  p.write(baselinePath, original)
  expect(() => p.run({ expectedHash: sha256(original) })).toThrow('Baseline changed')
  fs.unlinkSync(path.join(p.root, baselinePath))
  const candidate = p.run({ command: 'candidate' })
  expect(() => p.run({ command: 'bootstrap', expectedHash: candidate.baselineSha256 })).toThrow(
    'trusted baseline',
  )
  expect(fs.existsSync(path.join(p.root, baselinePath))).toBe(false)
})

it('excludes tests, declarations, generated sources and all i18n but counts ordinary production source', () => {
  const excluded = [
    'src/a.test.ts',
    'src/a.spec.tsx',
    'src/types.d.ts',
    'src/__tests__/a.ts',
    'src/tests/a.tsx',
    'src/specs/a.ts',
    'src/generated/a.ts',
    'src/__generated__/a.ts',
    'src/a.generated.ts',
    'src/fixtures/a.ts',
    'src/common/i18n/nested/a.ts',
    'tests/large.ts',
    'src/asset.css',
  ]
  const p = project(Object.fromEntries(excluded.map(file => [file, source(301, 121)])))
  p.bootstrap()
  expect(JSON.parse(p.read()).files).toEqual({})
  p.write('src/common/i18nTools.ts', source(301))
  expect(p.run().regressions).toEqual([
    { file: 'src/common/i18nTools.ts', metric: 'lines', actual: 301, allowed: 300 },
  ])
})

it('uses the CLI fixture root, reviewed candidate hash and Git trust without EOL inflation', () => {
  const p = project({ 'src/a.ts': source(301, 121) })
  const cli = fileURLToPath(
    new URL('../../scripts/validation/structure-ratchet.mjs', import.meta.url),
  )
  const invoke = (...args: string[]) => {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd: p.root, encoding: 'utf8' })
    return { code: result.status, report: JSON.parse(result.stdout) }
  }
  const candidate = invoke('candidate', '--root', p.root, '--report', 'candidate.json').report
  const explicit = spawnSync(process.execPath, [cli, 'candidate', '--root', p.root], {
    cwd: os.tmpdir(),
    encoding: 'utf8',
  })
  expect(explicit.status).toBe(0)
  expect(JSON.parse(explicit.stdout)).toEqual(candidate)
  expect(fs.existsSync(path.join(p.root, baselinePath))).toBe(false)
  expect(JSON.parse(fs.readFileSync(path.join(p.root, 'candidate.json'), 'utf8'))).toEqual(
    candidate,
  )
  expect(invoke('bootstrap').code).toBe(1)
  p.write('src/a.ts', source(302, 121))
  expect(invoke('bootstrap', '--expected-baseline-sha256', candidate.baselineSha256).code).toBe(1)
  expect(fs.existsSync(path.join(p.root, baselinePath))).toBe(false)
  p.write('src/a.ts', source(301, 121))
  expect(invoke('bootstrap', '--expected-baseline-sha256', candidate.baselineSha256).code).toBe(0)
  expect(invoke('check').code).toBe(1)
  expect(invoke('check', '--expected-baseline-sha256', candidate.baselineSha256).code).toBe(0)
  expect(() => p.run({ command: 'prune', expectedHash: candidate.baselineSha256 })).toThrow(
    'trusted by Git',
  )
  p.commit()
  p.write('src/a.ts', source(301, 121).replaceAll('\n', '\r\n'))
  p.write(baselinePath, p.read().replaceAll('\n', '\r\n'))
  expect(invoke('check').code).toBe(0)
  p.write('src/a.ts', source(301, 121).slice(0, -1))
  expect(invoke('check').code).toBe(0)
  expect(invoke('bootstrap', '--expected-baseline-sha256', candidate.baselineSha256).code).toBe(1)
  const bytes = p.read()
  expect(invoke('check', '--report', baselinePath).code).toBe(1)
  expect(p.read()).toBe(bytes)
})

it('ratchets the full production named-call total including zero without offsetting file debt', () => {
  const p = project({ 'src/a.ts': 'store.getState()\n', 'src/large.ts': source(302) })
  p.bootstrap()
  const original = p.read()
  p.write('src/new.ts', '(store?.["getState"])?.()\n')
  expect(p.run().regressions).toContainEqual({
    file: 'src',
    metric: 'getStateCalls',
    actual: 2,
    allowed: 1,
  })
  p.write('src/large.ts', source(301))
  expect(() => p.run({ command: 'prune' })).toThrow('new or increased')
  p.write('src/new.ts', '')
  p.write('src/a.ts', '// store.getState()\n')
  p.write('src/large.ts', source(303))
  expect(() => p.run({ command: 'prune' })).toThrow('new or increased')
  p.write('src/large.ts', source(302))
  expect(p.run().status).toBe('pass')
  expect(p.read()).toBe(original)
  expect(p.run({ command: 'prune' }).status).toBe('pruned')
  expect(JSON.parse(p.read()).getStateCalls).toBe(0)
  const pruned = p.read()
  const old = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: p.root, encoding: 'utf8' }).trim()
  p.commit()
  p.write('src/a.ts', 'store.getState()\n')
  expect(p.run({ base: old }).status).toBe('regression')
  const increased = JSON.stringify({ ...JSON.parse(p.read()), getStateCalls: 1 })
  p.write(baselinePath, increased)
  expect(() => p.run({ base: old, expectedHash: sha256(increased) })).toThrow('Baseline changed')
  for (const count of [undefined, null, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])
    expect(() => validateBaseline({ ...JSON.parse(original), getStateCalls: count })).toThrow(
      'Malformed',
    )
  p.write(baselinePath, pruned)
  p.write('src/a.ts', 'const =')
  expect(() => p.run()).toThrow('Invalid TypeScript')
  fs.rmSync(path.join(p.root, 'src'), { recursive: true })
  expect(() => p.run()).toThrow()
})

it('migrates only the reviewed legacy identity and preserves its file allowances across old bases', () => {
  const legacy = fs.readFileSync(
    new URL('../../fixtures/validation/structure-baseline-v1.json', import.meta.url),
    'utf8',
  )
  const p = project({ [baselinePath]: legacy, 'src/a.ts': 'store.getState()\n'.repeat(174) })
  const old = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: p.root, encoding: 'utf8' }).trim()
  const candidate = p.run({ command: 'migration-candidate' })
  expect(candidate.candidate.files).toEqual(JSON.parse(legacy).files)
  expect(() => p.run({ command: 'migrate' })).toThrow('reviewed candidate hash')
  expect(() => p.run({ command: 'migrate', expectedHash: 'fake' })).toThrow(
    'reviewed candidate hash',
  )
  expect(p.read()).toBe(legacy)
  const hash = candidate.baselineSha256
  expect(p.run({ command: 'migrate', expectedHash: hash }).status).toBe('migrated')
  expect(p.run().status).toBe('pass')
  expect(p.run({ expectedHash: hash }).status).toBe('pass')
  expect(() => p.run({ command: 'migrate', expectedHash: hash })).toThrow('schema 1')
  expect(() => p.run({ command: 'prune', expectedHash: hash })).toThrow('trusted by Git')
  p.commit()
  expect(p.run({ base: old }).status).toBe('pass')
  const migrated = p.read()
  p.write(baselinePath, JSON.stringify({ ...JSON.parse(migrated), getStateCalls: 175 }))
  const raised = p.read()
  expect(() => p.run({ base: old, expectedHash: sha256(raised) })).toThrow('Baseline changed')
  p.commit()
  expect(() => p.run({ base: old, expectedHash: sha256(raised) })).toThrow('Baseline changed')
  p.write(baselinePath, legacy)
  expect(() => p.run({ base: old, expectedHash: sha256(legacy) })).toThrow('Malformed')
  const altered = JSON.parse(legacy)
  altered.files['src/App.tsx'].lines++
  p.write(baselinePath, JSON.stringify(altered))
  p.commit()
  const unapproved = p.run({ command: 'migration-candidate' })
  expect(() => p.run({ command: 'migrate', expectedHash: unapproved.baselineSha256 })).toThrow(
    'Unapproved',
  )
})
