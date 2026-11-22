import fs from 'node:fs'
import path from 'node:path'
import { gzipSync, constants } from 'node:zlib'
import ts from 'typescript'
import { createHash } from 'node:crypto'

export const algorithm = 'node:gzipSync;level=9;windowBits=15;memLevel=8;strategy=0'
const gzipOptions = {
  level: 9,
  windowBits: 15,
  memLevel: 8,
  strategy: constants.Z_DEFAULT_STRATEGY,
}

/**
 * Measure the assets loaded by the built HTML entry.
 * @param directory - Build output directory containing index.html and its referenced assets.
 * @returns Asset paths and byte counts, including gzip totals.
 * @throws Error if the entry references unsupported or invalid assets.
 */
export function measureBundle(directory) {
  const root = fs.realpathSync(directory)
  const htmlBytes = fs.readFileSync(path.join(root, 'index.html'))
  const html = htmlBytes.toString('utf8').replace(/<!--[\s\S]*?-->/g, '')
  const assets = new Set()
  let scripts = 0
  for (const tag of html.matchAll(/<(script|link)\b[^>]*>/gi)) {
    const attrs = Object.fromEntries(
      [...tag[0].matchAll(/([\w-]+)\s*=\s*["']([^"']*)["']/g)].map(([, key, value]) => [
        key.toLowerCase(),
        value,
      ]),
    )
    if (attrs.rel === 'modulepreload')
      throw new Error('Static chunks need an updated initial-bundle scope')
    const script = tag[1].toLowerCase() === 'script' && attrs.type === 'module'
    const stylesheet = tag[1].toLowerCase() === 'link' && attrs.rel === 'stylesheet'
    if (!script && !stylesheet) continue
    const url = script ? attrs.src : attrs.href
    if (!url || /^(?:[a-z]+:|\/\/)/i.test(url))
      throw new Error('Expected local external entry asset')
    const relative = decodeURIComponent(url.split(/[?#]/)[0]).replace(/^\//, '')
    const filename = fs.realpathSync(path.resolve(root, relative))
    if (!filename.startsWith(root + path.sep))
      throw new Error('Entry asset escapes build directory')
    if (!relative.endsWith(script ? '.js' : '.css'))
      throw new Error('Unexpected entry asset extension')
    if (script) {
      scripts++
      const source = ts.createSourceFile(
        filename,
        fs.readFileSync(filename, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.JS,
      )
      if (source.parseDiagnostics.length) throw new Error('Invalid entry JavaScript')
      if (
        source.statements.some(
          node =>
            ts.isImportDeclaration(node) || (ts.isExportDeclaration(node) && node.moduleSpecifier),
        )
      ) {
        throw new Error('Static imports need an updated initial-bundle scope')
      }
    }
    assets.add(filename)
  }
  if (scripts !== 1) throw new Error('Expected the current single Vite module entry')
  const files = [...assets].sort().map(filename => {
    const bytes = fs.readFileSync(filename)
    return {
      path: path.relative(root, filename).replaceAll('\\', '/'),
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      gzipBytes: gzipSync(bytes, gzipOptions).length,
    }
  })
  return {
    gzipBytes: files.reduce((sum, file) => sum + file.gzipBytes, 0),
    files,
    algorithm,
    indexSha256: createHash('sha256').update(htmlBytes).digest('hex'),
    runtime: { node: process.version, zlib: process.versions.zlib },
    scope: 'index.html direct module JS and stylesheet CSS; dynamic imports excluded',
  }
}

/** Derive a gzip size budget from an initial bundle measurement. */
export function initialBudget(bundle) {
  if (
    !Number.isSafeInteger(bundle.gzipBytes) ||
    bundle.gzipBytes <= 0 ||
    bundle.algorithm !== algorithm
  ) {
    throw new Error('Expected a measured bundle using the fixed gzip algorithm')
  }
  return {
    schemaVersion: 1,
    algorithm,
    baselineGzipBytes: bundle.gzipBytes,
    maxGzipBytes: Math.floor(bundle.gzipBytes * 1.02),
  }
}

/**
 * Validate the budget and compare the measured gzip size with its limit.
 * @param bundle - Initial asset measurement produced with the budget's gzip algorithm.
 * @param budget - Recorded baseline and its two-percent allowance.
 * @returns Advisory status with the baseline, limit, and measured byte counts.
 * @throws Error if the budget, measurement, or algorithm is invalid.
 */
export function checkBudget(bundle, budget) {
  if (
    !budget ||
    budget.schemaVersion !== 1 ||
    budget.algorithm !== algorithm ||
    !Number.isSafeInteger(budget.baselineGzipBytes) ||
    budget.baselineGzipBytes <= 0 ||
    budget.maxGzipBytes !== Math.floor(budget.baselineGzipBytes * 1.02)
  ) {
    throw new Error('Missing or invalid initial bundle budget')
  }
  if (!Number.isSafeInteger(bundle.gzipBytes) || bundle.gzipBytes <= 0) {
    throw new Error('Missing or invalid measured bundle size')
  }
  if (bundle.algorithm !== algorithm) throw new Error('Bundle gzip algorithm differs from budget')
  return {
    status: bundle.gzipBytes > budget.maxGzipBytes ? 'warning' : 'within-budget',
    advisory: true,
    baselineGzipBytes: budget.baselineGzipBytes,
    maxGzipBytes: budget.maxGzipBytes,
    actualGzipBytes: bundle.gzipBytes,
  }
}
