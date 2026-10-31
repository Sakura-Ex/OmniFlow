import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const baselinePath = 'scripts/validation/structure-baseline.json'
const limits = { lines: 300, maxLineLength: 120, longLines: 0 }
const json = value => JSON.stringify(value, null, 2) + '\n'
export const sha256 = value => createHash('sha256').update(value).digest('hex')
const fail = message => {
  throw new Error(message)
}
const onlyKeys = (value, keys) => Object.keys(value).every(key => keys.includes(key))

const excludedPath = file =>
  file
    .split('/')
    .some(part =>
      [
        '',
        '.',
        '..',
        'tests',
        'test',
        'specs',
        '__tests__',
        'generated',
        '__generated__',
        'fixtures',
      ].includes(part),
    ) || /^src\/common\/i18n(?:\/|$)/.test(file)

export function isSource(file) {
  return (
    file.startsWith('src/') &&
    /\.tsx?$/.test(file) &&
    !excludedPath(file) &&
    !file.includes('\\') &&
    !/\.(test|spec|generated)\.|\.d\.tsx?$/.test(file)
  )
}

export function collectStructure(root) {
  const files = {}
  function visit(directory) {
    for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
      const file = directory + '/' + entry.name
      if (entry.isDirectory()) {
        if (!excludedPath(file)) visit(file)
      } else if (entry.isFile() && isSource(file)) {
        const text = fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n?/g, '\n')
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
  if (fs.existsSync(path.join(root, 'src'))) visit('src')
  return {
    schemaVersion: 1,
    metadata: { tool: 'structure', version: 1 },
    files: Object.fromEntries(
      Object.keys(files)
        .sort()
        .map(file => [file, files[file]]),
    ),
  }
}

export function validateBaseline(value) {
  const object = item => item !== null && typeof item === 'object' && !Array.isArray(item)
  if (
    !object(value) ||
    value.schemaVersion !== 1 ||
    !onlyKeys(value, ['schemaVersion', 'metadata', 'files']) ||
    !object(value.metadata) ||
    value.metadata.tool !== 'structure' ||
    value.metadata.version !== 1 ||
    !onlyKeys(value.metadata, ['tool', 'version']) ||
    !object(value.files)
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
  return Object.entries(current.files).flatMap(([file, debt]) =>
    Object.entries(debt).flatMap(([metric, actual]) => {
      const allowed = baseline.files[file]?.[metric] ?? limits[metric]
      return actual > allowed ? [{ file, metric, actual, allowed }] : []
    }),
  )
}

// Compare every metric first; this sum only proves that a prune is strict.
const debtSize = value =>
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

export function verifyTrust(root, base, bytes, expectedHash) {
  const submitted = validateBaseline(JSON.parse(bytes))
  const trusted = trustedBaseline(root, base)
  const baselineSha256 = sha256(bytes)
  let change = 'unchanged'
  if (trusted.bytes !== null) {
    const previous = validateBaseline(JSON.parse(trusted.bytes))
    if (bytes.replaceAll('\r\n', '\n') !== trusted.bytes.replaceAll('\r\n', '\n')) {
      if (compareStructure(previous, submitted).length || debtSize(submitted) >= debtSize(previous))
        fail('Baseline changed: only strict monotonic pruning is allowed')
      change = 'monotonic-prune'
    }
  } else if (!expectedHash || expectedHash !== baselineSha256) {
    fail('Baseline absent at trusted commit; explicit bootstrap hash required')
  }
  return {
    commit: trusted.commit,
    baselineSha256,
    trust: trusted.bytes === null ? 'explicit-bootstrap-hash' : 'git',
    baselineChange: change,
  }
}

export function runRatchet({
  root = process.cwd(),
  command = 'check',
  base = 'HEAD',
  expectedHash,
} = {}) {
  root = path.resolve(root)
  const filename = path.join(root, baselinePath)
  if (command === 'candidate') {
    const candidate = collectStructure(root)
    return { status: 'candidate', baselineSha256: sha256(json(candidate)), candidate }
  }
  if (command === 'bootstrap') {
    if (fs.existsSync(filename)) fail('Bootstrap refuses to overwrite an existing baseline')
    if (
      trustedBaseline(root, base).bytes !== null ||
      (base !== 'HEAD' && trustedBaseline(root, 'HEAD').bytes !== null)
    )
      fail('Bootstrap refuses to reset a trusted baseline')
    const candidate = collectStructure(root)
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
  const current = collectStructure(root)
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
    result = runRatchet(options)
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
  process.exitCode = ['candidate', 'bootstrapped', 'pruned', 'pass'].includes(result.status) ? 0 : 1
}
