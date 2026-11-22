import { afterEach, expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import prettier from 'prettier'
import {
  baselinePath,
  collectStructure,
  compareStructure,
  runRatchet,
  sha256,
  validateBaseline,
} from '../../scripts/validation/structure-ratchet.mjs'

const temporary: string[] = []
afterEach(() => {
  for (const root of temporary.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})
/** Generate source with controlled line count and width. */
const source = (lines: number, width = 1) => Array(lines).fill('x'.repeat(width)).join('\n') + '\n'

/** Create a disposable source tree. */
function sourceTree(initial: Record<string, string> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omniflow structure '))
  temporary.push(root)
  /** Write a source or baseline below the fixture root. */
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), text)
  }
  for (const [file, text] of Object.entries(initial)) write(file, text)
  return { root, write, scan: () => collectStructure(root) }
}

/** Create an isolated Git repository for baseline operations. */
function project(initial: Record<string, string> = {}) {
  const { root, write } = sourceTree(initial)
  /** Run Git with deterministic fixture settings. */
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
  /** Stage and commit the current fixture state. */
  const commit = () => {
    git('add', '.')
    git('commit', '--allow-empty', '-m', 'fixture')
    return git('rev-parse', 'HEAD').trim()
  }
  git('init')
  commit()
  /** Run the structure ratchet against the temporary project. */
  const run = (options = {}) => runRatchet({ root, ...options })
  /** Read the serialized fixture baseline. */
  const read = () => fs.readFileSync(path.join(root, baselinePath), 'utf8')
  /** Generate and install the initial trusted baseline. */
  const bootstrap = async () => {
    const candidate = await run({ command: 'candidate' })
    await run({ command: 'bootstrap', expectedHash: candidate.baselineSha256 })
    commit()
  }
  return { root, write, commit, run, read, bootstrap }
}

it('allows healthy growth to 300/120 and reports all new or increased debt metrics', async () => {
  const p = sourceTree({
    'src/boundary.ts': source(300, 120),
    'src/debt.ts': source(2, 125),
  })
  const baseline = await p.scan()
  expect(baseline.files).toEqual({ 'src/debt.ts': { maxLineLength: 125, longLines: 2 } })
  p.write('src/lines.tsx', source(301, 120))
  p.write('src/debt.ts', source(3, 126))
  p.write('src/width.ts', source(1, 121))
  expect(compareStructure(baseline, await p.scan())).toEqual([
    { file: 'src/debt.ts', metric: 'maxLineLength', actual: 126, allowed: 125 },
    { file: 'src/debt.ts', metric: 'longLines', actual: 3, allowed: 2 },
    { file: 'src/lines.tsx', metric: 'lines', actual: 301, allowed: 300 },
    { file: 'src/width.ts', metric: 'maxLineLength', actual: 121, allowed: 120 },
    { file: 'src/width.ts', metric: 'longLines', actual: 1, allowed: 0 },
  ])
})

it('ignores comments and blank lines while enforcing syntax width, indentation and JSX text', async () => {
  const p = sourceTree()
  const prose = 'store.getState() '.repeat(15)
  const commented = [
    `/** ${prose}`,
    ` * ${prose}`,
    ' */',
    '',
    `/* ${prose} */ ${'x'.repeat(120)} // ${prose}`,
    ...Array(299).fill(`// ${prose}\n${'x'.repeat(120)}`),
    '',
  ].join('\r\n')
  p.write('src/a.ts', commented)
  p.write('src/inline.ts', `const /* ${prose} */ value = "${'x'.repeat(104)}"\n`)
  p.write('src/view.tsx', `const view = <div>{/* ${prose} */}</div>\n`)
  const baseline = await p.scan()
  expect(baseline).toMatchObject({ files: {}, getStateCalls: 0 })

  p.write('src/a.ts', commented + 'x')
  p.write('src/inline.ts', `  /* ${prose} */ ${'x'.repeat(119)} // ${prose}\n`)
  p.write('src/view.tsx', `const view = <div>\n    // ${'x'.repeat(116)}\n</div>\n`)
  p.write(
    'src/literals.ts',
    [
      `const string = "/* ${'x'.repeat(120)} */"`,
      `const regex = /\\/\\/${'x'.repeat(120)}/`,
      'const template = `a',
      `// ${'x'.repeat(120)}`,
      '`',
    ].join('\n'),
  )
  expect(compareStructure(baseline, await p.scan())).toEqual(
    expect.arrayContaining([
      { file: 'src/a.ts', metric: 'lines', actual: 301, allowed: 300 },
      { file: 'src/inline.ts', metric: 'maxLineLength', actual: 121, allowed: 120 },
      { file: 'src/view.tsx', metric: 'longLines', actual: 1, allowed: 0 },
      { file: 'src/literals.ts', metric: 'longLines', actual: 3, allowed: 0 },
    ]),
  )
})

it('keeps line debt stable when comments or formatter directives reflow the same code', async () => {
  const p = sourceTree()
  const prose = 'explanation '.repeat(30)
  const reflowed = [
    '// prettier-ignore',
    'const options = {',
    `  /** ${prose} */`,
    '  close: () => close(),',
    '}',
  ].join('\n')
  const config = JSON.parse(
    fs.readFileSync(new URL('../../.prettierrc.json', import.meta.url), 'utf8'),
  )
  p.write(
    'src/a.ts',
    source(299) + (await prettier.format(reflowed, { ...config, parser: 'typescript' })),
  )
  p.write('src/view.tsx', source(299) + `const view = <span>literal{/* ${prose} */} text</span>\n`)
  p.write(
    'src/attrs.tsx',
    source(299) + 'const view = <div a={thing} /*\n comment\n */ b={arg} />\n',
  )
  const object =
    'const a = { x: 1, /*\n comment\n */ y: 2 }\nconst b = {\n  // comment\n  x: 1,\n}\n'
  p.write(
    'src/object.ts',
    source(298) + (await prettier.format(object, { ...config, parser: 'typescript' })),
  )
  const baseline = await p.scan()
  expect(baseline.files).toEqual({})
  p.write('src/view.tsx', source(300) + `const view = <span>literal{/* ${prose} */} text</span>\n`)
  p.write('src/asi.ts', source(297) + 'function f() { return /*\n comment\n */ value }\n')
  expect(compareStructure(baseline, await p.scan())).toEqual([
    { file: 'src/asi.ts', metric: 'lines', actual: 301, allowed: 300 },
    { file: 'src/view.tsx', metric: 'lines', actual: 301, allowed: 300 },
  ])
})

it('rejects replacement/increased allowances even with their exact hash and validates obvious bad input', async () => {
  const p = project({ 'src/debt.ts': source(305) })
  await p.bootstrap()
  const original = p.read()
  const baseline = JSON.parse(original)
  for (const files of [{ 'src/debt.ts': { lines: 306 } }, { 'src/other.ts': { lines: 305 } }]) {
    const bytes = JSON.stringify({ ...baseline, files })
    p.write(baselinePath, bytes)
    await expect(p.run({ expectedHash: sha256(bytes) })).rejects.toThrow('Baseline changed')
  }
  p.write(baselinePath, original + ' ')
  await expect(p.run({ expectedHash: sha256(original + ' ') })).rejects.toThrow('Baseline changed')
  for (const files of [
    { '../escape.ts': { lines: 301 } },
    { 'src/debt.ts': { lines: -1 } },
    { 'src/debt.ts': { lines: 1.5 } },
    { 'src/debt.ts': { lines: 300 } },
    { 'src/debt.ts': { unknown: 301 } },
    { 'src/debt.ts': { maxLineLength: 121 } },
  ])
    expect(() => validateBaseline({ ...baseline, files })).toThrow('Malformed')
})

it('excludes tests, declarations, generated sources and all i18n but counts ordinary production source', async () => {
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
  const p = sourceTree({
    ...Object.fromEntries(excluded.map(file => [file, source(301, 121)])),
    'src/common/i18nTools.ts': source(301),
  })
  expect((await p.scan()).files).toEqual({ 'src/common/i18nTools.ts': { lines: 301 } })
})

it('uses the CLI fixture root, reviewed candidate hash and Git trust without EOL inflation', async () => {
  const p = project({ 'src/a.ts': source(301, 121) })
  const cli = fileURLToPath(
    new URL('../../scripts/validation/structure-ratchet.mjs', import.meta.url),
  )
  /** Invoke the ratchet CLI and capture its output. */
  const invoke = (...args: string[]) => {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd: p.root, encoding: 'utf8' })
    return { code: result.status, report: JSON.parse(result.stdout) }
  }
  const explicit = spawnSync(
    process.execPath,
    [cli, 'candidate', '--root', p.root, '--report', 'candidate.json'],
    { cwd: os.tmpdir(), encoding: 'utf8' },
  )
  expect(explicit.status).toBe(0)
  const candidate = JSON.parse(explicit.stdout)
  expect(candidate).toMatchObject({
    status: 'candidate',
    candidate: { files: { 'src/a.ts': { lines: 301, maxLineLength: 121, longLines: 301 } } },
  })
  expect(fs.existsSync(path.join(p.root, baselinePath))).toBe(false)
  expect(JSON.parse(fs.readFileSync(path.join(p.root, 'candidate.json'), 'utf8'))).toEqual(
    candidate,
  )
  p.write('src/a.ts', source(302, 121))
  await expect(
    p.run({ command: 'bootstrap', expectedHash: candidate.baselineSha256 }),
  ).rejects.toThrow('reviewed candidate hash')
  expect(fs.existsSync(path.join(p.root, baselinePath))).toBe(false)
  p.write('src/a.ts', source(301, 121))
  expect(invoke('bootstrap', '--expected-baseline-sha256', candidate.baselineSha256).code).toBe(0)
  expect(invoke('check', '--expected-baseline-sha256', candidate.baselineSha256).code).toBe(0)
  await expect(p.run({ command: 'prune', expectedHash: candidate.baselineSha256 })).rejects.toThrow(
    'trusted by Git',
  )
  p.commit()
  p.write('src/a.ts', source(301, 121).trimEnd().replaceAll('\n', '\r\n'))
  p.write(baselinePath, p.read().replaceAll('\n', '\r\n'))
  expect(await p.run()).toMatchObject({ status: 'pass', trust: 'git', regressions: [] })
  const bytes = p.read()
  expect(invoke('check', '--report', baselinePath).code).toBe(1)
  expect(p.read()).toBe(bytes)
})

it('ratchets the full production named-call total including zero without offsetting file debt', async () => {
  const p = project({ 'src/a.ts': 'store.getState()\n', 'src/large.ts': source(302) })
  await p.bootstrap()
  const original = p.read()
  p.write('src/new.ts', '(store?.["getState"])?.()\n')
  fs.unlinkSync(path.join(p.root, 'src/large.ts'))
  await expect(p.run({ command: 'prune' })).rejects.toThrow('new or increased')
  p.write('src/new.ts', '')
  p.write('src/a.ts', '// store.getState()\n')
  p.write('src/large.ts', source(303))
  await expect(p.run({ command: 'prune' })).rejects.toThrow('new or increased')
  fs.unlinkSync(path.join(p.root, 'src/large.ts'))
  expect((await p.run()).status).toBe('pass')
  expect(p.read()).toBe(original)
  expect((await p.run({ command: 'prune' })).status).toBe('pruned')
  expect(JSON.parse(p.read())).toMatchObject({ files: {}, getStateCalls: 0 })
  expect(await p.run()).toMatchObject({ status: 'pass', baselineChange: 'monotonic-prune' })
  await expect(p.run({ command: 'prune' })).rejects.toThrow('strict reduction')
  const old = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: p.root, encoding: 'utf8' }).trim()
  p.commit()
  p.write('src/a.ts', 'store.getState()\n')
  expect((await p.run({ base: old })).regressions).toEqual([
    { file: 'src', metric: 'getStateCalls', actual: 1, allowed: 0 },
  ])
  const increased = JSON.stringify({ ...JSON.parse(p.read()), getStateCalls: 1 })
  p.write(baselinePath, increased)
  await expect(p.run({ base: old, expectedHash: sha256(increased) })).rejects.toThrow(
    'Baseline changed',
  )
  for (const count of [undefined, null, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])
    expect(() => validateBaseline({ ...JSON.parse(original), getStateCalls: count })).toThrow(
      'Malformed',
    )
})

it('reports malformed TypeScript and a missing production source tree', async () => {
  const p = sourceTree()
  await expect(p.scan()).rejects.toThrow()
  p.write('src/a.ts', 'const =')
  await expect(p.scan()).rejects.toThrow('Invalid TypeScript')
})

it('migrates schema 2 from trusted source, bounds allowances and checks committed v3 against old refs', async () => {
  const unicodeSource = (source(300) + 'const message = "生产"\n').replaceAll('\n', '\r\n')
  const newlinePaths = process.platform === 'win32' ? [] : ['src/legacy\nsource.ts']
  const p = project({
    'src/first file.ts': unicodeSource,
    'src/large.ts': source(305, 125),
    ...Object.fromEntries(newlinePaths.map(file => [file, unicodeSource])),
    'src/small.ts': 'x\n',
  })
  const baseline = {
    schemaVersion: 2,
    metadata: { tool: 'structure', version: 2 },
    getStateCalls: 1,
    files: {
      'src/first file.ts': { lines: 305 },
      'src/large.ts': { lines: 307, maxLineLength: 124, longLines: 303 },
      ...Object.fromEntries(newlinePaths.map(file => [file, { lines: 305 }])),
      'src/small.ts': { lines: 310 },
    },
  }
  p.write(baselinePath, JSON.stringify(baseline))
  const old = p.commit()
  // Working-tree code cannot influence the migrated allowance.
  p.write('src/large.ts', source(306, 126))
  const candidate = await p.run({ command: 'migration-candidate' })
  expect(candidate.candidate).toMatchObject({
    schemaVersion: 3,
    getStateCalls: 1,
    files: {
      'src/first file.ts': { lines: 301 },
      'src/large.ts': { lines: 305, maxLineLength: 124, longLines: 303 },
      ...Object.fromEntries(newlinePaths.map(file => [file, { lines: 301 }])),
    },
  })
  expect(Object.keys(candidate.candidate.files)).toEqual([
    'src/first file.ts',
    'src/large.ts',
    ...newlinePaths,
  ])
  const hash = candidate.baselineSha256
  expect(await p.run({ command: 'migrate', expectedHash: hash })).toMatchObject({
    trust: 'schema-migration',
    status: 'migrated',
  })
  expect((await p.run({ base: old })).status).toBe('regression')
  p.write('src/large.ts', source(303, 124) + source(2, 1))
  await expect(p.run({ command: 'prune' })).rejects.toThrow('trusted by Git')
  const migrated = p.read()
  p.commit()
  expect(await p.run({ base: old })).toMatchObject({
    status: 'pass',
    baselineChange: 'schema-migration',
  })
  const raised = JSON.parse(migrated)
  raised.files['src/large.ts'].lines++
  p.write(baselinePath, JSON.stringify(raised))
  p.commit()
  await expect(p.run({ base: old, expectedHash: sha256(p.read()) })).rejects.toThrow(
    'Baseline changed',
  )
})

it('recognizes only the reviewed schema 1 identity and preserves its getState cap', async () => {
  const legacy = fs.readFileSync(
    new URL('../../fixtures/validation/structure-baseline-v1.json', import.meta.url),
    'utf8',
  )
  const p = project({
    [baselinePath]: legacy,
    'src/a.ts': 'store.getState()\n'.repeat(174),
    'src/App.tsx': source(301),
  })
  const candidate = await p.run({ command: 'migration-candidate' })
  expect(candidate.candidate.files).toEqual({ 'src/App.tsx': { lines: 301 } })
  expect(candidate.candidate.getStateCalls).toBe(174)
  await expect(p.run({ command: 'migrate', expectedHash: 'fake' })).rejects.toThrow(
    'reviewed candidate hash',
  )
  expect(p.read()).toBe(legacy)
  const altered = JSON.parse(legacy)
  altered.files['src/App.tsx'].lines++
  p.write(baselinePath, JSON.stringify(altered))
  p.commit()
  await expect(p.run({ command: 'migration-candidate' })).rejects.toThrow('Unapproved')
})
