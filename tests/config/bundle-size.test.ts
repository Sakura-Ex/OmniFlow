import { afterEach, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import {
  measureBundle,
  initialBudget,
  checkBudget,
  algorithm,
} from '../../scripts/validation/bundle-size.mjs'
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

/** Create a temporary build tree containing the supplied assets. */
function fixture(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omniflow bundle '))
  roots.push(root)
  /** Write a nested asset under the temporary build root. */
  const write = (name: string, text: string) => {
    const filename = path.join(root, name)
    fs.mkdirSync(path.dirname(filename), { recursive: true })
    fs.writeFileSync(filename, text)
  }
  for (const [name, text] of Object.entries(files)) write(name, text)
  return { root, write }
}

const html =
  '<script type="module" src="/assets/entry.js"></script><link rel="stylesheet" href="/assets/entry.css">'
const buildFiles = {
  'dist/index.html': html,
  'dist/assets/entry.js': 'console.log("initial")',
  'dist/assets/entry.css': 'body{color:red}',
}

it('measures direct initial JS/CSS with fixed gzip; excludes lazy assets and records runtime', () => {
  const p = fixture({ ...buildFiles, 'dist/assets/lazy.js': 'x'.repeat(100_000) })
  const measured = measureBundle(path.join(p.root, 'dist'))
  const expected = Object.entries(buildFiles)
    .filter(([name]) => !name.endsWith('.html'))
    .reduce(
      (sum, [, text]) =>
        sum + gzipSync(text, { level: 9, windowBits: 15, memLevel: 8, strategy: 0 }).length,
      0,
    )
  expect(measured.gzipBytes).toBe(expected)
  expect(measured.indexSha256).toMatch(/^[a-f0-9]{64}$/)
  expect(measured.files.every(file => /^[a-f0-9]{64}$/.test(file.sha256))).toBe(true)
  expect(measured.files.map(file => file.path)).toEqual(['assets/entry.css', 'assets/entry.js'])
  expect(measured.runtime).toEqual({ node: process.version, zlib: process.versions.zlib })
  p.write('dist/assets/entry.js', 'const lazy = () => import("./lazy.js")')
  expect(measureBundle(path.join(p.root, 'dist')).files).toHaveLength(2)
})

it('counts the static import graph once, including a shared preload and cyclic re-export', () => {
  const p = fixture({
    ...buildFiles,
    'dist/index.html': html + '<link rel=modulepreload href=/assets/shared.js>',
    'dist/assets/entry.js':
      'import "./shared.js"; import "./nested/bridge.js"; import("./lazy.js")',
    'dist/assets/shared.js': 'export { value } from "./nested/bridge.js"',
    'dist/assets/nested/bridge.js': 'import "../shared.js"; export const value = 1',
    'dist/assets/lazy.js': 'import "./missing.js"',
  })
  const measured = measureBundle(path.join(p.root, 'dist'))
  const expected = [
    'assets/entry.css',
    'assets/entry.js',
    'assets/nested/bridge.js',
    'assets/shared.js',
  ]
  expect(measured.files.map(file => file.path)).toEqual(expected)
  expect(measured.gzipBytes).toBe(
    expected.reduce(
      (sum, file) =>
        sum + gzipSync(fs.readFileSync(path.join(p.root, 'dist', file)), { level: 9 }).length,
      0,
    ),
  )
})

it('rejects unowned preloads and unsafe, missing or escaping references', () => {
  const p = fixture(buildFiles)
  const dist = path.join(p.root, 'dist')
  p.write('dist/assets/entry.js', 'import "./shared.js"')
  expect(() => measureBundle(dist)).toThrow('ENOENT')
  p.write('dist/assets/shared.js', 'export const value = 1')
  p.write('dist/index.html', html + '<link rel="modulepreload" href="/assets/shared.js">')
  p.write('dist/assets/entry.js', 'import("./shared.js")')
  expect(() => measureBundle(dist)).toThrow('no static entry owner')
  p.write('dist/index.html', html)
  for (const specifier of [
    '//example.org/chunk.js',
    'https://example.org/chunk.js',
    'package',
    './bad%2fchunk.js',
  ]) {
    p.write('dist/assets/entry.js', `import ${JSON.stringify(specifier)}`)
    expect(() => measureBundle(dist)).toThrow(/static module import|local asset URL/)
  }
  p.write('dist/assets/entry.js', 'export * from "../../outside.js"')
  p.write('outside.js', 'console.log(1)')
  expect(() => measureBundle(dist)).toThrow('escapes')
  p.write('dist/index.html', '<script type="module" src="../outside.js"></script>')
  expect(() => measureBundle(dist)).toThrow('escapes')
  p.write('dist/index.html', '<base href="/elsewhere/">' + html)
  expect(() => measureBundle(dist)).toThrow('Unsupported asset URL mapping')
  p.write('dist/index.html', '<script type="importmap">{}</script>' + html)
  expect(() => measureBundle(dist)).toThrow('Unsupported asset URL mapping')
  p.write(
    'dist/index.html',
    html + '<link rel="stylesheet" href="&#47;&#47;example.org/style.css">',
  )
  expect(() => measureBundle(dist)).toThrow('Expected a local asset URL')
})

it('rejects a build-directory link that resolves to a static module outside the output', () => {
  const p = fixture({
    ...buildFiles,
    'dist/assets/entry.js': 'import "./linked/chunk.js"',
    'outside/chunk.js': 'export const value = 1',
  })
  fs.symlinkSync(
    path.join(p.root, 'outside'),
    path.join(p.root, 'dist/assets/linked'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )
  expect(() => measureBundle(path.join(p.root, 'dist'))).toThrow('escapes')
})

it('keeps exactly +2% inclusive, warns one byte above, and rejects unset/mismatched budgets', () => {
  const budget = initialBudget({ gzipBytes: 100, algorithm })
  expect(budget.maxGzipBytes).toBe(102)
  expect(checkBudget({ gzipBytes: 102, algorithm }, budget).status).toBe('within-budget')
  expect(checkBudget({ gzipBytes: 103, algorithm }, budget)).toMatchObject({
    status: 'warning',
    advisory: true,
  })
  for (const invalid of [
    null,
    { ...budget, baselineGzipBytes: null },
    { ...budget, maxGzipBytes: 103 },
    { ...budget, algorithm: 'other' },
  ]) {
    expect(() => checkBudget({ gzipBytes: 100, algorithm }, invalid)).toThrow()
  }
  expect(() => checkBudget({ gzipBytes: 100, algorithm: 'other' }, budget)).toThrow()
  expect(() => checkBudget({ gzipBytes: null, algorithm }, budget)).toThrow()
})
