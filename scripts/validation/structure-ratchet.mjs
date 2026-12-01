import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { countGetStateCalls } from './get-state-calls.mjs'
import { excludedPath, isSource } from './production-source-paths.mjs'
import { measureCodeLines, parseTypeScript } from './structure-metrics.mjs'

export { isSource } from './production-source-paths.mjs'

export const baselinePath = 'scripts/validation/structure-baseline.json'
const limits = { lines: 300, maxLineLength: 120, longLines: 0 }
const schemaVersion = 3
const maxGitBuffer = 16 * 1024 * 1024
/** Serialize the structure baseline with stable indentation and a final newline. */
const json = value => JSON.stringify(value, null, 2) + '\n'
/** Hash the exact baseline bytes. */
export const sha256 = value => createHash('sha256').update(value).digest('hex')
/** Stop the structure check with its failure reason. */
const fail = message => {
  throw new Error(message)
}
/** Reject records containing fields outside the allowed schema. */
const onlyKeys = (value, keys) => Object.keys(value).every(key => keys.includes(key))

/** Store measurements above the regular limits. */
const excess = metrics =>
  Object.fromEntries(Object.entries(metrics).filter(([key, value]) => value > limits[key]))

/** Wrap file allowances and the production store-read cap in the current schema. */
const structure = (files, getStateCalls) => ({
  schemaVersion,
  metadata: { tool: 'structure', version: schemaVersion },
  getStateCalls,
  files,
})

/** Measure per-file structural debt and store reads in production sources. */
export async function collectStructure(root) {
  return scanStructure(root, measureSource)
}

/** Measure both structural limits from one parsed source. */
async function measureSource(file, text) {
  const source = parseTypeScript(file, text)
  return {
    metrics: await measureCodeLines(source, limits.maxLineLength),
    getStateCalls: countGetStateCalls(source),
  }
}

/** Reuse a measurement only for the same path and identical normalized source. */
function memoizedMeasurer() {
  const measurements = new Map()
  return async (file, text) => {
    const previous = measurements.get(file)
    if (previous?.text === text) return previous.measurement
    const measurement = await measureSource(file, text)
    measurements.set(file, { text, measurement })
    return measurement
  }
}

/** Walk the entire production tree using the selected source measurer. */
async function scanStructure(root, measure) {
  const files = {}
  let getStateCalls = 0
  /** Walk the source tree and accumulate file measurements. */
  async function visit(directory) {
    for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
      const file = directory + '/' + entry.name
      if (entry.isDirectory()) {
        if (!excludedPath(file)) await visit(file)
      } else if (entry.isFile() && isSource(file)) {
        const text = fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n?/g, '\n')
        const measured = await measure(file, text)
        getStateCalls += measured.getStateCalls
        const debt = excess(measured.metrics)
        if (Object.keys(debt).length) files[file] = debt
      }
    }
  }
  await visit('src')
  return structure(
    Object.fromEntries(
      Object.keys(files)
        .sort()
        .map(file => [file, files[file]]),
    ),
    getStateCalls,
  )
}

/** Validate the versioned baseline and its per-file counters. */
export function validateBaseline(value, legacy = false) {
  /** Recognize a non-array baseline record. */
  const object = item => item !== null && typeof item === 'object' && !Array.isArray(item)
  if (
    !object(value) ||
    !(value.schemaVersion === schemaVersion || (legacy && [1, 2].includes(value.schemaVersion))) ||
    !onlyKeys(value, [
      'schemaVersion',
      'metadata',
      'files',
      ...(value.schemaVersion > 1 ? ['getStateCalls'] : []),
    ]) ||
    !object(value.metadata) ||
    value.metadata.tool !== 'structure' ||
    value.metadata.version !== value.schemaVersion ||
    !onlyKeys(value.metadata, ['tool', 'version']) ||
    !object(value.files) ||
    (value.schemaVersion > 1 &&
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
      (value.schemaVersion < schemaVersion && debt.longLines > (debt.lines ?? limits.lines))
    )
      fail('Malformed structure debt')
  }
  return value
}

/** Identify structural metrics that grew relative to baseline. */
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
/** Sum the tracked debt across files and store reads. */
const debtSize = value =>
  value.getStateCalls +
  Object.values(value.files).reduce(
    (total, debt) =>
      total + Object.entries(debt).reduce((sum, [key, count]) => sum + count - limits[key], 0),
    0,
  )

/** Run a Git query rooted in the checkout. */
const git = (root, args, options = {}) =>
  execFileSync('git', ['--literal-pathspecs', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: maxGitBuffer,
    ...options,
  })

/** Read the baseline from the trusted Git revision. */
function trustedBaseline(root, base) {
  const commit = git(root, ['rev-parse', '--verify', '--end-of-options', base + '^{commit}']).trim()
  const present =
    git(root, ['ls-tree', '--name-only', commit, '--', baselinePath]).trim() === baselinePath
  return { commit, bytes: present ? git(root, ['show', commit + ':' + baselinePath]) : null }
}

const approvedV1Sha256 = '6d2abbf191d596bd72520e6a2ef49c6342eb86d13bcd7a640b729a3aab2b7857'
const approvedV1GetStateCap = 174

/** Read a batch of immutable blobs, using byte sizes to delimit their original contents. */
function readBlobs(root, entries) {
  const input = Buffer.from(entries.map(({ oid }) => oid + '\n').join(''))
  const bytes = git(root, ['cat-file', '--batch'], { input, encoding: 'buffer', stdio: 'pipe' })
  let next = 0
  const contents = entries.map(({ file, oid, size }) => {
    const headerEnd = bytes.indexOf(10, next)
    const end = headerEnd + 1 + size
    if (
      headerEnd < 0 ||
      bytes.toString('ascii', next, headerEnd) !== `${oid} blob ${size}` ||
      bytes[end] !== 10
    )
      fail(`Could not read trusted source blob: ${file}`)
    const text = bytes.toString('utf8', headerEnd + 1, end)
    next = end + 1
    return { file, text }
  })
  if (next !== bytes.length) fail('Unexpected trailing data in trusted source blobs')
  return contents
}

/** Read the legacy source paths from Git without passing filenames through the batch protocol. */
function* trustedSources(root, commit, files) {
  const paths = Object.keys(files).sort()
  if (!paths.length) return
  const tree = git(root, ['ls-tree', '-l', '-z', commit, '--', ...paths])
  let entries = []
  let size = 0
  for (const record of tree.split('\0').filter(Boolean)) {
    const separator = record.indexOf('\t')
    const file = record.slice(separator + 1)
    if (!Object.hasOwn(files, file)) continue
    const [, type, oid, length] =
      /^\d+ (blob|tree|commit) ([a-f0-9]+)\s+(-|\d+)$/.exec(record.slice(0, separator)) ?? []
    const blobSize = Number(length)
    const responseSize =
      type === 'blob' ? `${oid} blob ${blobSize}\n`.length + blobSize + 1 : Infinity
    if (size + responseSize > maxGitBuffer && entries.length) {
      yield* readBlobs(root, entries)
      entries = []
      size = 0
    }
    if (responseSize > maxGitBuffer) {
      // Keep the same per-object limit and support Git's non-blob output.
      yield { file, text: git(root, ['show', commit + ':' + file]) }
      continue
    }
    entries.push({ file, oid, size: blobSize })
    size += responseSize
  }
  if (entries.length) yield* readBlobs(root, entries)
}

/** Recalculate legacy allowances from the same trusted commit that supplied them. */
async function migrateBaseline(root, anchor, previous, measure) {
  if (previous.schemaVersion === 1 && sha256(json(previous)) !== approvedV1Sha256)
    fail('Unapproved structure schema migration')
  const files = {}
  for (const { file, text } of trustedSources(root, anchor.commit, previous.files)) {
    const { metrics } = await measure(file, text.replace(/\r\n?/g, '\n'))
    // A migration must honor even an older baseline that had already pruned a metric.
    const bounded = Object.fromEntries(
      Object.entries(metrics).map(([metric, count]) => [
        metric,
        Math.min(count, previous.files[file][metric] ?? limits[metric]),
      ]),
    )
    const debt = excess(bounded)
    if (Object.keys(debt).length) files[file] = debt
  }
  return validateBaseline(structure(files, previous.getStateCalls ?? approvedV1GetStateCap))
}
/** Require a strict reduction without introducing a regression. */
const monotonic = (previous, submitted) => {
  if (compareStructure(previous, submitted).length || debtSize(submitted) >= debtSize(previous))
    fail('Baseline changed: only strict monotonic pruning is allowed')
}

/** Check the submitted baseline against its trusted predecessor. */
export async function verifyTrust(root, base, bytes, expectedHash) {
  const submitted = validateBaseline(JSON.parse(bytes))
  return verifyTrustedBaseline(root, base, bytes, submitted, expectedHash)
}

/** Compare validated allowances against the selected trust anchors. */
async function verifyTrustedBaseline(
  root,
  base,
  bytes,
  submitted,
  expectedHash,
  { measure = measureSource, migration } = {},
) {
  const trusted = trustedBaseline(root, base)
  const head = base === 'HEAD' ? trusted : trustedBaseline(root, 'HEAD')
  const baselineSha256 = sha256(bytes)
  let change = 'unchanged'
  const anchors = trusted.commit === head.commit ? [trusted] : [trusted, head]
  const canonicalSubmitted = bytes.replaceAll('\r\n', '\n')
  let submittedJson
  for (const anchor of anchors) {
    if (anchor.bytes === null) continue
    if (anchor.bytes.replaceAll('\r\n', '\n') === canonicalSubmitted) continue
    let previous = validateBaseline(JSON.parse(anchor.bytes), true)
    const migrating = previous.schemaVersion !== schemaVersion
    if (migrating) {
      previous =
        anchor.commit === migration?.commit
          ? migration.candidate
          : await migrateBaseline(root, anchor, previous, measure)
      change = 'schema-migration'
    }
    submittedJson ??= json(submitted)
    if (submittedJson !== json(previous)) {
      monotonic(previous, submitted)
      if (change === 'unchanged') change = 'monotonic-prune'
    } else if (!migrating) fail('Baseline changed: only strict monotonic pruning is allowed')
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

/**
 * Check current source metrics against accepted limits or run a baseline operation.
 * @param options - Repository and operation settings.
 * @param options.root - Repository root containing the source tree and baseline.
 * @param options.command - Check, bootstrap, prune, or candidate/migration operation.
 * @param options.base - Git reference for the trusted baseline.
 * @param options.expectedHash - Expected baseline or candidate hash for the selected operation.
 * @returns The operation status and its baseline or regression evidence.
 * @throws Error if the baseline cannot be validated or the requested operation is invalid.
 */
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
    const anchor = trustedBaseline(root, 'HEAD')
    if (anchor.bytes === null) fail('Migration requires a legacy baseline trusted by HEAD')
    const previous = validateBaseline(JSON.parse(anchor.bytes), true)
    if (previous.schemaVersion === schemaVersion) fail('Migration requires a legacy baseline')
    const candidate = await migrateBaseline(root, anchor, previous, measureSource)
    const bytes = json(candidate)
    const hash = sha256(bytes)
    if (command === 'migration-candidate')
      return { status: 'candidate', baselineSha256: hash, candidate }
    if (
      fs.readFileSync(filename, 'utf8').replaceAll('\r\n', '\n') !==
      anchor.bytes.replaceAll('\r\n', '\n')
    )
      fail('Migration requires the unchanged legacy baseline from HEAD')
    if (!expectedHash || expectedHash !== hash)
      fail('Migration requires the reviewed candidate hash')
    const trust = await verifyTrustedBaseline(root, base, bytes, candidate, expectedHash, {
      migration: { commit: anchor.commit, candidate },
    })
    if (trust.trust !== 'schema-migration') fail('Migration requires a Git-trusted legacy baseline')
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
  const measure = memoizedMeasurer()
  const trust = await verifyTrustedBaseline(root, base, bytes, baseline, expectedHash, { measure })
  const current = await scanStructure(root, measure)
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
