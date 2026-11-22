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

it('does not silently misreport static chunks or missing/escaping entry resources', () => {
  const p = fixture(buildFiles)
  p.write('dist/assets/entry.js', 'import "./shared.js"')
  expect(() => measureBundle(path.join(p.root, 'dist'))).toThrow('Static imports')
  p.write('dist/index.html', html + '<link rel="modulepreload" href="/assets/shared.js">')
  expect(() => measureBundle(path.join(p.root, 'dist'))).toThrow('Static imports')
  p.write('dist/assets/entry.js', 'console.log(1)')
  expect(() => measureBundle(path.join(p.root, 'dist'))).toThrow('Static chunks')
  p.write('dist/index.html', '<script type="module" src="../outside.js"></script>')
  p.write('outside.js', 'console.log(1)')
  expect(() => measureBundle(path.join(p.root, 'dist'))).toThrow('escapes')
  p.write('dist/index.html', '<script type="module" src="/assets/missing.js"></script>')
  expect(() => measureBundle(path.join(p.root, 'dist'))).toThrow()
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
