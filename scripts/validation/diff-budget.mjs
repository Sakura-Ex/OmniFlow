import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/** Identify CLI usage failures separately from budget failures. */
class UsageError extends Error {}
/** Run Git and validate its exit code against the caller’s allowed codes. */
function git(args, input, allowed = [0]) {
  const result = spawnSync('git', args, {
    cwd: process.cwd(),
    encoding: 'utf8',
    input,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  })
  if (result.error) throw result.error
  if (!allowed.includes(result.status)) {
    throw new Error(
      `git ${args[0]} failed (${result.status ?? result.signal}): ${result.stderr.trim()}`,
    )
  }
  return result
}
/** Resolve an argument to a verified commit identity. */
function resolveCommit(ref) {
  const result = git(
    ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`],
    undefined,
    [0, 1],
  )
  if (result.status === 1) throw new UsageError(`Commit does not exist: ${ref}`)
  return result.stdout.trim()
}
/** Parse supported command-line option pairs. */
function options(args) {
  const result = {}
  for (let i = 0; i < args.length; i++) {
    const key = args[i]
    if (
      !['--staged', '--commit', '--range', '--message-file', '--output'].includes(key) ||
      key in result
    ) {
      throw new UsageError(`Unknown or repeated option: ${key}`)
    }
    if (key === '--staged') result[key] = true
    else {
      const value = args[++i]
      if (!value || value.startsWith('--')) throw new UsageError(`Missing value for ${key}`)
      result[key] = value
    }
  }
  if (
    ['--staged', '--commit', '--range'].filter(key => key in result).length !== 1 ||
    ('--message-file' in result && !result['--staged'])
  ) {
    throw new UsageError(
      'Use --staged [--message-file file], --commit sha or --range base..head; optional --output file.json',
    )
  }
  return result
}
/** Identify generated or fixture paths excluded from size accounting. */
const excluded = file =>
  /^(?:package-lock\.json$|fixtures\/|artifacts\/|dist\/|docs\/validation\/)/.test(file) ||
  file.split('/').slice(0, -1).includes('__snapshots__')
/** Recognize documentation paths eligible for the documentation budget. */
const documentation = file => /^(?:docs\/|README[^/]*$|AGENTS\.md$)/.test(file)

const diffOptions = ['--numstat', '-z', '--find-renames', '--no-ext-diff', '--no-textconv']
const trailerFormat = '%(trailers:only,unfold)'

/** Parse NUL-separated change counts up to the next empty field or end of output. */
function readNumstat(fields, start) {
  const files = []
  let next = start
  while (fields[next]) {
    const record = fields[next++].replace(/^\n/, '')
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(record)
    if (!match) throw new Error('Malformed Git numstat record')
    const [, added, deleted, file] = match
    // With -z a rename has an empty path followed by two separate NUL fields.
    const paths = file ? [file] : [fields[next++], fields[next++]]
    if (paths.some(value => !value)) throw new Error('Incomplete Git rename record')
    if (added === '-' || deleted === '-' || paths.every(excluded)) continue
    files.push({ paths, added: Number(added), deleted: Number(deleted) })
  }
  return { files, next }
}

/** Read the net diff of two trees or the staged diff. */
function numstat(args) {
  return readNumstat(git(['diff', ...diffOptions, ...args]).stdout.split('\0'), 0).files
}

/** Extract budget approval from trailers parsed by Git. */
function approval(trailers) {
  const values = {}
  for (const line of trailers.split('\n')) {
    const match = /^(Large-Commit-Reason|Large-Commit-Approved-By):\s*(.*)$/i.exec(line)
    if (match) values[match[1].toLowerCase()] = match[2].trim()
  }
  return {
    reason: values['large-commit-reason'] || '',
    approvedBy: values['large-commit-approved-by'] || '',
  }
}
/** Compare the selected change statistics against the applicable budget. */
function check(kind, ref, files, parsedTrailers) {
  const docsOnly = files.length > 0 && files.every(file => file.paths.every(documentation))
  const limit = kind === 'range' ? (docsOnly ? 1200 : 1500) : 500
  const lines = files.reduce((total, file) => total + file.added + file.deleted, 0)
  const over = lines > limit || (kind !== 'range' && files.length > 12)
  const trailers = approval(parsedTrailers)
  const waived = over && Boolean(trailers.reason && trailers.approvedBy)
  const status = over ? (waived ? 'warning' : 'fail') : 'pass'
  console.log(
    `${status.toUpperCase()} ${kind} ${ref}: ${lines}/${limit} lines, ${files.length}${kind === 'range' ? '' : '/12'} files`,
  )
  if (over) {
    for (const file of files)
      console.log(
        `  +${file.added} -${file.deleted} ${file.paths.map(value => JSON.stringify(value)).join(' -> ')}`,
      )
    if (waived)
      console.warn(
        `WARNING: trailer exception (not identity verification): ${JSON.stringify(trailers)}`,
      )
    else
      console.error(
        'Budget exceeded; both nonempty Large-Commit-Reason and Large-Commit-Approved-By trailers are required for an exception.',
      )
  }
  return { kind, ref, status, lines, limit, fileCount: files.length, docsOnly, trailers, files }
}
/** Read commit identities, parsed trailers and first-parent change counts in one Git walk. */
function commitChanges(revision, walkOption) {
  const fields = git([
    'log',
    walkOption,
    `--format=%x00%H%x00${trailerFormat}`,
    '--no-notes',
    '--no-show-signature',
    '--root',
    '--diff-merges=first-parent',
    ...diffOptions,
    revision,
  ]).stdout.split('\0')
  const commits = []
  // The leading empty field marks each commit header. Rename paths stay inside their numstat record.
  let next = 0
  while (next < fields.length - 1) {
    if (fields[next] !== '') throw new Error('Malformed Git log record')
    const ref = fields[next + 1]
    const trailers = fields[next + 2]
    const changes = readNumstat(fields, next + 3)
    commits.push({ ref, trailers, files: changes.files })
    next = changes.next
  }
  return commits
}

/** Fall back to bounded per-commit reads when the whole range exceeds the Git buffer. */
function rangeChanges(revision) {
  try {
    return commitChanges(revision, '--reverse')
  } catch (error) {
    if (error.code !== 'ENOBUFS') throw error
    const refs = git(['rev-list', '--reverse', revision]).stdout.trim().split('\n').filter(Boolean)
    return refs.flatMap(ref => commitChanges(ref, '--no-walk'))
  }
}

/** Evaluate the per-commit budget for a commit in the walk. */
function commitCheck({ ref, files, trailers }) {
  return check('commit', ref, files, trailers)
}
let output
/** Write the budget report when an output path was supplied. */
function save(report) {
  if (!output) return
  mkdirSync(path.dirname(output), { recursive: true })
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n')
}
try {
  const opts = options(process.argv.slice(2))
  if (opts['--output']) {
    const candidate = path.resolve(opts['--output'])
    if (git(['check-ignore', '--quiet', '--', candidate], undefined, [0, 1]).status !== 0) {
      throw new UsageError(
        'JSON output must be Git-ignored in this repository (for example artifacts/diff-budget.json)',
      )
    }
    output = candidate
  }
  const head = resolveCommit('HEAD')
  let checks
  if (opts['--staged']) {
    const files = numstat(['--cached', head])
    const trailers = opts['--message-file']
      ? git(
          ['interpret-trailers', '--parse', '--unfold'],
          readFileSync(opts['--message-file'], 'utf8'),
        ).stdout
      : ''
    checks = [check('staged', head, files, trailers)]
  } else if (opts['--commit']) {
    const ref = opts['--commit'] === 'HEAD' ? head : resolveCommit(opts['--commit'])
    checks = commitChanges(ref, '--no-walk').map(commitCheck)
  } else {
    const range = /^([^.].*?)\.\.([^.].*)$/.exec(opts['--range'])
    if (!range || range[1].includes('..') || range[2].includes('..'))
      throw new UsageError('Expected base..head with both endpoints')
    const base = range[1] === 'HEAD' ? head : resolveCommit(range[1])
    const end = range[2] === 'HEAD' ? head : resolveCommit(range[2])
    const ref = `${base}..${end}`
    const commits = rangeChanges(ref)
    checks = commits.map(commitCheck)
    // Only the range endpoint can justify the net range budget, never an intermediate commit.
    const trailers =
      commits.find(commit => commit.ref === end)?.trailers ??
      git(['show', '-s', '--no-notes', '--no-show-signature', `--format=${trailerFormat}`, end])
        .stdout
    checks.push(check('range', ref, numstat([base, end]), trailers))
  }
  const status = checks.some(item => item.status === 'fail') ? 'fail' : 'pass'
  save({ status, head, checks })
  process.exitCode = status === 'pass' ? 0 : 1
} catch (error) {
  const exitCode = error instanceof UsageError ? 2 : 3
  console.error(error.message)
  try {
    save({ status: 'error', exitCode, error: error.message })
  } catch (reportError) {
    console.error(`Cannot write JSON: ${reportError.message}`)
  }
  process.exitCode = exitCode
}
