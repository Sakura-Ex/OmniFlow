import fs from 'node:fs'
import path from 'node:path'
import { gzipSync, constants } from 'node:zlib'
import ts from 'typescript'
import { JSDOM } from 'jsdom'
import { createHash } from 'node:crypto'

export const algorithm = 'node:gzipSync;level=9;windowBits=15;memLevel=8;strategy=0'
const gzipOptions = {
  level: 9,
  windowBits: 15,
  memLevel: 8,
  strategy: constants.Z_DEFAULT_STRATEGY,
}

/** Reject paths outside the build, before and after resolving symbolic links. */
function assertInside(root, filename) {
  const relative = path.relative(root, filename)
  if (
    !relative ||
    relative === '..' ||
    relative.startsWith('..' + path.sep) ||
    path.isAbsolute(relative)
  )
    throw new Error('Entry asset escapes build directory')
}

/** Resolve a local asset URL against the owning HTML or JavaScript file. */
function resolveAsset(root, owner, url, extension) {
  const pathname = url?.split(/[?#]/)[0]
  if (!pathname || /[\\\s\p{Cc}]|%(?:2f|5c)/iu.test(pathname))
    throw new Error('Expected a local asset URL')
  const decoded = decodeURIComponent(pathname)
  if (/^\/\/|[\\:\p{Cc}]/u.test(decoded)) throw new Error('Expected a local asset URL')
  const filename = decoded.startsWith('/')
    ? path.resolve(root, decoded.slice(1))
    : path.resolve(path.dirname(owner), decoded)
  assertInside(root, filename)
  const real = fs.realpathSync(filename)
  assertInside(root, real)
  if (!filename.endsWith(extension) || !real.endsWith(extension))
    throw new Error('Unexpected entry asset extension')
  if (!fs.statSync(real).isFile()) throw new Error('Expected a build asset file')
  return { filename, real }
}

/** Collect static module imports and re-exports. */
function staticImports(filename, bytes) {
  const source = ts.createSourceFile(
    filename,
    bytes.toString('utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  )
  if (source.parseDiagnostics.length) throw new Error('Invalid entry JavaScript')
  return source.statements.flatMap(node => {
    if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) return []
    const specifier = node.moduleSpecifier
    if (!specifier) return []
    if (!ts.isStringLiteral(specifier) || !/^(?:\.{1,2}\/|\/)/.test(specifier.text))
      throw new Error('Expected a relative or root-relative static module import')
    return [specifier.text]
  })
}

/**
 * Measure the static assets loaded by the built HTML entry.
 * @param directory - Build output directory containing index.html and its referenced assets.
 * @returns Asset paths and byte counts, including gzip totals.
 * @throws Error if the entry references unsupported or invalid assets.
 */
export function measureBundle(directory) {
  const root = fs.realpathSync(directory)
  const index = path.join(root, 'index.html')
  assertInside(root, fs.realpathSync(index))
  const htmlBytes = fs.readFileSync(index)
  const html = JSDOM.fragment(htmlBytes.toString('utf8'))
  const assets = new Map()
  const modules = new Set()
  const preloads = []
  const entries = []
  for (const tag of html.querySelectorAll('script, link, base')) {
    const element = tag.localName
    const type = tag.getAttribute('type')?.trim().toLowerCase()
    const relations = tag.getAttribute('rel')?.toLowerCase().split(/\s+/) ?? []
    if (element === 'base' || (element === 'script' && type === 'importmap'))
      throw new Error('Unsupported asset URL mapping in the HTML entry')
    if (element === 'script' && type === 'module') {
      entries.push(resolveAsset(root, index, tag.getAttribute('src'), '.js'))
    } else if (element === 'link' && relations.includes('stylesheet')) {
      const { real } = resolveAsset(root, index, tag.getAttribute('href'), '.css')
      if (!assets.has(real)) assets.set(real, fs.readFileSync(real))
    } else if (element === 'link' && relations.includes('modulepreload')) {
      preloads.push(resolveAsset(root, index, tag.getAttribute('href'), '.js'))
    }
  }
  if (entries.length !== 1) throw new Error('Expected the current single Vite module entry')
  while (entries.length) {
    const { filename, real } = entries.pop()
    if (modules.has(filename)) continue
    modules.add(filename)
    const bytes = assets.get(real) ?? fs.readFileSync(real)
    assets.set(real, bytes)
    for (const specifier of staticImports(filename, bytes)) {
      entries.push(resolveAsset(root, filename, specifier, '.js'))
    }
  }
  for (const { filename } of preloads) {
    if (!modules.has(filename)) throw new Error('Module preload has no static entry owner')
  }
  const files = [...assets.keys()].sort().map(filename => {
    const bytes = assets.get(filename)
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
    scope:
      'index.html module JS and its static dependency graph, plus linked CSS; dynamic imports excluded',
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
