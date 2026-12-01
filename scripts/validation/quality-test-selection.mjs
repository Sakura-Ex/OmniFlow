// These contracts traverse TypeScript files at runtime, outside Vitest's import graph.
const sourceContracts = ['graph-node-types', 'port-address-dependencies']

// Only map tools with known consumers. Shared configuration and unknown
// dependencies fall back to the full test set.
const validationContracts = new Map([
  ['benchmark-compare.mjs', ['benchmark-compare']],
  ['bundle-budget.json', ['bundle-size', 'review-metrics', 'review-metrics-wiring']],
  ['bundle-size.mjs', ['bundle-size', 'review-metrics', 'review-metrics-wiring']],
  ['changed-file-check.mjs', ['changed-file-check', 'quality-gate']],
  ['diagnostic-syntax-identity.mjs', ['type-diagnostic-ratchet', 'quality-gate']],
  ['diff-budget.mjs', ['diff-budget']],
  ['i18n-scan.mjs', ['i18n-scan']],
  ['install-hooks.mjs', ['diff-budget']],
  ['review-metrics.mjs', ['review-metrics', 'review-metrics-wiring']],
  ['source-metrics.mjs', ['source-metrics', 'review-metrics', 'review-metrics-wiring']],
  [
    'structure-ratchet.mjs',
    ['structure-ratchet', 'quality-gate', 'source-metrics', 'review-metrics'],
  ],
  ['type-diagnostic-ratchet.mjs', ['type-diagnostic-ratchet', 'quality-gate']],
])
const coverageTools = new Set([
  'coverage-baseline.json',
  'coverage-backend-baseline.json',
  'coverage-gate.mjs',
  'coverage-policy.mjs',
  'format-coverage-base.mjs',
  'python-coverage.mjs',
  'python-coverage-helper.py',
])

/** Select test inputs for repository-relative Git paths. The gate handles deleted paths. */
export function selectQualityTests(paths) {
  let full = false
  const configTests = new Set()
  const sourceFiles = new Set()
  for (const file of paths) {
    if (/^(?:README[^/]*|AGENTS|docs\/.+)\.md$/.test(file)) continue
    if (['eslint.strict.config.js', 'eslint.strict-suppressions.json'].includes(file)) {
      configTests.add('tests/config/eslint-boundaries.test.ts')
      configTests.add('tests/config/quality-gate.test.ts')
      continue
    }
    if (/^tests\/(?:config|coverage-contracts)\/.+\.test\.ts$/.test(file)) {
      configTests.add(file)
      continue
    }
    if (/^(?:tests\/helpers|fixtures)\/.+\.tsx?$/.test(file)) {
      full = true
      sourceFiles.add(file)
      continue
    }
    if (
      [
        'scripts/validation/test-execution-budget.mts',
        'vitest.config.ts',
        'package.json',
        'package-lock.json',
      ].includes(file)
    ) {
      full = true
      configTests.add('tests/coverage-contracts/coverage-gate.test.ts')
      configTests.add('tests/coverage-contracts/python-coverage-gate.test.ts')
      continue
    }
    if (/^src\/.+\.tsx?$/.test(file) && !/\.d\.ts$/.test(file)) {
      sourceFiles.add(file)
      if (!/\.test\.tsx?$/.test(file)) {
        for (const suite of sourceContracts) configTests.add(`tests/config/${suite}.test.ts`)
        if (file === 'src/common/i18n/domainMessages.ts')
          configTests.add('tests/config/i18n-scan.test.ts')
      }
      continue
    }
    if (file.startsWith('scripts/validation/')) {
      const tool = file.slice('scripts/validation/'.length)
      const suites = validationContracts.get(tool)
      if (suites) {
        for (const suite of suites) configTests.add(`tests/config/${suite}.test.ts`)
        continue
      }
      if (coverageTools.has(tool)) {
        configTests.add('tests/coverage-contracts/coverage-gate.test.ts')
        configTests.add('tests/coverage-contracts/python-coverage-gate.test.ts')
        continue
      }
    }
    full = true
  }
  return { full, configTests: [...configTests].sort(), sourceFiles: [...sourceFiles].sort() }
}
