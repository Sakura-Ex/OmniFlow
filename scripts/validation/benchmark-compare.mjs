import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const usage = 'Usage: node scripts/validation/benchmark-compare.mjs BASELINE.json CURRENT.json'

/** Accept an object with named fields. */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Require nonblank benchmark metadata. */
function isText(value) {
  return typeof value === 'string' && value.trim().length > 0
}

/** Check the lower bound on a safe integer count. */
function isCount(value, minimum = 1) {
  return Number.isSafeInteger(value) && value >= minimum
}

/** Validate run metadata and index unique datasets with their original median tokens. */
function validateReport(report, timingTokens, baseline) {
  if (!isRecord(report) || !['in-process', 'http'].includes(report.mode))
    throw new Error('mode must be in-process or http')

  const { hardware, versions, mode, server, native_threads: nativeThreads } = report
  if (
    !isRecord(hardware) ||
    !isText(hardware.platform) ||
    typeof hardware.processor !== 'string' ||
    !(hardware.logical_cpus === null || isCount(hardware.logical_cpus)) ||
    (Object.hasOwn(hardware, 'physical_memory_bytes') && !isCount(hardware.physical_memory_bytes))
  ) {
    throw new Error('invalid hardware metadata')
  }
  if (
    !isRecord(versions) ||
    !['python', 'numpy', 'scipy', 'pydantic'].every(name => isText(versions[name])) ||
    !Object.values(versions).every(isText)
  ) {
    throw new Error('invalid dependency versions')
  }
  if (!isCount(nativeThreads)) throw new Error('invalid native_threads')

  let serverSettings
  if (mode === 'http' && Object.hasOwn(report, 'server')) {
    if (
      !isRecord(server) ||
      !isText(server.ownership) ||
      !isCount(server.workers) ||
      !isCount(server.queue_capacity, 0) ||
      !isCount(server.native_threads_per_solve)
    ) {
      throw new Error('invalid HTTP server metadata')
    }
    const { ownership, workers, queue_capacity, native_threads_per_solve } = server
    serverSettings = { ownership, workers, queue_capacity, native_threads_per_solve }
  }

  if (!Array.isArray(report.results) || report.results.length === 0)
    throw new Error('results must contain at least one dataset')

  const datasets = new Map()
  for (const [index, row] of report.results.entries()) {
    if (!isRecord(row) || !isText(row.dataset))
      throw new Error(`results[${index}] must name a dataset`)
    const label = JSON.stringify(row.dataset)
    if (datasets.has(row.dataset)) throw new Error(`duplicate dataset ${label}`)
    if (!isCount(row.samples, 2)) throw new Error(`invalid samples for ${label}`)
    if (!isCount(row.concurrency) || (mode === 'in-process' && row.concurrency !== 1))
      throw new Error(`invalid concurrency for ${label}`)

    const timing = row.milliseconds?.solve_ms
    const median = timing?.p50
    if (!isRecord(timing) || !Number.isFinite(median) || median < 0)
      throw new Error(`milliseconds.solve_ms.p50 must be a finite nonnegative number for ${label}`)
    const token = timingTokens.get(timing)
    if (median === 0 && (baseline || /[1-9]/.test(token.split(/[eE]/)[0])))
      throw new Error(`milliseconds.solve_ms.p50 must be positive and representable for ${label}`)

    datasets.set(row.dataset, { samples: row.samples, concurrency: row.concurrency, token, median })
  }
  return {
    metadata: { mode, hardware, versions, native_threads: nativeThreads, server: serverSettings },
    datasets,
  }
}

/** Parse a report while retaining the exact JSON decimals for timing comparisons. */
function readReport(filename, baseline) {
  try {
    const timingTokens = new WeakMap()
    const report = JSON.parse(readFileSync(filename, 'utf8'), function (key, value, context) {
      if (key === 'p50' && typeof value === 'number') timingTokens.set(this, context.source)
      return value
    })
    return validateReport(report, timingTokens, baseline)
  } catch (error) {
    const label = baseline ? 'Baseline' : 'Current'
    throw new Error(`${label} ${JSON.stringify(filename)}: ${error.message}`)
  }
}

/** Split a JSON decimal into unsigned digits and a base-ten exponent. */
function decimalParts(token) {
  const [coefficient, exponent = '0'] = token.toLowerCase().split('e')
  const [integer, fraction = ''] = coefficient.split('.')
  return {
    digits: (integer + fraction).replace(/^0+/, ''),
    power: Number(exponent) - fraction.length,
  }
}

/** Test whether the current median exceeds 130% of baseline using exact decimal arithmetic. */
function exceedsThreshold(baseline, current) {
  if (current.median === 0) return false
  const before = decimalParts(baseline.token)
  const after = decimalParts(current.token)
  // Compare current × 10 with baseline × 13 using the JSON decimals. Only pad
  // equally sized magnitudes, so the padding is bounded by the input tokens.
  const limit = (BigInt(before.digits) * 13n).toString()
  const currentMagnitude = after.digits.length + after.power + 1
  const limitMagnitude = limit.length + before.power
  if (currentMagnitude !== limitMagnitude) return currentMagnitude > limitMagnitude
  const width = Math.max(after.digits.length, limit.length)
  return after.digits.padEnd(width, '0') > limit.padEnd(width, '0')
}

/** Check run compatibility and report each dataset’s change in median solve time. */
function compareReports(baseline, current) {
  for (const [field, value] of Object.entries(baseline.metadata)) {
    if (!isDeepStrictEqual(value, current.metadata[field]))
      throw new Error(`incompatible ${field} between baseline and current reports`)
  }
  if (
    baseline.datasets.size !== current.datasets.size ||
    [...baseline.datasets.keys()].some(dataset => !current.datasets.has(dataset))
  ) {
    throw new Error('incompatible dataset sets between baseline and current reports')
  }

  return [...baseline.datasets].map(([dataset, before]) => {
    const after = current.datasets.get(dataset)
    const label = JSON.stringify(dataset)
    if (before.samples !== after.samples || before.concurrency !== after.concurrency)
      throw new Error(`incompatible samples or concurrency for ${label}`)
    return {
      summary: `${label} solve_ms.p50 ${before.token} ms -> ${after.token} ms`,
      warning: exceedsThreshold(before, after),
    }
  })
}

try {
  const args = process.argv.slice(2)
  if (args.length !== 2) throw new Error(usage)
  const comparisons = compareReports(readReport(args[0], true), readReport(args[1], false))
  for (const { summary, warning } of comparisons) {
    console.log(summary)
    if (warning) console.warn(`Warning: ${summary} (increase > 30%)`)
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 2
}
