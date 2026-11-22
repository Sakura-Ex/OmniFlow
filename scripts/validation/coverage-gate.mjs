import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { testExecutionBudget } from './test-execution-budget.mts'
import { isSource, isBackendSource, layerFor, policy } from './coverage-policy.mjs'

import { measurePythonFile, pythonHelper } from './python-coverage.mjs'

export const backendBaselinePath = 'scripts/validation/coverage-backend-baseline.json'
const scopes = {
  frontend: { root: 'src', isSource, metrics: ['lines', 'statements', 'branches', 'functions'] },
  backend: { root: 'backend', isSource: isBackendSource, metrics: ['lines', 'branches'] },
}
/** Resolve coverage settings for a named scope or reject the name. */
const scopeFor = scope => scopes[scope] ?? fail(`Invalid coverage scope: ${scope}`)
/** Select the checked-in baseline for the coverage scope. */
const baselineFor = scope => (scope === 'backend' ? backendBaselinePath : baselinePath)

export const baselinePath = 'scripts/validation/coverage-baseline.json'
export const policyPath = 'scripts/validation/coverage-policy.mjs'
/** Normalize path separators for report keys. */
const slash = value => value.replaceAll('\\', '/')
/** Hash the exact bytes used as trust evidence. */
export const sha256 = value => createHash('sha256').update(value).digest('hex')
/** Stop coverage evaluation with the supplied reason. */
const fail = message => {
  throw new Error(message)
}
/** Serialize a human-readable JSON report with a final newline. */
const json = value => `${JSON.stringify(value, null, 2)}\n`
/** Query the repository that owns the baseline and source paths. */
const git = (root, args) =>
  execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
const metricNames = ['lines', 'statements', 'branches', 'functions']
/** Create zeroed totals for the requested coverage metrics. */
const empty = (names = metricNames) =>
  Object.fromEntries(names.map(name => [name, { total: 0, covered: 0 }]))
/** Return percent covered, or null for an empty denominator. */
export const percentage = metric => (metric.total ? (100 * metric.covered) / metric.total : null)
/** Attach percentages to the raw coverage counters. */
const display = metrics =>
  Object.fromEntries(
    Object.entries(metrics).map(([name, value]) => [name, { ...value, pct: percentage(value) }]),
  )
/** Accumulate covered and total counts into the target counters. */
const add = (target, source) => {
  for (const name of Object.keys(target)) {
    target[name].total += source[name].total
    target[name].covered += source[name].covered
  }
}

/** Enumerate eligible tracked and untracked sources under the scope root. */
export function sourceFiles(root, scope = 'frontend') {
  const { root: sourceRoot, isSource } = scopeFor(scope)
  return [
    ...new Set(
      git(root, [
        'ls-files',
        '-z',
        '--cached',
        '--others',
        '--exclude-standard',
        '--',
        sourceRoot,
      ]).split('\0'),
    ),
  ]
    .filter(file => isSource(file) && fs.existsSync(path.join(root, file)))
    .sort()
}

/** Count physical source lines, excluding the trailing split after a final newline. */
const sourceLineCount = source =>
  source.split('\n').length - Number(source.endsWith('\n') || !source)

/** Collect new-side line numbers from unified diff hunks. */
function diffLines(diff, scope, currentLines = 0) {
  const lines = new Set()
  for (const match of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(match[1])
    const count = match[2] === undefined ? 1 : Number(match[2])
    // A removed continuation can change its surviving Python condition.
    if (count === 0) {
      if (scope === 'backend') {
        lines.add(Math.max(1, start))
        lines.add(start + 1)
      }
      // Canonical deletion hunks still change surviving frontend control flow.
      // Bound adjacent owners to real current lines; an empty file stays empty.
      else
        for (const line of [Math.max(1, start), start + 1])
          if (line <= currentLines) lines.add(line)
    }
    for (let line = start; line < start + count; line++) lines.add(line)
  }
  return [...lines].sort((a, b) => a - b)
}

/** Compare source revisions after applying the reference formatting policy. */
function canonicalDiff(root, before, current) {
  const parent = path.join(root, 'artifacts')
  fs.mkdirSync(parent, { recursive: true })
  const directory = fs.mkdtempSync(path.join(parent, 'coverage-diff-'))
  try {
    const oldPath = path.join(directory, 'base')
    const newPath = path.join(directory, 'current')
    fs.writeFileSync(oldPath, before)
    fs.writeFileSync(newPath, current)
    const execution = spawnSync(
      'git',
      [
        'diff',
        '--no-index',
        '--no-ext-diff',
        '--no-textconv',
        '--no-renames',
        '--no-color',
        '--unified=0',
        '--',
        oldPath,
        newPath,
      ],
      { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    )
    if (execution.error || ![0, 1].includes(execution.status))
      fail(`Canonical coverage diff failed: ${execution.error?.message ?? execution.stderr}`)
    return execution.stdout
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
}

/** Attribute working-tree changes to current source lines relative to the base. */
export function changedLines(root, base, scope = 'frontend') {
  root = path.resolve(root)
  const { root: sourceRoot, isSource } = scopeFor(scope)
  const result = new Map()
  const pending = []
  // No rename detection: a moved destination is tested in full, never silently
  // assigned the old file's coverage. Deleted paths have no current executable code.
  const tracked = git(root, [
    'diff',
    '--no-renames',
    '--name-only',
    '-z',
    base,
    '--',
    sourceRoot,
  ]).split('\0')
  const untracked = git(root, [
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z',
    '--',
    sourceRoot,
  ]).split('\0')
  const baseFiles =
    scope === 'frontend'
      ? new Set(
          git(root, ['ls-tree', '-r', '--name-only', '-z', base, '--', sourceRoot]).split('\0'),
        )
      : null
  for (const file of new Set([...tracked, ...untracked].filter(isSource))) {
    if (!fs.existsSync(path.join(root, file))) {
      result.set(file, { deleted: true, lines: [] })
      continue
    }
    const current = fs.readFileSync(path.join(root, file), 'utf8')
    if (untracked.includes(file) || (baseFiles && !baseFiles.has(file))) {
      const count = scope === 'backend' ? current.split('\n').length : sourceLineCount(current)
      result.set(file, {
        deleted: false,
        lines: Array.from({ length: count }, (_, index) => index + 1),
      })
    } else if (scope === 'frontend') {
      pending.push({ file, current, before: git(root, ['show', `${base}:${file}`]) })
    } else {
      const diff = git(root, [
        'diff',
        '--no-ext-diff',
        '--no-textconv',
        '--no-renames',
        '--no-color',
        '--unified=0',
        base,
        '--',
        file,
      ])
      result.set(file, { deleted: false, lines: diffLines(diff, scope) })
    }
  }
  if (pending.length) {
    // Config-less isolated repositories retain the raw-text contract. Production
    // normalization uses the same explicit root config as the formatting baseline.
    const helper = fileURLToPath(new URL('./format-coverage-base.mjs', import.meta.url))
    const formatted = JSON.parse(
      execFileSync(process.execPath, [helper], {
        cwd: root,
        input: JSON.stringify({ root, files: pending }),
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['pipe', 'pipe', 'pipe'],
      }),
    )
    for (const [index, { file, current }] of pending.entries()) {
      const { before, comparison } = formatted[index]
      const diff =
        comparison.mode === 'prettier'
          ? canonicalDiff(root, before, current)
          : git(root, [
              'diff',
              '--no-ext-diff',
              '--no-textconv',
              '--no-renames',
              '--no-color',
              '--unified=0',
              base,
              '--',
              file,
            ])
      result.set(file, {
        deleted: false,
        lines: diffLines(
          diff,
          scope,
          comparison.mode === 'prettier' ? sourceLineCount(current) : 0,
        ),
        comparison,
      })
    }
  }
  return result
}

/** Check whether a coverage location has ordered positive line coordinates. */
function validLocation(loc) {
  return (
    loc &&
    Number.isSafeInteger(loc.start?.line) &&
    loc.start.line > 0 &&
    Number.isSafeInteger(loc.end?.line) &&
    loc.end.line >= loc.start.line &&
    Number.isSafeInteger(loc.start.column) &&
    loc.start.column >= 0 &&
    // V8/Istanbul encodes end-of-line Infinity as null in JSON.
    (loc.end.column === null || (Number.isSafeInteger(loc.end.column) && loc.end.column >= 0))
  )
}

/** Count file and changed-region coverage from an Istanbul record. */
export function measureFile(file, changed) {
  if (!file || typeof file !== 'object') fail('Missing detailed coverage record')
  const all = empty()
  const diff = empty()
  const uncovered = []
  const lineHits = new Map()
  const diffLineHits = new Map()
  /** Check whether a location overlaps any selected line or the entire file. */
  const touches = loc =>
    changed === null || [...changed].some(line => line >= loc.start.line && line <= loc.end.line)
  for (const [mapName, hitsName, metric] of [
    ['statementMap', 's', 'statements'],
    ['fnMap', 'f', 'functions'],
    ['branchMap', 'b', 'branches'],
  ]) {
    const map = file[mapName]
    const hits = file[hitsName]
    if (
      !map ||
      !hits ||
      typeof map !== 'object' ||
      typeof hits !== 'object' ||
      Object.keys(map).sort().join() !== Object.keys(hits).sort().join()
    )
      fail(`Malformed ${mapName}/${hitsName}`)
    for (const [id, entry] of Object.entries(map)) {
      const locations =
        metric === 'branches' ? entry.locations : [metric === 'functions' ? entry.loc : entry]
      const counts = metric === 'branches' ? hits[id] : [hits[id]]
      if (
        !Array.isArray(locations) ||
        !Array.isArray(counts) ||
        locations.length !== counts.length ||
        !locations.length
      )
        fail(`Malformed coverage locations: ${mapName}.${id}`)
      for (let index = 0; index < locations.length; index++) {
        // An implicit else has no source span. It is still an executable arm,
        // attributed to the owning condition rather than dropped from coverage.
        const location = locations[index]
        const implicitArm =
          metric === 'branches' &&
          location?.start &&
          location?.end &&
          Object.keys(location.start).length === 0 &&
          Object.keys(location.end).length === 0
        const loc = implicitArm ? entry.loc : location
        const count = counts[index]
        if (!validLocation(loc) || !Number.isFinite(count) || count < 0)
          fail(`Invalid coverage location/count: ${mapName}.${id}`)
        all[metric].total++
        all[metric].covered += Number(count > 0)
        // Changed branch conditions affect every arm, including arms whose source
        // location is outside the hunk. Istanbul's branch-level loc owns the choice.
        const affected =
          touches(loc) || (metric === 'branches' && validLocation(entry.loc) && touches(entry.loc))
        if (affected) {
          diff[metric].total++
          diff[metric].covered += Number(count > 0)
          if (!count) uncovered.push({ metric, id, arm: index, location: loc })
        }
        if (metric === 'statements') {
          lineHits.set(loc.start.line, Math.max(lineHits.get(loc.start.line) ?? 0, count))
          if (affected)
            diffLineHits.set(loc.start.line, Math.max(diffLineHits.get(loc.start.line) ?? 0, count))
        }
      }
    }
  }
  all.lines = { total: lineHits.size, covered: [...lineHits.values()].filter(Boolean).length }
  diff.lines = {
    total: diffLineHits.size,
    covered: [...diffLineHits.values()].filter(Boolean).length,
  }
  return { all, diff, uncovered }
}

/** Validate the baseline schema and scope-specific metric records. */
export function validateBaseline(value, scope = 'frontend') {
  const metricNames = scopeFor(scope).metrics
  if (value?.schemaVersion !== 1 || value.scope !== scope || !value.provenance)
    fail(`Invalid ${scope} coverage baseline`)
  for (const name of metricNames) {
    const metric = value.metrics?.[name]
    if (
      !Number.isSafeInteger(metric?.total) ||
      metric.total <= 0 ||
      !Number.isSafeInteger(metric.covered) ||
      metric.covered < 0 ||
      metric.covered > metric.total
    )
      fail(`Invalid baseline ${name}`)
  }
  return value
}

/** Verify baseline bytes against the expected digest and reference revision. */
export function verifyBaseline(root, base, expectedHash, scope = 'frontend') {
  const baselinePath = baselineFor(scope)
  const metricNames = scopeFor(scope).metrics
  const commit = git(root, ['rev-parse', '--verify', `${base}^{commit}`]).trim()
  const bytes = fs.readFileSync(path.join(root, baselinePath), 'utf8').replaceAll('\r\n', '\n')
  const baseline = validateBaseline(JSON.parse(bytes), scope)
  const present =
    git(root, ['ls-tree', '--name-only', commit, '--', baselinePath]).trim() === baselinePath
  if (present) {
    const trusted = validateBaseline(
      JSON.parse(git(root, ['show', `${commit}:${baselinePath}`])),
      scope,
    )
    for (const name of metricNames)
      if (percentage(baseline.metrics[name]) < percentage(trusted.metrics[name]))
        fail(`Baseline ${name} cannot decrease from trusted Git version`)
  } else if (!expectedHash || sha256(bytes) !== expectedHash)
    fail(
      'Initial coverage baseline requires its explicit SHA-256; automatic bootstrap is forbidden',
    )
  return {
    baseline,
    commit,
    sha256: sha256(bytes),
    trust: present ? 'git' : 'explicit-bootstrap-hash',
  }
}

/** Verify the policy file against the trusted reference and digest. */
export function verifyPolicy(root, base, expectedHash) {
  const commit = git(root, ['rev-parse', '--verify', `${base}^{commit}`]).trim()
  const bytes = fs.readFileSync(path.join(root, policyPath), 'utf8').replaceAll('\r\n', '\n')
  const present =
    git(root, ['ls-tree', '--name-only', commit, '--', policyPath]).trim() === policyPath
  if (present) {
    const trusted = git(root, ['show', `${commit}:${policyPath}`]).replaceAll('\r\n', '\n')
    // Protect the classifier implementation as well as numerical thresholds.
    // A policy revision requires a separately reviewed trusted base; a candidate
    // cannot authorize its own exceptions by passing a replacement hash.
    if (bytes !== trusted)
      fail(
        'Coverage policy changed from trusted Git version; policy revisions require independent review and a trusted policy base',
      )
  } else if (!expectedHash || sha256(bytes) !== expectedHash)
    fail('Initial coverage policy requires its explicit SHA-256')
  return {
    path: policyPath,
    sha256: sha256(bytes),
    trust: present ? 'git' : 'explicit-bootstrap-hash',
  }
}

/** Check configured percentage thresholds before measuring coverage. */
function validatePolicy() {
  if (
    policy.version !== 1 ||
    !Number.isFinite(policy.diffMinimum) ||
    policy.diffMinimum < 85 ||
    policy.diffMinimum > 100 ||
    policy.coreDiffMinimum !== 100 ||
    !Number.isFinite(policy.maximumOverallDrop) ||
    policy.maximumOverallDrop < 0 ||
    policy.maximumOverallDrop > 0.5 ||
    !Array.isArray(policy.presentationFiles) ||
    policy.presentationFiles.some(file => !isSource(file))
  )
    fail('Coverage policy violates hard requirements')
}

/**
 * Compare collected coverage against baseline and changed-line requirements.
 * @param root - Repository root used to resolve covered source files.
 * @param coverage - Detailed per-file coverage from Vitest or Python coverage.
 * @param changes - Current-side changed line numbers grouped by repository path.
 * @param baseline - Previously accepted aggregate and layer coverage.
 * @param options - Coverage scope and interpreter settings.
 * @param options.scope - Frontend or backend source scope.
 * @param options.python - Interpreter used to analyze backend coverage records.
 * @returns Measured coverage, uncovered changes, and any gate violations.
 * @throws Error if detailed coverage, policy, or source paths are invalid.
 */
export function evaluateCoverage(
  root,
  coverage,
  changes,
  baseline,
  { scope = 'frontend', python = 'python' } = {},
) {
  const { isSource, metrics: metricNames } = scopeFor(scope)
  /** Initialize the selected scope’s per-metric counters. */
  const empty = () => Object.fromEntries(metricNames.map(name => [name, { total: 0, covered: 0 }]))
  if (scope === 'backend') {
    if (coverage?.meta?.branch_coverage !== true || !coverage.files)
      fail('Python coverage requires detailed branch coverage')
    coverage = coverage.files
  }
  validatePolicy()
  const records = new Map()
  for (const [absolute, record] of Object.entries(coverage)) {
    const relative = slash(path.relative(root, path.resolve(root, slash(absolute))))
    if (!isSource(relative) || records.has(relative))
      fail(`Unexpected/duplicate detailed coverage path: ${absolute}`)
    records.set(relative, record)
  }
  const files = sourceFiles(root, scope)
  const overall = empty()
  const increment = empty()
  const coreIncrement = empty()
  const layers = {}
  const details = []
  const violations = []
  for (const file of files) {
    if (!records.has(file)) fail(`Source omitted from detailed coverage: ${file}`)
    const changed = new Set(changes.get(file)?.lines ?? [])
    const measured =
      scope === 'backend'
        ? measurePythonFile(records.get(file), changed, path.join(root, file), python)
        : measureFile(records.get(file), changed)
    const layer = layerFor(file)
    add(overall, measured.all)
    add(increment, measured.diff)
    layers[layer] ??= empty()
    add(layers[layer], measured.all)
    if (layer === 'core') add(coreIncrement, measured.diff)
    details.push({
      file,
      layer,
      changed: changes.has(file),
      all: display(measured.all),
      diff: display(measured.diff),
      uncovered: measured.uncovered,
      ...(scope === 'backend' ? { sourceMappingFallback: measured.fallback } : {}),
    })
  }
  for (const file of records.keys())
    if (!files.includes(file)) fail(`Coverage includes absent source: ${file}`)
  for (const [label, metrics, minimum] of [
    ['diff', increment, policy.diffMinimum],
    ['core-diff', coreIncrement, policy.coreDiffMinimum],
  ]) {
    for (const name of metricNames) {
      const pct = percentage(metrics[name])
      if (pct !== null && pct < minimum)
        violations.push({ rule: label, metric: name, actual: pct, minimum })
    }
  }
  for (const name of baseline ? metricNames : []) {
    const pct = percentage(overall[name])
    const previous = percentage(baseline.metrics[name])
    if (pct !== null && pct < previous - policy.maximumOverallDrop)
      violations.push({
        rule: 'overall-drop',
        metric: name,
        actual: pct,
        baseline: previous,
        maximumDrop: policy.maximumOverallDrop,
      })
  }
  return {
    status: violations.length ? 'fail' : 'pass',
    scope,
    unsupportedMetrics: scope === 'backend' ? ['statements', 'functions'] : [],
    policy,
    overall: display(overall),
    diff: display(increment),
    coreDiff: display(coreIncrement),
    layers: Object.fromEntries(Object.entries(layers).map(([key, value]) => [key, display(value)])),
    mutationRequired: details
      .filter(
        file =>
          file.layer === 'core' && (file.diff.lines.total > 0 || file.diff.branches.total > 0),
      )
      .map(file => file.file),
    mutationStatus:
      'Separate contract mutation evidence required; coverage does not establish mutation adequacy',
    changes: Object.fromEntries(changes),
    violations,
    files: details,
  }
}

/** Capture repository input identities for the coverage run. */
function snapshot(root) {
  const names = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
    .split('\0')
    .filter(Boolean)
    .sort()
  return Object.fromEntries(
    names.map(file => [
      file,
      fs.existsSync(path.join(root, file)) && fs.statSync(path.join(root, file)).isFile()
        ? sha256(fs.readFileSync(path.join(root, file)))
        : null,
    ]),
  )
}

/**
 * Run coverage for the selected scope and write the gate report.
 * @param options - Test run, comparison, and evidence output settings.
 * @param options.root - Repository root where tests and Git reads run.
 * @param options.base - Git reference for the trusted policy, baseline, and changed lines.
 * @param options.expectedHash - Expected SHA-256 of the trusted coverage baseline.
 * @param options.expectedPolicyHash - Expected SHA-256 of the trusted coverage policy.
 * @param options.scope - Frontend or backend source scope.
 * @param options.python - Executable used for the backend coverage run.
 * @param options.mode - Operation selected by the CLI, including the normal gate check.
 * @param options.output - Evidence directory under the repository's artifacts directory.
 * @returns Scope-specific coverage results and gate status.
 * @throws Error when prerequisites, evidence, or trusted inputs cannot be validated.
 */
export function runCoverageGate({
  root = process.cwd(),
  base = process.env.COVERAGE_BASE_REF || 'HEAD',
  expectedHash,
  expectedPolicyHash,
  scope = 'frontend',
  python = 'python',
  mode = 'gate',
  output = scope === 'backend'
    ? 'artifacts/coverage-gate/backend-latest'
    : 'artifacts/coverage-gate/latest',
} = {}) {
  root = path.resolve(root)
  output = path.resolve(root, output)
  const artifactRoot = path.join(root, 'artifacts') + path.sep
  if (!output.startsWith(artifactRoot)) fail('Coverage evidence output must be inside artifacts/')
  fs.mkdirSync(output, { recursive: true })
  const reportPath = path.join(output, 'summary.json')
  // Invalidate prior success before any validation or subprocess can fail.
  fs.writeFileSync(reportPath, json({ status: 'running', scope }))
  fs.rmSync(path.join(output, 'baseline-candidate.json'), { force: true })
  const coverageDirectory = path.join(output, 'coverage')
  // Evidence from any previous attempt must not survive even a trust failure.
  fs.rmSync(coverageDirectory, { recursive: true, force: true })
  fs.mkdirSync(coverageDirectory, { recursive: true })
  fs.rmSync(path.join(output, 'execution.json'), { force: true })
  fs.writeFileSync(path.join(output, 'coverage.log'), '')
  let result
  try {
    scopeFor(scope)
    if (!['gate', 'measure'].includes(mode) || (mode === 'measure' && scope !== 'backend'))
      fail('Measurement mode is only supported for backend baseline review')
    const trust =
      mode === 'gate'
        ? verifyBaseline(root, base, expectedHash, scope)
        : { commit: git(root, ['rev-parse', '--verify', `${base}^{commit}`]).trim() }
    const policyTrust = verifyPolicy(root, base, expectedPolicyHash)
    const before = snapshot(root)
    const executionBudget = testExecutionBudget()
    let args = [
      path.join(root, 'node_modules/vitest/vitest.mjs'),
      'run',
      '--coverage',
      '--coverage.reporter=json',
      '--coverage.reporter=json-summary',
      `--coverage.reportsDirectory=${coverageDirectory}`,
      '--reporter=default',
      '--reporter=json',
      `--outputFile.json=${path.join(coverageDirectory, 'tests.json')}`,
    ]
    const command = scope === 'backend' ? python : process.execPath
    if (scope === 'backend')
      args = [
        '-I',
        '-m',
        'pytest',
        '--cov',
        '--cov-branch',
        `--cov-report=json:${path.join(coverageDirectory, 'coverage.json')}`,
        `--cov-report=xml:${path.join(coverageDirectory, 'coverage.xml')}`,
        `--cov-report=html:${path.join(coverageDirectory, 'html')}`,
        `--junitxml=${path.join(coverageDirectory, 'tests.xml')}`,
      ]
    const log = fs.openSync(path.join(output, 'coverage.log'), 'w')
    let execution
    try {
      execution = spawnSync(command, args, {
        cwd: root,
        env: { ...process.env, COVERAGE_FILE: path.join(coverageDirectory, '.coverage') },
        stdio: ['ignore', log, log],
      })
    } finally {
      fs.closeSync(log)
    }
    fs.writeFileSync(
      path.join(output, 'execution.json'),
      json({
        command: [command, ...args],
        executionBudget,
        status: execution.status,
        signal: execution.signal,
        error: execution.error?.message,
      }),
    )
    if (execution.error || execution.status !== 0)
      fail(`Coverage test process failed: ${execution.error?.message ?? execution.status}`)
    const after = snapshot(root)
    if (JSON.stringify(before) !== JSON.stringify(after))
      fail('Repository inputs changed during coverage; rerun on stable inputs')
    const testPath = path.join(coverageDirectory, scope === 'backend' ? 'tests.xml' : 'tests.json')
    let testsPassed
    let testEvidence
    if (scope === 'backend') {
      testEvidence = pythonHelper(python, { mode: 'evidence', junit: testPath })
      testsPassed = testEvidence.tests - testEvidence.skipped
      if (testsPassed < 1 || testEvidence.failures || testEvidence.errors)
        fail('Missing/failed test execution evidence')
    } else {
      testEvidence = JSON.parse(fs.readFileSync(testPath, 'utf8'))
      testsPassed = testEvidence.numPassedTests
      if (
        testEvidence.success !== true ||
        !Number.isSafeInteger(testsPassed) ||
        testsPassed < 1 ||
        testEvidence.numFailedTests !== 0
      )
        fail('Missing/failed test execution evidence')
    }
    const detailed = fs.readFileSync(
      path.join(coverageDirectory, scope === 'backend' ? 'coverage.json' : 'coverage-final.json'),
      'utf8',
    )
    result = {
      ...evaluateCoverage(
        root,
        JSON.parse(detailed),
        changedLines(root, trust.commit, scope),
        trust.baseline,
        { scope, python },
      ),
      base: trust.commit,
      baseline:
        mode === 'gate'
          ? { path: baselineFor(scope), sha256: trust.sha256, trust: trust.trust }
          : null,
      policyTrust,
      executionBudget,
      inputs: before,
      inputsSha256: sha256(json(before)),
      commit: git(root, ['rev-parse', 'HEAD']).trim(),
      coverageSha256: sha256(detailed),
      testsPassed,
      testsEvidenceSha256: sha256(fs.readFileSync(testPath)),
      ...(scope === 'backend' ? { testEvidence } : {}),
    }
    if (JSON.stringify(before) !== JSON.stringify(snapshot(root)))
      fail('Repository inputs changed during coverage; rerun on stable inputs')
    if (mode === 'measure') {
      result.status = 'measurement-only'
      const candidate = {
        schemaVersion: 1,
        scope,
        metrics: Object.fromEntries(
          Object.entries(result.overall).map(([name, { total, covered }]) => [
            name,
            { total, covered },
          ]),
        ),
        provenance: {
          base: trust.commit,
          coverageSha256: result.coverageSha256,
          testsEvidenceSha256: result.testsEvidenceSha256,
          inputsSha256: sha256(json(before)),
          testsPassed,
          versions: testEvidence.versions,
        },
      }
      const bytes = json(candidate)
      fs.writeFileSync(path.join(output, 'baseline-candidate.json'), bytes)
      result.candidateSha256 = sha256(bytes)
    }
  } catch (error) {
    result = {
      status: 'tool-error',
      scope,
      error: error instanceof Error ? error.message : String(error),
    }
  }
  result.createdAt = new Date().toISOString()
  fs.writeFileSync(reportPath, json(result))
  return result
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = {}
    const args = process.argv.slice(2)
    for (let index = 0; index < args.length; index += 2) {
      const names = {
        '--mode': 'mode',
        '--scope': 'scope',
        '--python': 'python',
        '--base': 'base',
        '--expected-baseline-sha256': 'expectedHash',
        '--expected-policy-sha256': 'expectedPolicyHash',
        '--output': 'output',
      }
      if (!names[args[index]] || !args[index + 1]) fail(`Invalid option: ${args[index]}`)
      options[names[args[index]]] = args[index + 1]
    }
    const result = runCoverageGate(options)
    process.stdout.write(
      json({
        status: result.status,
        violations: result.violations,
        error: result.error,
        output:
          options.output ??
          (options.scope === 'backend'
            ? 'artifacts/coverage-gate/backend-latest'
            : 'artifacts/coverage-gate/latest'),
      }),
    )
    process.exitCode = result.status === 'pass' ? 0 : 1
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  }
}
