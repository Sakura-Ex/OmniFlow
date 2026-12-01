import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { diagnosticSyntaxIdentity } from './diagnostic-syntax-identity.mjs'

export const baselinePath = 'scripts/validation/type-diagnostic-baseline.json'
const configPath = 'tsconfig.audit.json'
const schemaVersion = 1
const fingerprintVersion = 3
/** Hash exact configuration or baseline contents. */
export const sha256 = value => createHash('sha256').update(value).digest('hex')
/** Normalize path separators for stable identities. */
const slash = value => value.replaceAll('\\', '/')
/** Sort identity strings independent of locale. */
const sorted = values => [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
/** Serialize the baseline with a final newline. */
const json = value => `${JSON.stringify(value, null, 2)}\n`
/** Reject invalid diagnostic evidence. */
const fail = message => {
  throw new Error(message)
}

/** Normalize paths in diagnostic message data relative to the checkout. */
function normalize(value, root) {
  if (typeof value === 'string') {
    const text = slash(value)
    const directory = slash(root)
    if (!directory) return text
    return text === directory ? '<root>' : text.replaceAll(`${directory}/`, '<root>/')
  }
  if (Array.isArray(value)) return value.map(item => normalize(item, root))
  if (value && typeof value === 'object')
    return Object.fromEntries(
      sorted(Object.keys(value)).map(key => [key, normalize(value[key], root)]),
    )
  return value
}

/** Build a repeatable identity for one compiler finding. */
export function fingerprintDiagnostic(diagnostic, root) {
  const identity = {
    tool: 'typescript',
    code: diagnostic.code,
    file: diagnostic.file ? slash(path.relative(root, diagnostic.file.fileName)) : '<project>',
    category: ts.DiagnosticCategory[diagnostic.category],
    message: normalize(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'), root),
    ...diagnosticSyntaxIdentity(diagnostic),
  }
  return { fingerprint: sha256(JSON.stringify(identity)), ...identity }
}

/** Resolve and validate the compiler configuration. */
function readAuditConfig(root) {
  const configFiles = new Map()
  const host = {
    ...ts.sys,
    /** Record configuration bytes read by the compiler host. */
    readFile(file) {
      const contents = ts.sys.readFile(file)
      if (contents !== undefined)
        configFiles.set(slash(path.relative(root, file)), sha256(contents.replaceAll('\r\n', '\n')))
      return contents
    },
  }
  const filename = path.join(root, configPath)
  const config = ts.readConfigFile(filename, host.readFile)
  if (config.error) fail(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'))
  const parsed = ts.parseJsonConfigFileContent(config.config, host, root, undefined, filename)
  if (parsed.errors.length)
    fail(
      ts.formatDiagnosticsWithColorAndContext(parsed.errors, {
        /** Retain the spelling supplied by the diagnostic formatter. */
        getCanonicalFileName: name => name,
        /** Resolve formatted diagnostics relative to the audited checkout. */
        getCurrentDirectory: () => root,
        /** Use LF consistently when rendering diagnostic text. */
        getNewLine: () => '\n',
      }),
    )
  if (parsed.options.strict !== true || parsed.options.noUncheckedIndexedAccess !== true)
    fail('Audit configuration must enable strict and noUncheckedIndexedAccess')
  return {
    parsed,
    metadata: {
      tool: 'typescript',
      version: ts.version,
      config: configPath,
      configHash: sha256(
        JSON.stringify(
          normalize({ options: parsed.options, files: Object.fromEntries(configFiles) }, root),
        ),
      ),
      fingerprintVersion,
    },
  }
}

/** Run the configured TypeScript checks and group diagnostic fingerprints. */
function compileDiagnostics(root, { parsed, metadata }) {
  const program = ts.createProgram({
    rootNames: parsed.fileNames,
    options: parsed.options,
    projectReferences: parsed.projectReferences,
  })
  const infrastructure = [
    ...program.getOptionsDiagnostics(),
    ...program.getGlobalDiagnostics(),
    ...program.getConfigFileParsingDiagnostics(),
  ]
  if (infrastructure.length)
    fail(ts.flattenDiagnosticMessageText(infrastructure[0].messageText, '\n'))
  const findings = [...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()]
  const entries = new Map()
  for (const diagnostic of findings) {
    const entry = fingerprintDiagnostic(diagnostic, root)
    const prior = entries.get(entry.fingerprint)
    entries.set(entry.fingerprint, { ...entry, count: (prior?.count ?? 0) + 1 })
  }
  return {
    schemaVersion,
    metadata,
    total: findings.length,
    diagnostics: sorted(entries.keys()).map(key => entries.get(key)),
  }
}

/** Collect the audit configuration and its current compiler diagnostics. */
export function collectDiagnostics(root) {
  return compileDiagnostics(root, readAuditConfig(root))
}

/** Validate the diagnostic baseline and fingerprint counts. */
export function validateBaseline(value) {
  if (
    !value ||
    value.schemaVersion !== schemaVersion ||
    !value.metadata ||
    value.metadata.tool !== 'typescript' ||
    typeof value.metadata.version !== 'string' ||
    value.metadata.config !== configPath ||
    !/^[a-f0-9]{64}$/.test(value.metadata.configHash) ||
    value.metadata.fingerprintVersion !== fingerprintVersion ||
    !Number.isSafeInteger(value.total) ||
    value.total < 0 ||
    !Array.isArray(value.diagnostics)
  )
    fail('Malformed or incompatible baseline')
  /** Reject fields outside the allowed baseline schema. */
  const hasOnlyKeys = (object, keys) => Object.keys(object).every(key => keys.includes(key))
  if (
    !hasOnlyKeys(value, ['schemaVersion', 'metadata', 'total', 'diagnostics']) ||
    !hasOnlyKeys(value.metadata, ['tool', 'version', 'config', 'configHash', 'fingerprintVersion'])
  )
    fail('Unknown baseline fields')
  const seen = new Set()
  let total = 0
  for (const entry of value.diagnostics) {
    if (
      !entry ||
      !Number.isSafeInteger(entry.count) ||
      entry.count < 1 ||
      entry.tool !== 'typescript' ||
      !Number.isSafeInteger(entry.code) ||
      !['file', 'category', 'message', 'context', 'span'].every(
        key => typeof entry[key] === 'string',
      ) ||
      !Array.isArray(entry.scope) ||
      !entry.scope.every(item => typeof item === 'string')
    )
      fail('Malformed baseline diagnostic')
    if (
      !hasOnlyKeys(entry, [
        'fingerprint',
        'tool',
        'code',
        'file',
        'category',
        'message',
        'context',
        'scope',
        'span',
        'count',
      ])
    )
      fail('Unknown baseline diagnostic fields')
    const { tool, code, file, category, message, context, scope, span } = entry
    if (
      entry.fingerprint !==
        sha256(JSON.stringify({ tool, code, file, category, message, context, scope, span })) ||
      seen.has(entry.fingerprint)
    )
      fail('Malformed or duplicate baseline fingerprint')
    seen.add(entry.fingerprint)
    total += entry.count
  }
  if (total !== value.total)
    fail('Incomplete baseline: total does not match diagnostic multiplicities')
  return value
}

// One verified transition for the checkout-root normalization fix. Keep Git
// trust strictly monotonic; remove this bridge once supported trusted refs have
// acquired the portable hash through a genuine diagnostic prune (docs/testing.md).
const legacyConfigHash = '05acd280a68af100dbc443245b1b633c365fb24f0abf15bae023129724b4fb7c'
const portableConfigHash = 'bfdd43b704182a229586121f6b2d8e1c4e277b9137800aa2c21e7662b5f0345f'

/** Require matching configuration metadata or the reviewed portable transition. */
function verifyMetadata(baseline, current) {
  const previousMetadata = { ...baseline }
  if (
    previousMetadata.version === '6.0.3' &&
    previousMetadata.configHash === legacyConfigHash &&
    current.configHash === portableConfigHash
  )
    previousMetadata.configHash = portableConfigHash
  if (JSON.stringify(normalize(previousMetadata, '')) !== JSON.stringify(normalize(current, '')))
    fail('Tool/configuration metadata changed; baseline requires explicit review')
}

/** Find fingerprints with new or increased multiplicities. */
function addedDiagnostics(baseline, current) {
  const previous = new Map(baseline.diagnostics.map(entry => [entry.fingerprint, entry.count]))
  return current.diagnostics.flatMap(entry => {
    const added = entry.count - (previous.get(entry.fingerprint) ?? 0)
    return added > 0 ? [{ ...entry, count: added }] : []
  })
}

/** Compare fingerprint multiplicities and configuration metadata. */
export function compareDiagnostics(baseline, current) {
  validateBaseline(baseline)
  validateBaseline(current)
  verifyMetadata(baseline.metadata, current.metadata)
  return addedDiagnostics(baseline, current)
}

/** Read trusted objects from the selected checkout. */
function git(root, args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

// Reviewed identity-only relabeling of the same 923 diagnostic instances. Hash
// canonical LF text only: JSON reserialization, metadata edits and other v2
// baselines are not migrations. Remove when supported trusted refs contain v3
// (docs/testing.md); no historical fingerprint calculator is retained.
const migrationOldSha256 = 'a0c671e1de0f2999af4102d52eb40e90e3975b68676dd7e98dfa736c8b1feef9'
const migrationNewSha256 = '2b434d8f308a1846664564eb4ccf8d27b23b4249ac68af687444558e1b70ba32'

/** Validate the submitted baseline against its trusted Git revision. */
export function verifyTrust(root, base, bytes, expectedHash) {
  const submitted = validateBaseline(JSON.parse(bytes))
  return verifyTrustedBaseline(root, base, bytes, submitted, expectedHash)
}

/** Resolve Git trust for a submitted baseline whose schema has been validated. */
function verifyTrustedBaseline(root, base, bytes, submitted, expectedHash) {
  const commit = git(root, ['rev-parse', '--verify', '--end-of-options', `${base}^{commit}`]).trim()
  const present =
    git(root, ['ls-tree', '--name-only', commit, '--', baselinePath]).trim() === baselinePath
  const hash = sha256(bytes)
  let baselineChange = { status: 'unchanged', removedDiagnosticCount: 0 }
  if (present) {
    const trusted = git(root, ['show', `${commit}:${baselinePath}`])
    // Git checkout may change LF to CRLF; compare canonical text bytes.
    const canonicalTrusted = trusted.replaceAll('\r\n', '\n')
    const canonicalSubmitted = bytes.replaceAll('\r\n', '\n')
    if (canonicalSubmitted !== canonicalTrusted) {
      const previousValue = JSON.parse(trusted)
      if (previousValue?.metadata?.fingerprintVersion === 2) {
        if (
          sha256(canonicalTrusted) !== migrationOldSha256 ||
          sha256(canonicalSubmitted) !== migrationNewSha256
        ) {
          fail(
            `Unapproved v2 baseline identity transition relative to trusted commit ${commit}; only the reviewed canonical v2/v3 hash pair is allowed`,
          )
        }
        baselineChange = { status: 'fingerprint-migration', removedDiagnosticCount: 0 }
      } else {
        const previous = validateBaseline(previousValue)
        if (submitted.total < previous.total) verifyMetadata(previous.metadata, submitted.metadata)
        if (submitted.total >= previous.total || addedDiagnostics(previous, submitted).length)
          fail(
            `Baseline changed relative to trusted commit ${commit}; only strict monotonic pruning is allowed`,
          )
        baselineChange = {
          status: 'monotonic-prune',
          removedDiagnosticCount: previous.total - submitted.total,
        }
      }
    }
  } else if (!expectedHash || expectedHash !== hash) {
    fail(
      `Baseline absent at trusted commit ${commit}; initial bootstrap check requires explicit --expected-baseline-sha256 ${hash}`,
    )
  }
  return {
    commit,
    baselineSha256: hash,
    trust: present ? 'git' : 'explicit-bootstrap-hash',
    baselineChange,
  }
}

/**
 * Check current TypeScript diagnostics against the accepted baseline or update that baseline.
 * @param options - Repository and operation settings.
 * @param options.root - Repository root containing TypeScript configuration and the baseline.
 * @param options.command - Check, bootstrap, or prune.
 * @param options.base - Git reference for the trusted diagnostic baseline.
 * @param options.expectedHash - Expected SHA-256 of the trusted diagnostic baseline.
 * @returns The operation status with its baseline hash or diagnostic evidence.
 * @throws Error if the baseline cannot be validated or the requested operation is invalid.
 */
export function runRatchet({
  root = process.cwd(),
  command = 'check',
  base = 'HEAD',
  expectedHash,
} = {}) {
  root = path.resolve(root)
  const filename = path.join(root, baselinePath)
  if (command === 'bootstrap') {
    if (fs.existsSync(filename)) fail('Bootstrap refuses to overwrite an existing baseline')
    const baseline = collectDiagnostics(root)
    const bytes = json(baseline)
    fs.mkdirSync(path.dirname(filename), { recursive: true })
    fs.writeFileSync(filename, bytes, { flag: 'wx' })
    return {
      status: 'bootstrapped',
      baseline: baselinePath,
      baselineSha256: sha256(bytes),
      total: baseline.total,
    }
  }
  if (!['check', 'prune'].includes(command)) fail(`Unknown command: ${command}`)
  const bytes = fs.readFileSync(filename, 'utf8')
  const baseline = validateBaseline(JSON.parse(bytes))
  const trust = verifyTrustedBaseline(root, base, bytes, baseline, expectedHash)
  if (command === 'prune') {
    if (trust.trust !== 'git')
      fail('Prune requires a baseline already present in the trusted Git commit')
    if (trust.baselineChange.status === 'fingerprint-migration')
      fail(
        'Prune requires a trusted Git commit containing the v3 baseline; identity migration is check-only',
      )
  }
  const config = readAuditConfig(root)
  verifyMetadata(baseline.metadata, config.metadata)
  const current = validateBaseline(compileDiagnostics(root, config))
  const added = addedDiagnostics(baseline, current)
  if (command === 'prune') {
    if (added.length)
      fail(
        'Prune refused: current diagnostics contain new fingerprints or increased multiplicities',
      )
    if (current.total >= baseline.total)
      fail('Prune requires a strict reduction in diagnostic multiplicities')
    const updatedBytes = json(current)
    fs.writeFileSync(filename, updatedBytes)
    return {
      status: 'pruned',
      ...trust,
      previousBaselineSha256: trust.baselineSha256,
      baselineSha256: sha256(updatedBytes),
      previousTotal: baseline.total,
      currentTotal: current.total,
      removedDiagnosticCount: baseline.total - current.total,
    }
  }
  const changedFiles = sorted(
    new Set(
      [
        ...git(root, ['diff', '--name-only', '-z', trust.commit, '--']).split('\0'),
        ...git(root, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0'),
      ].filter(Boolean),
    ),
  )
  const changed = new Set(changedFiles)
  const newDiagnostics = added.map(entry => ({
    ...entry,
    fileChanged: changed.has(entry.file),
  }))
  return {
    status: newDiagnostics.length ? 'regression' : 'pass',
    ...trust,
    metadata: current.metadata,
    changedFiles,
    baselineTotal: baseline.total,
    currentTotal: current.total,
    newDiagnosticCount: newDiagnostics.reduce((sum, entry) => sum + entry.count, 0),
    newDiagnostics,
    diagnostics: current.diagnostics,
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let reportPath
  let result
  try {
    const [command = 'check', ...args] = process.argv.slice(2)
    const options = { command }
    for (let index = 0; index < args.length; index += 2) {
      const flag = args[index]
      const value = args[index + 1]
      if (!value || !['--base', '--expected-baseline-sha256', '--report'].includes(flag))
        fail(`Invalid option: ${flag}`)
      if (flag === '--report') {
        if (path.resolve(value).toLowerCase() === path.resolve(baselinePath).toLowerCase())
          fail('Report path cannot overwrite the baseline')
        reportPath = value
      } else options[flag === '--base' ? 'base' : 'expectedHash'] = value
    }
    result = runRatchet(options)
  } catch (error) {
    result = { status: 'tool-error', error: error instanceof Error ? error.message : String(error) }
  }
  if (reportPath) {
    try {
      fs.mkdirSync(path.dirname(reportPath), { recursive: true })
      fs.writeFileSync(reportPath, json(result))
    } catch (error) {
      result = {
        status: 'tool-error',
        error: `Could not write report: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
  }
  process.stdout.write(json(result))
  process.exitCode = ['pass', 'bootstrapped', 'pruned'].includes(result.status) ? 0 : 1
}
