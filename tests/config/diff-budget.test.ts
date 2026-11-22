import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repository = fileURLToPath(new URL('../../', import.meta.url))
const script = path.join(repository, 'scripts/validation/diff-budget.mjs')
const artifacts = path.join(repository, 'artifacts/remediation/diff-budget/repos')
const approved =
  '\n\nLarge-Commit-Reason: Reviewed mechanical change\nLarge-Commit-Approved-By: Reviewer\n'
const fixtureBranch = 'budget-fixture'
let root: string
let seed: string
let seedHead: string
/** Run Git in the budget fixture repository. */
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim()
/** Write fixture bytes, creating parent directories as needed. */
const write = (file: string, content: string | Buffer) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), content)
}
/** Build a source fixture with the requested line count. */
const lines = (count: number) => 'line\n'.repeat(count)
/** Stage and commit fixture changes. */
const commit = (message = 'test: fixture') => {
  git('add', '-A')
  git('commit', '--quiet', '--allow-empty', '-m', message)
}
/** Build a linear history with the requested total lines spread across the files. */
const importHistory = (files: string[], sizes: number[], message = 'test: fixture') => {
  const history = sizes.map((size, index) => {
    const parent = index === 0 ? `from ${seedHead}\n` : ''
    const changes = files.map((file, fileIndex) => {
      const count = Math.floor(size / files.length) + Number(fileIndex < size % files.length)
      const content = lines(count)
      return `M 100644 inline ${file}\ndata ${Buffer.byteLength(content)}\n${content}\n`
    })
    return (
      `commit refs/heads/${fixtureBranch}\n` +
      `mark :${index + 1}\n` +
      `committer Budget fixture <budget@example.invalid> ${index + 1} +0000\n` +
      `data ${Buffer.byteLength(message)}\n${message}\n` +
      parent +
      changes.join('')
    )
  })
  return execFileSync('git', ['fast-import', '--quiet', '--done'], {
    cwd: root,
    encoding: 'utf8',
    input: history.join('\n') + `\nget-mark :${sizes.length}\ndone\n`,
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim()
}
/** Invoke the budget CLI in the fixture repository. */
const run = (...args: string[]) =>
  spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' })
/** Run the CLI with a report destination and read its evidence. */
const report = (...args: string[]) => {
  const result = run(...args, '--output', 'artifacts/result.json')
  return {
    ...result,
    evidence: JSON.parse(readFileSync(path.join(root, 'artifacts/result.json'), 'utf8')),
  }
}
beforeAll(() => {
  mkdirSync(artifacts, { recursive: true })
  seed = mkdtempSync(path.join(artifacts, 'seed-'))
  root = seed
  git('init', '--quiet', '--initial-branch', fixtureBranch)
  git('config', 'user.name', 'Budget fixture')
  git('config', 'user.email', 'budget@example.invalid')
  git('config', 'commit.gpgsign', 'false')
  git('config', 'core.autocrlf', 'false')
  git('config', 'core.hooksPath', '.unused-hooks')
  git('config', 'maintenance.auto', 'false')
  write('.gitignore', 'artifacts/\n')
  commit()
  seedHead = git('rev-parse', 'HEAD')
})
beforeEach(() => {
  root = mkdtempSync(path.join(artifacts, 'repo-'))
  cpSync(seed, root, { recursive: true })
})
afterAll(() => {
  if (seed) rmSync(seed, { recursive: true, force: true })
})
afterEach(() => {
  if (!root.startsWith(artifacts + path.sep)) throw new Error('Unexpected fixture path')
  rmSync(root, { recursive: true, force: true })
})

it('checks staged 500/501 added+deleted lines without a message and checks real root commits', () => {
  expect(run('--commit', 'HEAD').status).toBe(0)
  write('source.txt', lines(500))
  git('add', 'source.txt')
  expect(report('--staged')).toMatchObject({
    status: 0,
    evidence: { checks: [{ lines: 500, fileCount: 1 }] },
  })
  write('source.txt', lines(501))
  git('add', 'source.txt')
  expect(run('--staged').status).toBe(1)
  commit()
  write('source.txt', lines(1))
  commit()
  expect(report('--commit', 'HEAD').evidence.checks[0]).toMatchObject({
    lines: 500,
    status: 'pass',
  })
})

it('counts twelve/thirteen files even when they are empty', () => {
  for (let i = 0; i < 12; i++) write(`file ${i}.txt`, '')
  git('add', '-A')
  expect(report('--staged').evidence.checks[0]).toMatchObject({ fileCount: 12, status: 'pass' })
  write('thirteenth.txt', '')
  git('add', '-A')
  expect(run('--staged').status).toBe(1)
})

it.each([
  { files: ['source.txt'], limit: 1500, docsOnly: false },
  { files: ['docs/guide.md', 'README.zh.md', 'AGENTS.md'], limit: 1200, docsOnly: true },
])('checks the net range boundary of $limit lines', ({ files, limit, docsOnly }) => {
  const base = seedHead
  const sizes = []
  for (let total = 400; total < limit; total += 400) {
    sizes.push(total)
  }
  importHistory(files, [...sizes, limit, limit + 1])
  const within = report('--range', `${base}..HEAD~1`)
  expect(within.status).toBe(0)
  expect(within.evidence.checks.at(-1)).toMatchObject({
    kind: 'range',
    lines: limit,
    fileCount: files.length,
    docsOnly,
    limit,
    status: 'pass',
  })
  const result = report('--range', `${base}..HEAD`)
  expect(result.status).toBe(1)
  expect(result.evidence.checks.at(-1)).toMatchObject({
    kind: 'range',
    lines: limit + 1,
    limit,
    status: 'fail',
  })
})

it('does not treat source deletion renamed into docs as a docs-only range', () => {
  write('source.txt', lines(10))
  commit()
  const base = git('rev-parse', 'HEAD')
  renameSync(path.join(root, 'source.txt'), path.join(root, 'README.md'))
  commit()
  expect(report('--range', `${base}..HEAD`).evidence.checks.at(-1)).toMatchObject({
    docsOnly: false,
    limit: 1500,
    fileCount: 1,
  })
})

it('excludes generated paths and actual Git binaries, but counts text SVGs', () => {
  for (const file of [
    'package-lock.json',
    'fixtures/a.txt',
    '__snapshots__/a.snap',
    'src/__snapshots__/b.snap',
    'artifacts/a.txt',
    'dist/a.txt',
    'docs/validation/a.md',
  ])
    write(file, lines(700))
  write('image.bin', Buffer.from([0, 1, 2, 3]))
  git('add', '-f', '.')
  expect(report('--staged').evidence.checks[0]).toMatchObject({ lines: 0, fileCount: 0 })
  write('icon.svg', lines(501))
  git('add', 'icon.svg')
  expect(report('--staged')).toMatchObject({
    status: 1,
    evidence: { checks: [{ lines: 501, fileCount: 1 }] },
  })
})

it('parses NUL-delimited rename paths and counts renames crossing exclusions once', () => {
  const name = process.platform === 'win32' ? 'src/旧 名.txt' : 'src/旧\t名\n.txt'
  write(name, lines(20))
  commit()
  renameSync(path.join(root, name), path.join(root, 'new name.txt'))
  git('add', '-A')
  expect(report('--staged').evidence.checks[0]).toMatchObject({
    lines: 0,
    fileCount: 1,
    files: [{ paths: [name, 'new name.txt'], added: 0, deleted: 0 }],
  })
  commit()
  mkdirSync(path.join(root, 'fixtures'), { recursive: true })
  renameSync(path.join(root, 'new name.txt'), path.join(root, 'fixtures/a.txt'))
  git('add', '-A')
  expect(report('--staged').evidence.checks[0].fileCount).toBe(1)
  commit()
  renameSync(path.join(root, 'fixtures/a.txt'), path.join(root, 'restored.txt'))
  git('add', '-A')
  expect(report('--staged').evidence.checks[0].fileCount).toBe(1)
})

it.each([
  ['\n\nLarge-Commit-Reason: reason\n', 1],
  ['\n\nLarge-Commit-Reason:   \nLarge-Commit-Approved-By: reviewer\n', 1],
  [approved + '\nTrailing body paragraph.\n', 1],
  [approved, 0],
])('requires both nonempty actual trailers (%j)', (trailers, expected) => {
  const sha = importHistory(['large.txt'], [501], 'test: large fixture' + trailers)
  const result = report('--commit', sha)
  expect(result.status).toBe(expected)
  if (expected === 0) {
    expect(result.stderr).toContain('WARNING')
    expect(result.evidence.checks[0].status).toBe('warning')
  }
})

it('accepts a message file for staged exceptions but never borrows HEAD approval', () => {
  commit('test: approved endpoint' + approved)
  write('large.txt', lines(501))
  git('add', 'large.txt')
  expect(run('--staged').status).toBe(1)
  write('artifacts/message file.txt', 'test: staged' + approved)
  expect(run('--staged', '--message-file', 'artifacts/message file.txt').status).toBe(0)
})

it('rejects an intermediate oversized commit after the net diff falls back inside budget', () => {
  const base = seedHead
  write('source.txt', lines(501))
  commit()
  const large = git('rev-parse', 'HEAD')
  write('source.txt', lines(1))
  commit()
  const result = report('--range', `${base}..HEAD`)
  expect(result.status).toBe(1)
  expect(result.evidence.checks).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ ref: large, kind: 'commit', status: 'fail', lines: 501 }),
      expect.objectContaining({ kind: 'range', status: 'pass', lines: 1 }),
    ]),
  )
})

it('requires the range endpoint trailers rather than any approved intermediate commit', () => {
  const base = seedHead
  write('source.txt', lines(1501))
  commit('test: approved large commit' + approved)
  commit()
  expect(report('--range', `${base}..HEAD`)).toMatchObject({
    status: 1,
    evidence: {
      checks: [{ status: 'warning' }, { status: 'pass' }, { kind: 'range', status: 'fail' }],
    },
  })
  commit('test: range approval' + approved)
  const result = report('--range', `${base}..HEAD`)
  expect(result.status).toBe(0)
  expect(result.evidence.checks.at(-1).status).toBe('warning')
  expect(report('--range', 'HEAD..HEAD').evidence.checks).toMatchObject([
    {
      kind: 'range',
      status: 'pass',
      lines: 0,
      trailers: { reason: 'Reviewed mechanical change', approvedBy: 'Reviewer' },
    },
  ])
})

it('checks merge changes against the first parent and checks commits on merged branches', () => {
  const base = seedHead
  git('checkout', '-q', '-b', 'topic')
  write('large.txt', lines(501))
  commit()
  const large = git('rev-parse', 'HEAD')
  git('checkout', '-q', '-b', 'integration', base)
  git('merge', '--no-ff', '-q', '-m', 'test: merge', 'topic')
  expect(report('--commit', 'HEAD').evidence.checks[0]).toMatchObject({
    lines: 501,
    status: 'fail',
  })
  expect(report('--range', `${base}..HEAD`).evidence.checks).toEqual(
    expect.arrayContaining([expect.objectContaining({ ref: large, status: 'fail' })]),
  )
})

it('reports malformed options/missing refs as 2, runtime failures as 3, and protects tracked JSON', () => {
  for (const args of [
    [],
    ['--range', 'HEAD...HEAD'],
    ['--range', 'absent..HEAD'],
    ['--commit', 'absent'],
    ['--staged', '--commit', 'HEAD'],
    ['--commit', 'HEAD', '--message-file', 'message'],
    ['--unknown'],
    ['--staged', '--output', '.gitignore'],
  ])
    expect(run(...args).status).toBe(2)
  expect(run('--staged', '--message-file', 'missing-message').status).toBe(3)
  git('checkout', '--orphan', 'unborn')
  expect(run('--staged').status).toBe(2)
  const failure = spawnSync(process.execPath, [script, '--staged'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, GIT_DIR: path.join(root, 'missing-git-directory') },
  })
  expect(failure.status).toBe(3)
  expect(failure.stderr).toContain('git rev-parse failed')
})

it('installs and executes commit-msg only in the fixture and CI uses real range checks', () => {
  for (const file of ['.githooks/commit-msg', 'scripts/validation/diff-budget.mjs']) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    copyFileSync(path.join(repository, file), path.join(root, file))
  }
  write(
    '.githooks/commit-msg',
    readFileSync(path.join(root, '.githooks/commit-msg'), 'utf8').replaceAll('\n', '\r\n'),
  )
  const installer = spawnSync(
    process.execPath,
    [path.join(repository, 'scripts/validation/install-hooks.mjs')],
    { cwd: root, encoding: 'utf8' },
  )
  expect(installer.status).toBe(0)
  expect(git('config', '--local', '--get', 'core.hooksPath')).toBe('.githooks')
  write('large.txt', lines(501))
  git('add', 'large.txt')
  const attempt = spawnSync('git', ['commit', '-m', 'test: blocked'], {
    cwd: root,
    encoding: 'utf8',
  })
  expect(attempt.status).not.toBe(0)
  expect(attempt.stdout + attempt.stderr).toContain('Budget exceeded')
  git('commit', '-q', '-m', 'test: approved' + approved)
  expect(run('--commit', 'HEAD').status).toBe(0)
  const workflow = readFileSync(
    path.join(repository, '.github/workflows/ci.yml'),
    'utf8',
  ).replaceAll('\r\n', '\n')
  expect(workflow).toContain(
    'fetch-depth: 0\n          ref: ${{ github.event.pull_request.head.sha || github.sha }}',
  )
  expect(workflow).toContain(
    'QUALITY_BASE_REF: ${{ github.event.pull_request.base.sha || (github.event.before',
  )
  expect(workflow).toContain(
    'run: npm run diff:budget -- --range "$QUALITY_BASE_REF..HEAD" --output artifacts/diff-budget/latest.json',
  )
  expect(workflow).toContain(
    'name: diff-budget-evidence\n          path: artifacts/diff-budget/latest.json',
  )
  const scripts = JSON.parse(readFileSync(path.join(repository, 'package.json'), 'utf8')).scripts
  expect(scripts['diff:budget']).toBe('node scripts/validation/diff-budget.mjs')
  expect(scripts['hooks:install']).toBe('node scripts/validation/install-hooks.mjs')
})
