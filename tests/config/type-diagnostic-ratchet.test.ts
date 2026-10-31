import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import ts from 'typescript'
import {
  baselinePath,
  collectDiagnostics,
  compareDiagnostics,
  fingerprintDiagnostic,
  runRatchet,
  sha256,
  validateBaseline,
  verifyTrust,
} from '../../scripts/validation/type-diagnostic-ratchet.mjs'
import { canonicalSyntax } from '../../scripts/validation/diagnostic-syntax-identity.mjs'

const temporary: string[] = []
afterEach(() => {
  for (const directory of temporary.splice(0))
    fs.rmSync(directory, { recursive: true, force: true })
})

function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omniflow-ratchet-'))
  temporary.push(root)
  fs.writeFileSync(
    path.join(root, 'tsconfig.audit.json'),
    JSON.stringify({
      // These isolated compiler fixtures use primitives, never browser globals.
      // Avoid repeatedly parsing the DOM library during Git/diagnostic round trips.
      compilerOptions: {
        strict: true,
        noUncheckedIndexedAccess: true,
        lib: ['es5'],
        types: [],
        skipLibCheck: true,
        noEmit: true,
      },
      include: ['*.ts'],
    }),
  )
  fs.writeFileSync(path.join(root, 'value.ts'), 'export const value: string = 1\n')
  return { root }
}

function gitAt(root: string) {
  return (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' })
}

let repositoryTemplate: string
beforeAll(() => {
  repositoryTemplate = project().root
  // The suite owns the seed; per-test cleanup owns only its disposable copies.
  temporary.splice(temporary.indexOf(repositoryTemplate), 1)
  const git = gitAt(repositoryTemplate)
  git('init')
  git('add', '.')
  git(
    '-c',
    'user.name=Ratchet Test',
    '-c',
    'user.email=ratchet@example.invalid',
    'commit',
    '-m',
    'initial',
  )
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

function baseline(entries = [finding('const value: string = 1')]) {
  const grouped = new Map<string, ReturnType<typeof finding> & { count: number }>()
  for (const entry of entries)
    grouped.set(entry.fingerprint, {
      ...entry,
      count: (grouped.get(entry.fingerprint)?.count ?? 0) + 1,
    })
  return {
    schemaVersion: 1,
    metadata: {
      tool: 'typescript',
      version: ts.version,
      config: 'tsconfig.audit.json',
      configHash: 'a'.repeat(64),
      fingerprintVersion: 3,
    },
    total: entries.length,
    diagnostics: [...grouped.values()],
  }
}

function finding(text: string, needle = 'value', last = false) {
  const file = ts.createSourceFile('/project/example.ts', text, ts.ScriptTarget.Latest, true)
  return fingerprintDiagnostic(
    {
      file,
      start: last ? text.lastIndexOf(needle) : text.indexOf(needle),
      length: needle.length,
      code: 2322,
      category: ts.DiagnosticCategory.Error,
      messageText: 'Type number is not assignable to string.',
    },
    '/project',
  )
}

function syntax(text: string, tsx = false) {
  const file = ts.createSourceFile(
    tsx ? 'example.tsx' : 'example.ts',
    text,
    ts.ScriptTarget.Latest,
    true,
  )
  expect(file.parseDiagnostics).toEqual([])
  return canonicalSyntax(file, file)
}

function actualFindings(text: string, tsx = false) {
  const { root } = project()
  const filename = path.join(root, tsx ? 'value.tsx' : 'value.ts')
  fs.writeFileSync(filename, text)
  const program = ts.createProgram([filename], {
    strict: true,
    noUncheckedIndexedAccess: true,
    lib: ['lib.es5.d.ts'],
    types: [],
    skipLibCheck: true,
    noEmit: true,
    jsx: ts.JsxEmit.Preserve,
  })
  const file = program.getSourceFile(filename)!
  expect(program.getSyntacticDiagnostics(file)).toEqual([])
  return { root, diagnostics: program.getSemanticDiagnostics(file) }
}

describe('v3 syntax identity', () => {
  it.each([
    ['const value: string = 1', '// unrelated\nconst value:\n string =\n 1;'],
    [
      "it('label', x => { const value: string = x })",
      'it("label", (x) => {\nconst value: string = x;\n});',
    ],
    [
      'chain.filter(x => x).map(x => { const value: string = x })',
      'chain\n .filter((x) => x)\n .map((x) => {\n const value: string = x;\n });',
    ],
    ["const value = accepts('a', { a: 1 })", 'const value = accepts(\n "a",\n {\n a: 1,\n },\n);'],
    ['const value = ((left + right)) * scale', 'const value = (left + right) * scale;'],
  ])('keeps local context, scope and span stable across formatting', (before, after) => {
    expect(finding(after)).toEqual(finding(before))
  })

  it('normalizes diagnostic spans with the same syntax rule as context and owners', () => {
    const before = "const result = source['a b'].map(x => x)"
    const after = 'const result = source["a b"]\n .map((x) => x);'
    const original = finding(before, "source['a b'].map(x => x)")
    const formatted = finding(after, 'source["a b"]\n .map((x) => x)')
    expect(formatted).toEqual(original)
  })

  it.each([
    ['const value: string = 1', 'const value: string = 2'],
    ['const value = accepts(1)', 'const value = accepts(2)'],
    ['const value = left + right', 'const value = left - right'],
    ['const value = input.first', 'const value = input.second'],
    ['const value = input[0]', 'const value = input[1]'],
    ['let value: string = 1', 'const value: string = 1'],
    ['const value: string = 1', 'const value: unknown = 1'],
    ["const value = 'a b'", "const value = 'a  b'"],
    ['const value = tag`a\\nb`', 'const value = tag`a\nb`'],
    ['const value = +input', 'const value = -input'],
    ['const value = input++', 'const value = input--'],
  ])('retains changed expressions, types, operators and literal contents', (before, after) => {
    expect(finding(after).fingerprint).not.toBe(finding(before).fingerprint)
  })

  it.each([
    ['type T = keyof X', 'type T = readonly X[]'],
    ['type T = import("x")', 'type T = typeof import("x")'],
    ['import type { X } from "x"', 'import { X } from "x"'],
    ['import defer * as X from "x"', 'import * as X from "x"'],
    ['export type { X }', 'export { X }'],
    ['export = value', 'export default value'],
    ['class X extends Y {}', 'class X implements Y {}'],
    ['declare namespace X {}', 'namespace X {}'],
    ['using x = value', 'await using x = value'],
    [
      'type T = { readonly [K in keyof X]?: X[K] }',
      'type T = { -readonly [K in keyof X]-?: X[K] }',
    ],
    ['const x = input?.value', 'const x = input.value'],
    ['const x = [1,,2]', 'const x = [1,2]'],
    ['for (a;;b) {}', 'for (;a;b) {}'],
    ['function f() { return value }', 'function f() { return\nvalue }'],
  ])('keeps semantic syntax omitted by a child-only AST walk', (before, after) => {
    expect(syntax(before)).not.toBe(syntax(after))
  })

  it('retains optional-chain propagation across otherwise removable parentheses', () => {
    expect(syntax('const value = (input?.member).name')).not.toBe(
      syntax('const value = input?.member.name'),
    )
    expect(finding('const value = (input?.member).name').fingerprint).not.toBe(
      finding('const value = input?.member.name').fingerprint,
    )
    expect(syntax('const value = (input?.member)')).toBe(syntax('const value = input?.member'))
  })

  it('preserves JSX text spaces while ignoring parser-marked JSX trivia', () => {
    expect(syntax('const x = <div>a b</div>', true)).not.toBe(
      syntax('const x = <div>a  b</div>', true),
    )
    expect(syntax('const x = <div>\n <span />\n</div>', true)).toBe(
      syntax('const x = <div>\n    <span />\n  </div>', true),
    )
  })

  it('normalizes equivalent JSX static text without erasing text differences', () => {
    expect(syntax('const value = <Component> </Component>', true)).toBe(
      syntax('const value = <Component>\n {" "}\n</Component>', true),
    )
    expect(syntax('const value = <Component>a b &amp; c</Component>', true)).toBe(
      syntax('const value = <Component>a{" "}b &amp; c</Component>', true),
    )
    expect(syntax('const value = <Component>a b</Component>', true)).not.toBe(
      syntax('const value = <Component>a{"  "}b</Component>', true),
    )
    expect(syntax('const value = <Component>{input}</Component>', true)).not.toBe(
      syntax('const value = <Component>{other}</Component>', true),
    )
  })

  it('keeps real missing-component diagnostics stable when JSX space becomes an expression', () => {
    const first = actualFindings(
      'export const value = <MissingComponent padding="long attribute"> </MissingComponent>',
      true,
    )
    const second = actualFindings(
      'export const value = <MissingComponent\n padding="long attribute">\n {" "}\n</MissingComponent>',
      true,
    )
    expect(first.diagnostics.map(diagnostic => diagnostic.code)).toEqual([2304, 2304])
    expect(second.diagnostics.map(diagnostic => diagnostic.code)).toEqual([2304, 2304])
    expect(
      first.diagnostics.map(diagnostic => fingerprintDiagnostic(diagnostic, first.root)),
    ).toEqual(second.diagnostics.map(diagnostic => fingerprintDiagnostic(diagnostic, second.root)))
  })

  it('retains call-owner type arguments for identical real errors inside callbacks', () => {
    const declaration = 'declare function factory<T>(callback: () => void): void\n'
    const first = actualFindings(declaration + 'factory<number>(() => { const value: string = 1 })')
    const second = actualFindings(
      declaration + 'factory<string>(() => { const value: string = 1 })',
    )
    expect(first.diagnostics.map(diagnostic => diagnostic.code)).toEqual([2322])
    expect(second.diagnostics.map(diagnostic => diagnostic.code)).toEqual([2322])
    const before = fingerprintDiagnostic(first.diagnostics[0], first.root)
    const after = fingerprintDiagnostic(second.diagnostics[0], second.root)
    expect(after.context).toBe(before.context)
    expect(after.span).toBe(before.span)
    expect(after.message).toBe(before.message)
    expect(after.scope).not.toEqual(before.scope)
    expect(after.fingerprint).not.toBe(before.fingerprint)
  })

  it('retains named owners and callback labels without sibling positions', () => {
    expect(finding('function B() { const value: string = 1 }').fingerprint).not.toBe(
      finding('function A() { const value: string = 1 }').fingerprint,
    )
    expect(finding("it('other', () => { const value: string = 1 })").fingerprint).not.toBe(
      finding("it('label', () => { const value: string = 1 })").fingerprint,
    )
    expect(
      finding("it('unrelated', () => {}); it('label', () => { const value: string = 1 })"),
    ).toEqual(finding("it('label', () => { const value: string = 1 })"))
  })

  it('does not attach unrelated sibling statements or branch bodies to an error', () => {
    expect(finding('function A() { const value: string = 1; accepts(1) }')).toEqual(
      finding('function A() { accepts(2); const value: string = 1; accepts(3) }'),
    )
    expect(finding('if (value === 1) { accepts(1) }')).toEqual(
      finding('if (value === 1) { accepts(2); accepts(3) }'),
    )
  })

  it('uses format-stable v3 as the only current collection and baseline identity', () => {
    const before = actualFindings(
      "declare function it(label: string, fn: (input: number) => void): void\nit('label', input => { const value: string = input })",
    )
    const after = actualFindings(
      'declare function it(label: string, fn: (input: number) => void): void;\nit("label", (input) => {\n const value: string = input;\n});',
    )
    expect(before.diagnostics).toHaveLength(1)
    expect(after.diagnostics).toHaveLength(1)
    const original = fingerprintDiagnostic(before.diagnostics[0], before.root)
    expect(original).toEqual(fingerprintDiagnostic(after.diagnostics[0], after.root))
    const collected = collectDiagnostics(before.root)
    expect(collected.metadata.fingerprintVersion).toBe(3)
    expect(collected.diagnostics).toEqual([{ ...original, count: 1 }])
    expect(validateBaseline(collected)).toBe(collected)
    expect(() =>
      validateBaseline({
        ...collected,
        metadata: { ...collected.metadata, fingerprintVersion: 2 },
      }),
    ).toThrow('incompatible')
  })

  it('uses the full diagnostic range for owners while retaining parameter-only owners', () => {
    const declaration =
      'declare function update(next: { id: string } | ((prev: { id: string }) => { id: string })): void\n'
    const first = actualFindings(declaration + 'update(prev => ({ ...prev, id: 1 }))')
    const second = actualFindings(declaration + 'update((prev) => ({\n ...prev,\n id: 1,\n}))')
    expect(first.diagnostics.map(diagnostic => diagnostic.code)).toEqual([2345])
    expect(second.diagnostics.map(diagnostic => diagnostic.code)).toEqual([2345])
    const original = fingerprintDiagnostic(first.diagnostics[0], first.root)
    expect(fingerprintDiagnostic(second.diagnostics[0], second.root)).toEqual(original)
    expect(original.scope.some(owner => owner.startsWith('Parameter:'))).toBe(false)
    const parameter = finding('const callback = (value: string) => value')
    expect(parameter.scope.some(owner => owner.startsWith('Parameter:'))).toBe(true)
  })

  it('retains actual same-owner multiplicities and replacement findings', () => {
    const before = actualFindings(
      'declare function accepts(x: string): void\nexport function A() { accepts(1) }',
    )
    const duplicated = actualFindings(
      'declare function accepts(x: string): void\nexport function A() { accepts(1); accepts(1) }',
    )
    const replaced = actualFindings(
      'declare function accepts(x: string): void\nexport function A() { accepts(2) }',
    )
    expect(before.diagnostics).toHaveLength(1)
    expect(duplicated.diagnostics).toHaveLength(2)
    const fingerprint = fingerprintDiagnostic(before.diagnostics[0], before.root).fingerprint
    expect(
      duplicated.diagnostics.map(
        diagnostic => fingerprintDiagnostic(diagnostic, duplicated.root).fingerprint,
      ),
    ).toEqual([fingerprint, fingerprint])
    expect(replaced.diagnostics).toHaveLength(1)
    expect(fingerprintDiagnostic(replaced.diagnostics[0], replaced.root).fingerprint).not.toBe(
      fingerprint,
    )
  })

  it('rejects unapproved v2 trusted baselines regardless of explicit hashes', () => {
    const { root, git } = gitProject()
    const previous = baseline()
    previous.metadata.fingerprintVersion = 2
    const oldBytes = JSON.stringify(previous)
    const filename = path.join(root, baselinePath)
    fs.mkdirSync(path.dirname(filename), { recursive: true })
    fs.writeFileSync(filename, oldBytes)
    git('add', '.')
    git(
      '-c',
      'user.name=Ratchet Test',
      '-c',
      'user.email=ratchet@example.invalid',
      'commit',
      '-m',
      'unapproved v2',
    )
    const current = baseline()
    for (const submitted of [
      current,
      baseline([finding('const value: string = 1'), finding('const value: string = 1')]),
      { ...current, metadata: { ...current.metadata, version: 'other' } },
      { ...current, metadata: { ...current.metadata, configHash: 'b'.repeat(64) } },
      baseline([finding('const value: string = 2')]),
      baseline([]),
    ]) {
      const bytes = JSON.stringify(submitted)
      for (const hash of [
        undefined,
        sha256(bytes),
        sha256(oldBytes),
        '2b434d8f308a1846664564eb4ccf8d27b23b4249ac68af687444558e1b70ba32',
      ]) {
        expect(() => verifyTrust(root, 'HEAD', bytes, hash)).toThrow('Unapproved v2')
      }
    }
    expect(() => verifyTrust(root, 'HEAD', oldBytes, sha256(oldBytes))).toThrow('incompatible')
    expect(() => runRatchet({ root, expectedHash: sha256(oldBytes) })).toThrow('incompatible')
    expect(fs.readFileSync(filename, 'utf8')).toBe(oldBytes)
  })
})

describe('strict diagnostic ratchet', () => {
  it('keeps real Git baselines portable between roots with spaces and inherited paths', () => {
    const { root, git } = gitProject()
    fs.writeFileSync(
      path.join(root, 'tsconfig.base.json'),
      JSON.stringify({
        compilerOptions: { paths: { '@/*': ['./*'] } },
      }),
    )
    const configFile = path.join(root, 'tsconfig.audit.json')
    const config = JSON.parse(fs.readFileSync(configFile, 'utf8'))
    config.extends = './tsconfig.base.json'
    fs.writeFileSync(configFile, JSON.stringify(config))
    runRatchet({ root, command: 'bootstrap' })
    git('add', '.')
    git(
      '-c',
      'user.name=Ratchet Test',
      '-c',
      'user.email=ratchet@example.invalid',
      'commit',
      '-m',
      'portable baseline',
    )
    const moved = fs.mkdtempSync(path.join(os.tmpdir(), 'omniflow ratchet moved '))
    temporary.push(moved)
    fs.cpSync(root, moved, { recursive: true })
    const original = collectDiagnostics(root)
    const relocated = collectDiagnostics(moved)
    expect(relocated.diagnostics).toEqual(original.diagnostics)
    expect(relocated.metadata).toEqual(original.metadata)
    expect(runRatchet({ root: moved })).toMatchObject({
      status: 'pass',
      baselineTotal: 1,
      currentTotal: 1,
    })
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
    portable.metadata.configHash =
      'bfdd43b704182a229586121f6b2d8e1c4e277b9137800aa2c21e7662b5f0345f'
    expect(compareDiagnostics(old, portable)).toEqual([])
    expect(() => compareDiagnostics(portable, old)).toThrow('metadata')
    for (const metadata of [
      { ...portable.metadata, configHash: 'b'.repeat(64) },
      { ...portable.metadata, version: '6.0.4' },
      { ...portable.metadata, fingerprintVersion: 2 },
    ])
      expect(() => compareDiagnostics(old, { ...portable, metadata })).toThrow()
    const otherLegacy = structuredClone(old)
    otherLegacy.metadata.configHash = 'c'.repeat(64)
    expect(() => compareDiagnostics(otherLegacy, portable)).toThrow('metadata')
    const replacement = baseline([finding('const value: string = 2')])
    replacement.metadata = portable.metadata
    expect(compareDiagnostics(old, replacement)).toHaveLength(1)
    const increased = {
      ...portable,
      total: 2,
      diagnostics: [{ ...portable.diagnostics[0], count: 2 }],
    }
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
    const linkDependencies = (directory: string) =>
      fs.symlinkSync(
        dependencies,
        path.join(directory, 'node_modules'),
        process.platform === 'win32' ? 'junction' : 'dir',
      )
    linkDependencies(root)
    const current = collectDiagnostics(root)
    expect(current.metadata.configHash).toBe(
      'bfdd43b704182a229586121f6b2d8e1c4e277b9137800aa2c21e7662b5f0345f',
    )
    expect(current.total).toBe(1)
    const old = structuredClone(current)
    old.metadata.configHash = '05acd280a68af100dbc443245b1b633c365fb24f0abf15bae023129724b4fb7c'
    const bytes = JSON.stringify(old, null, 2) + '\n'
    const filename = path.join(root, baselinePath)
    fs.mkdirSync(path.dirname(filename), { recursive: true })
    fs.writeFileSync(filename, bytes)
    git('add', '--', 'tsconfig.audit.json', 'tsconfig.app.json', 'src', baselinePath)
    git(
      '-c',
      'user.name=Ratchet Test',
      '-c',
      'user.email=ratchet@example.invalid',
      'commit',
      '-m',
      'trusted legacy config baseline',
    )
    const base = git('rev-parse', 'HEAD').trim()
    fs.cpSync(root, moved, {
      recursive: true,
      filter: file => path.basename(file) !== 'node_modules',
    })
    linkDependencies(moved)
    const movedFilename = path.join(moved, baselinePath)
    expect(collectDiagnostics(moved)).toEqual(current)
    const report = runRatchet({ root: moved, base })
    expect(report).toMatchObject({
      status: 'pass',
      commit: base,
      baselineTotal: 1,
      currentTotal: 1,
      baselineChange: { status: 'unchanged' },
      metadata: current.metadata,
    })
    expect(fs.readFileSync(movedFilename, 'utf8')).toBe(bytes)
    expect(() => runRatchet({ root: moved, base, command: 'prune' })).toThrow('strict reduction')
    const canonicalBytes = JSON.stringify(current, null, 2) + '\n'
    expect(() => verifyTrust(moved, base, canonicalBytes, sha256(canonicalBytes))).toThrow(
      'Baseline changed',
    )
    for (const tampered of [
      { ...current, diagnostics: [{ ...current.diagnostics[0], count: 2 }], total: 2 },
      { ...current, diagnostics: [{ ...finding('const value: string = 2'), count: 1 }] },
    ])
      expect(() => verifyTrust(moved, base, JSON.stringify(tampered))).toThrow('Baseline changed')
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
    expect(runRatchet({ root: moved, base })).toMatchObject({
      status: 'regression',
      newDiagnosticCount: 1,
    })
    expect(() => runRatchet({ root: moved, base, command: 'prune' })).toThrow('new fingerprints')
    fs.writeFileSync(valueFile, 'export const value: string = "fixed"\n')
    expect(runRatchet({ root: moved, base, command: 'prune' })).toMatchObject({
      status: 'pruned',
      removedDiagnosticCount: 1,
    })
    const pruned = JSON.parse(fs.readFileSync(movedFilename, 'utf8'))
    expect(pruned.metadata).toEqual(current.metadata)
    expect(runRatchet({ root: moved, base })).toMatchObject({
      status: 'pass',
      commit: base,
      baselineChange: { status: 'monotonic-prune', removedDiagnosticCount: 1 },
    })
    fs.writeFileSync(valueFile, 'export const value: string = 1\n')
    expect(runRatchet({ root: moved, base })).toMatchObject({
      status: 'regression',
      newDiagnosticCount: 1,
    })
    fs.writeFileSync(movedFilename, canonicalBytes)
    expect(() => runRatchet({ root: moved, base, expectedHash: sha256(canonicalBytes) })).toThrow(
      'Baseline changed',
    )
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
    const source = (first: string, second: string) =>
      `export function A() {\n  const value: string = ${first}\n  return value\n}\nexport function B() {\n  const value: string = ${second}\n  return value\n}\n`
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
    expect(added[0].scope).not.toEqual(old.diagnostics[0].scope)
    expect(added[0].scope.some(owner => owner.startsWith('FunctionDeclaration:'))).toBe(true)
    expect(old.diagnostics[0].scope.some(owner => owner.startsWith('FunctionDeclaration:'))).toBe(
      true,
    )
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
    git(
      '-c',
      'user.name=Ratchet Test',
      '-c',
      'user.email=ratchet@example.invalid',
      'commit',
      '-m',
      'baseline',
    )
    expect(verifyTrust(root, 'HEAD', bytes).trust).toBe('git')
    expect(verifyTrust(root, 'HEAD', bytes, '0'.repeat(64)).trust).toBe('git')
    // The real baseline commit must not advance another copy's refs or index,
    // nor write its baseline. Reuse this trust round trip to check isolation.
    for (const other of [untouched, repositoryTemplate]) {
      expect(() => verifyTrust(other, 'HEAD', bytes)).toThrow('absent')
      expect(gitAt(other)('status', '--porcelain')).toBe('')
      expect(fs.existsSync(path.join(other, baselinePath))).toBe(false)
    }
    expect(() => verifyTrust(root, 'HEAD', `${bytes} `, sha256(`${bytes} `))).toThrow(
      'Baseline changed',
    )
    expect(() => verifyTrust(root, 'missing-ref', bytes)).toThrow()
  })

  it('checks real compiler diagnostics across unchanged callers and never rewrites a baseline', () => {
    const { root, git } = gitProject()
    fs.writeFileSync(path.join(root, 'value.ts'), 'export const value = "ok"\n')
    fs.writeFileSync(
      path.join(root, 'caller.ts'),
      'import { value } from "./value"\nexport const result: string = value\n',
    )
    runRatchet({ root, command: 'bootstrap' })
    const bytes = fs.readFileSync(path.join(root, baselinePath), 'utf8')
    expect(runRatchet({ root, expectedHash: sha256(bytes) }).status).toBe('pass')
    expect(() => runRatchet({ root, command: 'bootstrap' })).toThrow('overwrite')
    git('add', '.')
    git(
      '-c',
      'user.name=Ratchet Test',
      '-c',
      'user.email=ratchet@example.invalid',
      'commit',
      '-m',
      'baseline',
    )
    fs.writeFileSync(path.join(root, 'value.ts'), 'export const value = 1\n')
    const report = runRatchet({ root })
    expect(report.status).toBe('regression')
    expect(report.changedFiles).toEqual(['value.ts'])
    expect(report.newDiagnostics).toEqual([
      expect.objectContaining({ file: 'caller.ts', fileChanged: false, code: 2322 }),
    ])
    expect(fs.readFileSync(path.join(root, baselinePath), 'utf8')).toBe(bytes)
  })

  it('explicitly prunes fixed debt and rejects its recurrence after the reduced baseline is committed', () => {
    const { root, git } = gitProject()
    runRatchet({ root, command: 'bootstrap' })
    const filename = path.join(root, baselinePath)
    const originalBytes = fs.readFileSync(filename, 'utf8')
    expect(() =>
      runRatchet({ root, command: 'prune', expectedHash: sha256(originalBytes) }),
    ).toThrow('already present')
    git('add', '.')
    git(
      '-c',
      'user.name=Ratchet Test',
      '-c',
      'user.email=ratchet@example.invalid',
      'commit',
      '-m',
      'baseline',
    )
    fs.writeFileSync(path.join(root, 'value.ts'), 'export const value: string = "fixed"\n')
    expect(runRatchet({ root }).status).toBe('pass')
    expect(fs.readFileSync(filename, 'utf8')).toBe(originalBytes)
    expect(runRatchet({ root, command: 'prune' })).toMatchObject({
      status: 'pruned',
      previousTotal: 1,
      currentTotal: 0,
    })
    const prunedBytes = fs.readFileSync(filename, 'utf8')
    expect(runRatchet({ root })).toMatchObject({
      status: 'pass',
      baselineChange: { status: 'monotonic-prune', removedDiagnosticCount: 1 },
    })
    expect(() => runRatchet({ root, command: 'prune' })).toThrow('strict reduction')
    git('add', '.')
    git(
      '-c',
      'user.name=Ratchet Test',
      '-c',
      'user.email=ratchet@example.invalid',
      'commit',
      '-m',
      'pruned baseline',
    )
    fs.writeFileSync(path.join(root, 'value.ts'), 'export const value: string = 1\n')
    expect(runRatchet({ root })).toMatchObject({ status: 'regression', newDiagnosticCount: 1 })
    expect(() => runRatchet({ root, command: 'prune' })).toThrow('new fingerprints')
    expect(fs.readFileSync(filename, 'utf8')).toBe(prunedBytes)
    // Reintroducing the original allowance cannot be authorized with its hash.
    fs.writeFileSync(filename, originalBytes)
    expect(() => runRatchet({ root, expectedHash: sha256(originalBytes) })).toThrow(
      'Baseline changed',
    )
  })

  it('refuses pruning when fixed old debt is mixed with a new finding', () => {
    const { root, git } = gitProject()
    runRatchet({ root, command: 'bootstrap' })
    git('add', '.')
    git(
      '-c',
      'user.name=Ratchet Test',
      '-c',
      'user.email=ratchet@example.invalid',
      'commit',
      '-m',
      'baseline',
    )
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
