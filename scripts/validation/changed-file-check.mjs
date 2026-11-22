import { execFileSync, spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** Run Git in the checkout whose changes are being selected. */
const git = (root, args) =>
  execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
    .split('\0')
    .filter(Boolean)

const sourcePattern = {
  frontend: /^src\/.*\.tsx?$/,
  backend: /^backend\/.*\.py$/,
}
const configPattern = {
  frontend: /^(?:eslint(?:\.audit)?\.config\.js|tsconfig[^/]*\.json|package[^/]*\.json)$/,
  backend: /^(?:pyproject\.toml|backend\/requirements[^/]*\.txt)$/,
}

/** Select current files, treating config changes (including deletions) as full checks. */
export function selectChangedFiles(root, scope, base = process.env.QUALITY_BASE_REF || 'HEAD') {
  if (!sourcePattern[scope]) throw new Error(`Invalid scope: ${scope}`)
  const commit = git(root, [
    'rev-parse',
    '--verify',
    '--end-of-options',
    `${base}^{commit}`,
  ])[0].trim()
  // Keep deleted paths here so removing a tool configuration still triggers a full check.
  // Disabling rename detection makes the destination a newly checked file.
  const changed = [
    ...new Set([
      ...git(root, ['diff', '--name-only', '-z', '--no-renames', commit, '--']),
      ...git(root, ['ls-files', '--others', '--exclude-standard', '-z']),
    ]),
  ]
  const full = changed.some(file => configPattern[scope].test(file))
  const files = changed
    .filter(
      file =>
        sourcePattern[scope].test(file) &&
        statSync(path.join(root, file), { throwIfNoEntry: false })?.isFile(),
    )
    .sort()
  return { full, files }
}

/** Build the scoped lint or mypy invocation for the selected paths. */
export function checkCommand(root, scope, selection, python = 'python') {
  const targets = selection.full ? [scope === 'frontend' ? 'src' : 'backend'] : selection.files
  if (scope === 'frontend') {
    return {
      command: process.execPath,
      args: [
        path.join(root, 'node_modules/eslint/bin/eslint.js'),
        '--config',
        'eslint.audit.config.js',
        ...targets,
      ],
    }
  }
  if (scope !== 'backend') throw new Error(`Invalid scope: ${scope}`)
  return {
    command: python,
    // Imported modules still provide types, but diagnostics belong to explicit targets.
    args: [
      '-I',
      '-m',
      'mypy',
      '--config-file',
      'pyproject.toml',
      ...(selection.full ? [] : ['--follow-imports=silent']),
      ...targets,
    ],
  }
}

/**
 * Execute the changed-file check when the selection has targets.
 * @param options - Repository and checker settings.
 * @param options.root - Repository root for resolving changed paths.
 * @param options.scope - Checker scope used to select paths and the command.
 * @param options.base - Git reference used as the comparison base.
 * @param options.python - Executable used for Python checks.
 * @returns The checker's exit status, or zero when there are no targets.
 * @throws Error if the checker cannot start or is terminated by a signal.
 */
export function runChangedFileCheck({ root = process.cwd(), scope, base, python = 'python' }) {
  const selection = selectChangedFiles(root, scope, base)
  if (!selection.full && selection.files.length === 0) {
    console.log(`Changed-file ${scope}: skip (no matching files).`)
    return 0
  }
  console.log(
    `Changed-file ${scope}: ${selection.full ? 'full scope (configuration changed)' : `${selection.files.length} file(s)`}.`,
  )
  const { command, args } = checkCommand(root, scope, selection, python)
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', shell: false })
  if (result.error) throw result.error
  if (result.signal) throw new Error(`${scope} check terminated by ${result.signal}`)
  return result.status ?? 1
}

/** Parse CLI options and propagate the child check’s exit status. */
function main() {
  const options = {}
  for (let index = 2; index < process.argv.length; index += 2) {
    const flag = process.argv[index]
    const value = process.argv[index + 1]
    if (!['--scope', '--base', '--python'].includes(flag) || !value || value.startsWith('--')) {
      throw new Error(
        'Usage: node scripts/validation/changed-file-check.mjs --scope frontend|backend [--base ref] [--python path]',
      )
    }
    options[flag.slice(2)] = value
  }
  return runChangedFileCheck(options)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
