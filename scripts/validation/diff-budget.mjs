import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

class UsageError extends Error {}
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
function resolveCommit(ref) {
  const result = git(
    ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`],
    undefined,
    [0, 1],
  )
  if (result.status === 1) throw new UsageError(`Commit does not exist: ${ref}`)
  return result.stdout.trim()
}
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
const excluded = file =>
  /^(?:package-lock\.json$|fixtures\/|artifacts\/|dist\/|docs\/validation\/)/.test(file) ||
  file.split('/').slice(0, -1).includes('__snapshots__')
const documentation = file => /^(?:docs\/|README[^/]*$|AGENTS\.md$)/.test(file)

function numstat(args) {
  const fields = git([
    ...args,
    '--numstat',
    '-z',
    '--find-renames',
    '--no-ext-diff',
    '--no-textconv',
  ]).stdout.split('\0')
  const files = []
  for (let i = 0; i < fields.length - 1; i++) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(fields[i])
    if (!match) throw new Error('Malformed Git numstat record')
    const [, added, deleted, file] = match
    // With -z a rename has an empty path followed by two separate NUL fields.
    const paths = file ? [file] : [fields[++i], fields[++i]]
    if (paths.some(value => !value)) throw new Error('Incomplete Git rename record')
    if (added === '-' || deleted === '-' || paths.every(excluded)) continue
    files.push({ paths, added: Number(added), deleted: Number(deleted) })
  }
  return files
}
function approval(message) {
  const trailers = git(['interpret-trailers', '--parse', '--unfold'], message).stdout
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
function check(kind, ref, files, message) {
  const docsOnly = files.length > 0 && files.every(file => file.paths.every(documentation))
  const limit = kind === 'range' ? (docsOnly ? 1200 : 1500) : 500
  const lines = files.reduce((total, file) => total + file.added + file.deleted, 0)
  const over = lines > limit || (kind !== 'range' && files.length > 12)
  const trailers = approval(message)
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
function commitCheck(sha) {
  const [, parent] = git(['rev-list', '--parents', '-n', '1', sha]).stdout.trim().split(' ')
  const files = numstat(
    parent ? ['diff', parent, sha] : ['diff-tree', '--root', '--no-commit-id', '-r', sha],
  )
  return check('commit', sha, files, git(['show', '-s', '--format=%B', sha]).stdout)
}
let output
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
    checks = [
      check(
        'staged',
        head,
        numstat(['diff', '--cached', head]),
        opts['--message-file'] ? readFileSync(opts['--message-file'], 'utf8') : '',
      ),
    ]
  } else if (opts['--commit']) checks = [commitCheck(resolveCommit(opts['--commit']))]
  else {
    const range = /^([^.].*?)\.\.([^.].*)$/.exec(opts['--range'])
    if (!range || range[1].includes('..') || range[2].includes('..'))
      throw new UsageError('Expected base..head with both endpoints')
    const base = resolveCommit(range[1]),
      end = resolveCommit(range[2])
    const commits = git(['rev-list', '--reverse', `${base}..${end}`])
      .stdout.trim()
      .split('\n')
      .filter(Boolean)
    checks = commits.map(commitCheck)
    // Only the range endpoint can justify the net range budget, never an intermediate commit.
    checks.push(
      check(
        'range',
        `${base}..${end}`,
        numstat(['diff', base, end]),
        git(['show', '-s', '--format=%B', end]).stdout,
      ),
    )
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
