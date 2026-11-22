import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { countGetStateCalls } from './get-state-calls.mjs'
import { excludedPath, isSource } from './production-source-paths.mjs'

import { parseTypeScript } from './structure-metrics.mjs'

export { isSource } from './production-source-paths.mjs'

export const baselinePath = 'scripts/validation/structure-baseline.json'
const limits = { lines: 300, maxLineLength: 120, longLines: 0 }
const json = value => JSON.stringify(value, null, 2) + '\n'
export const sha256 = value => createHash('sha256').update(value).digest('hex')
const fail = message => {
  throw new Error(message)
}
const onlyKeys = (value, keys) => Object.keys(value).every(key => keys.includes(key))

export async function collectStructure(root) {
  const files = {}
  let getStateCalls = 0
  function visit(directory) {
    for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
      const file = directory + '/' + entry.name
      if (entry.isDirectory()) {
        if (!excludedPath(file)) visit(file)
      } else if (entry.isFile() && isSource(file)) {
        const text = fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n?/g, '\n')
        getStateCalls += countGetStateCalls(parseTypeScript(file, text))
        // A terminal newline ends the last physical line; it does not add one.
        const lines = text ? text.split('\n') : []
        if (lines.at(-1) === '') lines.pop()
        const metrics = {
          lines: lines.length,
          maxLineLength: lines.reduce((max, line) => Math.max(max, line.length), 0),
          longLines: lines.filter(line => line.length > limits.maxLineLength).length,
        }
        // Omitted metrics keep the normal threshold, including on indebted files.
        const debt = Object.fromEntries(
          Object.entries(metrics).filter(([key, value]) => value > limits[key]),
        )
        if (Object.keys(debt).length) files[file] = debt
      }
    }
  }
  visit('src')
  return {
    schemaVersion: 2,
    metadata: { tool: 'structure', version: 2 },
    getStateCalls,
    files: Object.fromEntries(
      Object.keys(files)
        .sort()
        .map(file => [file, files[file]]),
    ),
  }
}

export function validateBaseline(value, legacy = false) {
  const object = item => item !== null && typeof item === 'object' && !Array.isArray(item)
  if (
    !object(value) ||
    !(value.schemaVersion === 2 || (legacy && value.schemaVersion === 1)) ||
    !onlyKeys(value, [
      'schemaVersion',
      'metadata',
      'files',
      ...(value.schemaVersion === 2 ? ['getStateCalls'] : []),
    ]) ||
    !object(value.metadata) ||
    value.metadata.tool !== 'structure' ||
    value.metadata.version !== value.schemaVersion ||
    !onlyKeys(value.metadata, ['tool', 'version']) ||
    !object(value.files) ||
    (value.schemaVersion === 2 &&
      (!Number.isSafeInteger(value.getStateCalls) || value.getStateCalls < 0))
  )
    fail('Malformed structure baseline')
  for (const [file, debt] of Object.entries(value.files)) {
    if (
      !isSource(file) ||
      !object(debt) ||
      !Object.keys(debt).length ||
      !onlyKeys(debt, Object.keys(limits)) ||
      Object.entries(debt).some(
        ([key, count]) => !Number.isSafeInteger(count) || count <= limits[key],
      ) ||
      'maxLineLength' in debt !== 'longLines' in debt ||
      debt.longLines > (debt.lines ?? limits.lines)
    )
      fail('Malformed structure debt')
  }
  return value
}

export function compareStructure(baseline, current) {
  validateBaseline(baseline)
  validateBaseline(current)
  const regressions = Object.entries(current.files).flatMap(([file, debt]) =>
    Object.entries(debt).flatMap(([metric, actual]) => {
      const allowed = baseline.files[file]?.[metric] ?? limits[metric]
      return actual > allowed ? [{ file, metric, actual, allowed }] : []
    }),
  )
  if (current.getStateCalls > baseline.getStateCalls)
    regressions.push({
      file: 'src',
      metric: 'getStateCalls',
      actual: current.getStateCalls,
      allowed: baseline.getStateCalls,
    })
  return regressions
}

// Compare every metric first; this sum only proves that a prune is strict.
const debtSize = value =>
  value.getStateCalls +
  Object.values(value.files).reduce(
    (total, debt) =>
      total + Object.entries(debt).reduce((sum, [key, count]) => sum + count - limits[key], 0),
    0,
  )

function trustedBaseline(root, base) {
  const git = args =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  const commit = git(['rev-parse', '--verify', base + '^{commit}']).trim()
  const present =
    git(['ls-tree', '--name-only', commit, '--', baselinePath]).trim() === baselinePath
  return { commit, bytes: present ? git(['show', commit + ':' + baselinePath]) : null }
}

// One reviewed schema transition; remove when supported trusted refs all contain schema 2.
const migrationOldSha256 = '6d2abbf191d596bd72520e6a2ef49c6342eb86d13bcd7a640b729a3aab2b7857'
const migrationNewSha256 = 'cbe787731866494f435147aab11b97b11fec7fd7c7af23a1dfff5c804079169a'
const migrationCap = 174
const upgrade = (previous, getStateCalls) => ({
  schemaVersion: 2,
  metadata: { tool: 'structure', version: 2 },
  getStateCalls,
  files: previous.files,
})
const monotonic = (previous, submitted) => {
  if (compareStructure(previous, submitted).length || debtSize(submitted) >= debtSize(previous))
    fail('Baseline changed: only strict monotonic pruning is allowed')
}

export function verifyTrust(root, base, bytes, expectedHash) {
  const submitted = validateBaseline(JSON.parse(bytes))
  const trusted = trustedBaseline(root, base)
  const head = base === 'HEAD' ? trusted : trustedBaseline(root, 'HEAD')
  const baselineSha256 = sha256(bytes)
  let change = 'unchanged'
  for (const anchor of [trusted, head]) {
    if (anchor.bytes === null) continue
    let previous = validateBaseline(JSON.parse(anchor.bytes), true)
    if (previous.schemaVersion === 1) {
      const migrated = upgrade(previous, migrationCap)
      if (
        sha256(json(previous)) !== migrationOldSha256 ||
        sha256(json(migrated)) !== migrationNewSha256
      )
        fail('Unapproved structure schema migration')
      previous = migrated
      change = 'schema-migration'
    }
    if (json(submitted) !== json(previous)) {
      monotonic(previous, submitted)
      if (change === 'unchanged') change = 'monotonic-prune'
    } else if (
      anchor.bytes.replaceAll('\r\n', '\n') !== bytes.replaceAll('\r\n', '\n') &&
      change !== 'schema-migration'
    )
      fail('Baseline changed: only strict monotonic pruning is allowed')
  }
  if (trusted.bytes === null) {
    if (!expectedHash || expectedHash !== baselineSha256)
      fail('Baseline requires explicit bootstrap or migration hash')
  }
  return {
    commit: trusted.commit,
    baselineSha256,
    trust:
      trusted.bytes === null
        ? 'explicit-bootstrap-hash'
        : change === 'schema-migration'
          ? 'schema-migration'
          : 'git',
    baselineChange: change,
  }
}

export async function runRatchet({
  root = process.cwd(),
  command = 'check',
  base = 'HEAD',
  expectedHash,
} = {}) {
  root = path.resolve(root)
  const filename = path.join(root, baselinePath)
  if (command === 'candidate') {
    const candidate = await collectStructure(root)
    return { status: 'candidate', baselineSha256: sha256(json(candidate)), candidate }
  }
  if (['migration-candidate', 'migrate'].includes(command)) {
    const previous = validateBaseline(JSON.parse(fs.readFileSync(filename, 'utf8')), true)
    if (previous.schemaVersion !== 1) fail('Migration requires a schema 1 baseline')
    const candidate = upgrade(previous, (await collectStructure(root)).getStateCalls)
    const bytes = json(candidate)
    const hash = sha256(bytes)
    if (command === 'migration-candidate')
      return { status: 'candidate', baselineSha256: hash, candidate }
    if (!expectedHash || expectedHash !== hash)
      fail('Migration requires the reviewed candidate hash')
    const trust = verifyTrust(root, base, bytes, expectedHash)
    if (trust.trust !== 'schema-migration') fail('Migration requires a Git-trusted legacy baseline')
    if (json(candidate.files) !== json(JSON.parse(trustedBaseline(root, base).bytes).files))
      fail('Migration must preserve every structure allowance')
    fs.writeFileSync(filename, bytes)
    return { ...trust, status: 'migrated' }
  }
  if (command === 'bootstrap') {
    if (fs.existsSync(filename)) fail('Bootstrap refuses to overwrite an existing baseline')
    if (
      trustedBaseline(root, base).bytes !== null ||
      (base !== 'HEAD' && trustedBaseline(root, 'HEAD').bytes !== null)
    )
      fail('Bootstrap refuses to reset a trusted baseline')
    const candidate = await collectStructure(root)
    const bytes = json(candidate)
    if (!expectedHash || sha256(bytes) !== expectedHash)
      fail('Bootstrap requires the reviewed candidate hash')
    fs.mkdirSync(path.dirname(filename), { recursive: true })
    fs.writeFileSync(filename, bytes, { flag: 'wx' })
    return { status: 'bootstrapped', baselineSha256: sha256(bytes) }
  }
  if (!['check', 'prune'].includes(command)) fail('Unknown command: ' + command)
  const bytes = fs.readFileSync(filename, 'utf8')
  const baseline = validateBaseline(JSON.parse(bytes))
  const trust = verifyTrust(root, base, bytes, expectedHash)
  const current = await collectStructure(root)
  const regressions = compareStructure(baseline, current)
  if (command === 'prune') {
    if (trust.trust !== 'git') fail('Prune requires a baseline already trusted by Git')
    if (regressions.length) fail('Prune refused: new or increased structure debt')
    if (debtSize(current) >= debtSize(baseline)) fail('Prune requires a strict reduction')
    const updated = json(current)
    fs.writeFileSync(filename, updated)
    return { ...trust, status: 'pruned', baselineSha256: sha256(updated) }
  }
  return { ...trust, status: regressions.length ? 'regression' : 'pass', regressions }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let reportPath
  let result
  try {
    const [command = 'check', ...args] = process.argv.slice(2)
    const options = { command, root: process.cwd() }
    const names = {
      '--root': 'root',
      '--base': 'base',
      '--expected-baseline-sha256': 'expectedHash',
    }
    let report
    for (let index = 0; index < args.length; index += 2) {
      const flag = args[index],
        value = args[index + 1]
      if (!value || value.startsWith('--') || !(flag in names || flag === '--report'))
        fail('Invalid option: ' + flag)
      if (flag === '--report') report = value
      else options[names[flag]] = value
    }
    if (report) {
      reportPath = path.resolve(options.root, report)
      if (reportPath.toLowerCase() === path.resolve(options.root, baselinePath).toLowerCase()) {
        reportPath = undefined
        fail('Report path cannot overwrite the baseline')
      }
    }
    result = await runRatchet(options)
  } catch (error) {
    result = { status: 'tool-error', error: error.message }
  }
  if (reportPath) {
    try {
      fs.mkdirSync(path.dirname(reportPath), { recursive: true })
      fs.writeFileSync(reportPath, json(result))
    } catch (error) {
      result = { status: 'tool-error', error: 'Cannot write report: ' + error.message }
    }
  }
  process.stdout.write(json(result))
  process.exitCode = ['candidate', 'bootstrapped', 'migrated', 'pruned', 'pass'].includes(
    result.status,
  )
    ? 0
    : 1
}
