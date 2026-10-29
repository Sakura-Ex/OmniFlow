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
  it('keeps real Git baselines portable between roots with spaces and inherited paths', () => {
    const { root, git } = gitProject()
    fs.writeFileSync(path.join(root, 'tsconfig.base.json'), JSON.stringify({
      compilerOptions: { paths: { '@/*': ['./*'] } },
    }))
    const configFile = path.join(root, 'tsconfig.audit.json')
    const config = JSON.parse(fs.readFileSync(configFile, 'utf8'))
    config.extends = './tsconfig.base.json'
    fs.writeFileSync(configFile, JSON.stringify(config))
    runRatchet({ root, command: 'bootstrap' })
    git('add', '.')
    git('-c', 'user.name=Ratchet Test', '-c', 'user.email=ratchet@example.invalid', 'commit', '-m', 'portable baseline')
    const moved = fs.mkdtempSync(path.join(os.tmpdir(), 'omniflow ratchet moved '))
    temporary.push(moved)
    fs.cpSync(root, moved, { recursive: true })
    const original = collectDiagnostics(root)
    const relocated = collectDiagnostics(moved)
    expect(relocated.diagnostics).toEqual(original.diagnostics)
    expect(relocated.metadata).toEqual(original.metadata)
    expect(runRatchet({ root: moved })).toMatchObject({ status: 'pass', baselineTotal: 1, currentTotal: 1 })
    const changed = JSON.parse(fs.readFileSync(path.join(moved, 'tsconfig.base.json'), 'utf8'))
    changed.compilerOptions.paths['@/*'] = ['./different/*']
    fs.writeFileSync(path.join(moved, 'tsconfig.base.json'), JSON.stringify(changed))
    expect(() => runRatchet({ root: moved })).toThrow('metadata')
  })

  it('accepts only the verified forward config hash pair with otherwise identical metadata', () => {
    const old = baseline()
    old.metadata.version = '6.0.3'
    old.metadata.configHash = '05acd280a68af100dbc443245b1b633c365fb24f0abf15bae023129724b4fb7c'
    const portable = structuredClone(old)
    portable.metadata.configHash = 'bfdd43b704182a229586121f6b2d8e1c4e277b9137800aa2c21e7662b5f0345f'
    expect(compareDiagnostics(old, portable)).toEqual([])
    expect(() => compareDiagnostics(portable, old)).toThrow('metadata')
    for (const metadata of [
      { ...portable.metadata, configHash: 'b'.repeat(64) },
      { ...portable.metadata, version: '6.0.4' },
      { ...portable.metadata, fingerprintVersion: 3 },
    ]) expect(() => compareDiagnostics(old, { ...portable, metadata })).toThrow()
    const otherLegacy = structuredClone(old)
    otherLegacy.metadata.configHash = 'c'.repeat(64)
    expect(() => compareDiagnostics(otherLegacy, portable)).toThrow('metadata')
    const replacement = baseline([finding('const value: string = 2')])
    replacement.metadata = portable.metadata
    expect(compareDiagnostics(old, replacement)).toHaveLength(1)
    const increased = { ...portable, total: 2, diagnostics: [{ ...portable.diagnostics[0], count: 2 }] }
    expect(compareDiagnostics(old, increased)).toEqual([expect.objectContaining({ count: 1 })])
    const incompatibleOld = { ...old, metadata: { ...old.metadata, version: '6.0.4' } }
    const incompatibleNew = { ...portable, metadata: { ...portable.metadata, version: '6.0.4' } }
    expect(() => compareDiagnostics(incompatibleOld, incompatibleNew)).toThrow('metadata')
  })

  it('checks the old trusted hash at a new root and migrates only through a real strict prune', () => {
    const { root, git } = gitProject()
    // Use the actual maintained config bytes: the pinned portable hash must be
    // derived by the real compiler, not injected as the current result.
    for (const config of ['tsconfig.audit.json', 'tsconfig.app.json']) {
      fs.copyFileSync(path.resolve(config), path.join(root, config))
    }
    fs.mkdirSync(path.join(root, 'src'))
    fs.writeFileSync(path.join(root, 'src/value.ts'), 'export const value: string = 1\n')
    const moved = fs.mkdtempSync(path.join(os.tmpdir(), 'omniflow legacy config moved '))
    temporary.push(moved)
    const dependencies = path.resolve('node_modules')
    const linkDependencies = (directory: string) => fs.symlinkSync(dependencies, path.join(directory, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
    linkDependencies(root)
    const current = collectDiagnostics(root)
    expect(current.metadata.configHash).toBe('bfdd43b704182a229586121f6b2d8e1c4e277b9137800aa2c21e7662b5f0345f')
    expect(current.total).toBe(1)
    const old = structuredClone(current)
    old.metadata.configHash = '05acd280a68af100dbc443245b1b633c365fb24f0abf15bae023129724b4fb7c'
    const bytes = JSON.stringify(old, null, 2) + '\n'
    const filename = path.join(root, baselinePath)
    fs.mkdirSync(path.dirname(filename), { recursive: true })
    fs.writeFileSync(filename, bytes)
    git('add', '--', 'tsconfig.audit.json', 'tsconfig.app.json', 'src', baselinePath)
    git('-c', 'user.name=Ratchet Test', '-c', 'user.email=ratchet@example.invalid', 'commit', '-m', 'trusted legacy config baseline')
    const base = git('rev-parse', 'HEAD').trim()
    fs.cpSync(root, moved, { recursive: true, filter: file => path.basename(file) !== 'node_modules' })
    linkDependencies(moved)
    const movedFilename = path.join(moved, baselinePath)
    expect(collectDiagnostics(moved)).toEqual(current)
    const report = runRatchet({ root: moved, base })
    expect(report).toMatchObject({ status: 'pass', commit: base, baselineTotal: 1, currentTotal: 1,
      baselineChange: { status: 'unchanged' }, metadata: current.metadata })
    expect(fs.readFileSync(movedFilename, 'utf8')).toBe(bytes)
    expect(() => runRatchet({ root: moved, base, command: 'prune' })).toThrow('strict reduction')
    const canonicalBytes = JSON.stringify(current, null, 2) + '\n'
    expect(() => verifyTrust(moved, base, canonicalBytes, sha256(canonicalBytes))).toThrow('Baseline changed')
    for (const tampered of [
      { ...current, diagnostics: [{ ...current.diagnostics[0], count: 2 }], total: 2 },
      { ...current, diagnostics: [{ ...finding('const value: string = 2'), count: 1 }] },
    ]) expect(() => verifyTrust(moved, base, JSON.stringify(tampered))).toThrow('Baseline changed')
    const audit = path.join(moved, 'tsconfig.audit.json')
    const configBytes = fs.readFileSync(audit, 'utf8')
    const config = JSON.parse(configBytes)
    config.compilerOptions.noUnusedLocals = false
    for (const changedConfig of [JSON.stringify(config), configBytes + '\n// content change\n']) {
      fs.writeFileSync(audit, changedConfig)
      expect(() => runRatchet({ root: moved, base })).toThrow('metadata')
    }
    fs.writeFileSync(audit, configBytes)
    const valueFile = path.join(moved, 'src/value.ts')
    fs.writeFileSync(valueFile, 'export const replacement: string = 1\n')
    expect(runRatchet({ root: moved, base })).toMatchObject({ status: 'regression', newDiagnosticCount: 1 })
    expect(() => runRatchet({ root: moved, base, command: 'prune' })).toThrow('new fingerprints')
    fs.writeFileSync(valueFile, 'export const value: string = "fixed"\n')
    expect(runRatchet({ root: moved, base, command: 'prune' })).toMatchObject({ status: 'pruned', removedDiagnosticCount: 1 })
    const pruned = JSON.parse(fs.readFileSync(movedFilename, 'utf8'))
    expect(pruned.metadata).toEqual(current.metadata)
    expect(runRatchet({ root: moved, base })).toMatchObject({ status: 'pass', commit: base,
      baselineChange: { status: 'monotonic-prune', removedDiagnosticCount: 1 } })
    fs.writeFileSync(valueFile, 'export const value: string = 1\n')
    expect(runRatchet({ root: moved, base })).toMatchObject({ status: 'regression', newDiagnosticCount: 1 })
    fs.writeFileSync(movedFilename, canonicalBytes)
    expect(() => runRatchet({ root: moved, base, expectedHash: sha256(canonicalBytes) })).toThrow('Baseline changed')
    expect(gitAt(moved)('rev-parse', 'HEAD').trim()).toBe(base)
  })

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
