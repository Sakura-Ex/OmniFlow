import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import ts from 'typescript'
import {
  baselinePath, collectDiagnostics, compareDiagnostics, fingerprintDiagnostic,
  runRatchet, sha256, validateBaseline, verifyTrust,
} from '../../scripts/validation/type-diagnostic-ratchet.mjs'

const temporary: string[] = []
afterEach(() => {
  for (const directory of temporary.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omniflow-ratchet-'))
  temporary.push(root)
  fs.writeFileSync(path.join(root, 'tsconfig.audit.json'), JSON.stringify({
    // These isolated compiler fixtures use primitives, never browser globals.
    // Avoid repeatedly parsing the DOM library during Git/diagnostic round trips.
    compilerOptions: { strict: true, noUncheckedIndexedAccess: true, lib: ['es5'], types: [], skipLibCheck: true, noEmit: true },
    include: ['*.ts'],
  }))
  fs.writeFileSync(path.join(root, 'value.ts'), 'export const value: string = 1\n')
  return { root }
}

function gitAt(root: string) {
  return (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' })
}

let repositoryTemplate: string
beforeAll(() => {
  repositoryTemplate = project().root
  // The suite owns the seed; per-test cleanup owns only its disposable copies.
  temporary.splice(temporary.indexOf(repositoryTemplate), 1)
  const git = gitAt(repositoryTemplate)
  git('init')
  git('add', '.')
  git('-c', 'user.name=Ratchet Test', '-c', 'user.email=ratchet@example.invalid', 'commit', '-m', 'initial')
})

afterAll(() => {
  fs.rmSync(repositoryTemplate, { recursive: true, force: true })
})

function gitProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omniflow-ratchet-'))
  temporary.push(root)
  // Copy the committed seed, including .git, without hardlinks or alternates.
  // Every test owns its index, refs, objects and working tree; the seed is never mutated.
  fs.cpSync(repositoryTemplate, root, { recursive: true })
  const git = gitAt(root)
  return { root, git }
}

function finding(text: string, offset = 0) {
  const file = ts.createSourceFile('/project/example.ts', text, ts.ScriptTarget.Latest)
  return fingerprintDiagnostic({ file, start: offset + text.slice(offset).indexOf('value'), length: 5,
    code: 2322, category: ts.DiagnosticCategory.Error, messageText: 'Type number is not assignable to string.' }, '/project')
}

function baseline(entries = [finding('const value: string = 1')]) {
  const grouped = new Map<string, ReturnType<typeof finding> & { count: number }>()
  for (const entry of entries) grouped.set(entry.fingerprint, { ...entry, count: (grouped.get(entry.fingerprint)?.count ?? 0) + 1 })
  return { schemaVersion: 1, metadata: { tool: 'typescript', version: ts.version, config: 'tsconfig.audit.json',
    configHash: 'a'.repeat(64), fingerprintVersion: 2 }, total: entries.length, diagnostics: [...grouped.values()] }
}

describe('strict diagnostic ratchet', () => {
  it('rejects a replacement finding even when the total stays constant', () => {
    const old = baseline()
    const current = baseline([finding('const value: string = 2')])
    expect(current.total).toBe(old.total)
    expect(compareDiagnostics(old, current)).toHaveLength(1)
  })

  it('ignores line shifts but retains identical diagnostic multiplicities', () => {
    const original = finding('const value: string = 1')
    const shifted = finding('\n// unrelated comment\nconst value: string = 1')
    expect(compareDiagnostics(baseline([original]), baseline([shifted]))).toEqual([])
    expect(compareDiagnostics(baseline([original]), baseline([shifted, shifted]))[0].count).toBe(1)
  })

  it('refuses incomplete, malformed, and incompatible baselines', () => {
    expect(() => validateBaseline({ ...baseline(), total: 2 })).toThrow('Incomplete')
    const corrupt = baseline()
    corrupt.diagnostics[0].context = 'changed'
    expect(() => validateBaseline(corrupt)).toThrow('fingerprint')
    const incompatible = baseline()
    incompatible.metadata.version = '0.0.0'
    expect(() => compareDiagnostics(baseline(), incompatible)).toThrow('metadata')
  })

  it('distinguishes identical real compiler errors transferred between functions in one file', () => {
    const { root } = project()
    const source = (first: string, second: string) => `export function A() {\n  const value: string = ${first}\n  return value\n}\nexport function B() {\n  const value: string = ${second}\n  return value\n}\n`
    const filename = path.join(root, 'value.ts')
    fs.writeFileSync(filename, source('1', '"ok"'))
    const old = collectDiagnostics(root)
    fs.writeFileSync(filename, '\n// unrelated line shift\n' + source('1', '"ok"'))
    expect(compareDiagnostics(old, collectDiagnostics(root))).toEqual([])
    fs.writeFileSync(filename, source('"ok"', '1'))
    const current = collectDiagnostics(root)
    expect(old.total).toBe(1)
    expect(current.total).toBe(old.total)
    expect(current.diagnostics[0].context).toBe(old.diagnostics[0].context)
    const added = compareDiagnostics(old, current)
    expect(added).toHaveLength(1)
    expect(added[0].scope).toContain('FunctionDeclaration:B')
    expect(old.diagnostics[0].scope).toContain('FunctionDeclaration:A')
  })

  it('requires explicit initial trust and detects baseline changes against Git', () => {
    const { root, git } = gitProject()
    const untouched = gitProject().root
    const bytes = JSON.stringify(baseline())
    expect(() => verifyTrust(root, 'HEAD', bytes)).toThrow('absent')
    expect(() => verifyTrust(root, 'HEAD', bytes, '0'.repeat(64))).toThrow('absent')
    expect(verifyTrust(root, 'HEAD', bytes, sha256(bytes)).trust).toBe('explicit-bootstrap-hash')
    fs.mkdirSync(path.dirname(path.join(root, baselinePath)), { recursive: true })
    fs.writeFileSync(path.join(root, baselinePath), bytes)
    git('add', '.')
    git('-c', 'user.name=Ratchet Test', '-c', 'user.email=ratchet@example.invalid', 'commit', '-m', 'baseline')
    expect(verifyTrust(root, 'HEAD', bytes).trust).toBe('git')
    expect(verifyTrust(root, 'HEAD', bytes, '0'.repeat(64)).trust).toBe('git')
    // The real baseline commit must not advance another copy's refs or index,
    // nor write its baseline. Reuse this trust round trip to check isolation.
    for (const other of [untouched, repositoryTemplate]) {
      expect(() => verifyTrust(other, 'HEAD', bytes)).toThrow('absent')
      expect(gitAt(other)('status', '--porcelain')).toBe('')
      expect(fs.existsSync(path.join(other, baselinePath))).toBe(false)
    }
    expect(() => verifyTrust(root, 'HEAD', `${bytes} `, sha256(`${bytes} `))).toThrow('Baseline changed')
    expect(() => verifyTrust(root, 'missing-ref', bytes)).toThrow()
  })

  it('checks real compiler diagnostics across unchanged callers and never rewrites a baseline', () => {
    const { root, git } = gitProject()
    fs.writeFileSync(path.join(root, 'value.ts'), 'export const value = "ok"\n')
    fs.writeFileSync(path.join(root, 'caller.ts'), 'import { value } from "./value"\nexport const result: string = value\n')
    runRatchet({ root, command: 'bootstrap' })
    const bytes = fs.readFileSync(path.join(root, baselinePath), 'utf8')
    expect(runRatchet({ root, expectedHash: sha256(bytes) }).status).toBe('pass')
    expect(() => runRatchet({ root, command: 'bootstrap' })).toThrow('overwrite')
    git('add', '.')
    git('-c', 'user.name=Ratchet Test', '-c', 'user.email=ratchet@example.invalid', 'commit', '-m', 'baseline')
    fs.writeFileSync(path.join(root, 'value.ts'), 'export const value = 1\n')
    const report = runRatchet({ root })
    expect(report.status).toBe('regression')
    expect(report.changedFiles).toEqual(['value.ts'])
    expect(report.newDiagnostics).toEqual([expect.objectContaining({ file: 'caller.ts', fileChanged: false, code: 2322 })])
    expect(fs.readFileSync(path.join(root, baselinePath), 'utf8')).toBe(bytes)
  })

  it('explicitly prunes fixed debt and rejects its recurrence after the reduced baseline is committed', () => {
    const { root, git } = gitProject()
    runRatchet({ root, command: 'bootstrap' })
    const filename = path.join(root, baselinePath)
    const originalBytes = fs.readFileSync(filename, 'utf8')
    expect(() => runRatchet({ root, command: 'prune', expectedHash: sha256(originalBytes) })).toThrow('already present')
    git('add', '.')
    git('-c', 'user.name=Ratchet Test', '-c', 'user.email=ratchet@example.invalid', 'commit', '-m', 'baseline')
    fs.writeFileSync(path.join(root, 'value.ts'), 'export const value: string = "fixed"\n')
    expect(runRatchet({ root }).status).toBe('pass')
    expect(fs.readFileSync(filename, 'utf8')).toBe(originalBytes)
    expect(runRatchet({ root, command: 'prune' })).toMatchObject({ status: 'pruned', previousTotal: 1, currentTotal: 0 })
    const prunedBytes = fs.readFileSync(filename, 'utf8')
    expect(runRatchet({ root })).toMatchObject({ status: 'pass', baselineChange: { status: 'monotonic-prune', removedDiagnosticCount: 1 } })
    expect(() => runRatchet({ root, command: 'prune' })).toThrow('strict reduction')
    git('add', '.')
    git('-c', 'user.name=Ratchet Test', '-c', 'user.email=ratchet@example.invalid', 'commit', '-m', 'pruned baseline')
    fs.writeFileSync(path.join(root, 'value.ts'), 'export const value: string = 1\n')
    expect(runRatchet({ root })).toMatchObject({ status: 'regression', newDiagnosticCount: 1 })
    expect(() => runRatchet({ root, command: 'prune' })).toThrow('new fingerprints')
    expect(fs.readFileSync(filename, 'utf8')).toBe(prunedBytes)
    // Reintroducing the original allowance cannot be authorized with its hash.
    fs.writeFileSync(filename, originalBytes)
    expect(() => runRatchet({ root, expectedHash: sha256(originalBytes) })).toThrow('Baseline changed')
  })

  it('refuses pruning when fixed old debt is mixed with a new finding', () => {
    const { root, git } = gitProject()
    runRatchet({ root, command: 'bootstrap' })
    git('add', '.')
    git('-c', 'user.name=Ratchet Test', '-c', 'user.email=ratchet@example.invalid', 'commit', '-m', 'baseline')
    const filename = path.join(root, baselinePath)
    const bytes = fs.readFileSync(filename, 'utf8')
    fs.writeFileSync(path.join(root, 'value.ts'), 'export const replacement: string = 1\n')
    expect(() => runRatchet({ root, command: 'prune' })).toThrow('new fingerprints')
    expect(fs.readFileSync(filename, 'utf8')).toBe(bytes)
    fs.writeFileSync(filename, `${bytes} `)
    expect(() => runRatchet({ root })).toThrow('Baseline changed')
    expect(fs.readFileSync(filename, 'utf8')).toBe(`${bytes} `)
  })

  it('fails closed on compiler configuration errors and produces a nonzero JSON CLI failure', () => {
    const { root } = project()
    fs.writeFileSync(path.join(root, 'tsconfig.audit.json'), '{ invalid')
    expect(() => collectDiagnostics(root)).toThrow()
    const cli = path.resolve('scripts/validation/type-diagnostic-ratchet.mjs')
    const result = spawnSync(process.execPath, [cli, 'bootstrap'], { cwd: root, encoding: 'utf8' })
    expect(result.status).toBe(1)
    expect(JSON.parse(result.stdout).status).toBe('tool-error')
    expect(fs.existsSync(path.join(root, baselinePath))).toBe(false)
  })
})
