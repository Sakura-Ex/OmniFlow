import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import {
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
import {
  checkCommand,
  runChangedFileCheck,
  selectChangedFiles,
} from '../../scripts/validation/changed-file-check.mjs'

const repository = fileURLToPath(new URL('../../', import.meta.url))
const artifacts = path.join(repository, 'artifacts')
let root: string
let seed: string
/** Run Git in the temporary selection fixture. */
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
/** Write a candidate file under the fixture root. */
const write = (file: string, content = '') => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), content)
}

beforeAll(() => {
  mkdirSync(artifacts, { recursive: true })
  seed = mkdtempSync(path.join(artifacts, 'changed-file-seed-'))
  root = seed
  git('init', '--quiet')
  git('config', 'core.autocrlf', 'false')
  write('.gitignore', 'node_modules/\n')
  write('src/changed.ts', 'export const value = 1\n')
  write('src/removed.ts', 'export {}\n')
  write('src/rename.ts', 'export {}\n')
  write('backend/changed.py', 'value = 1\n')
  write('README.md', 'fixture\n')
  git('add', '.')
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '--quiet',
    '-m',
    'Initial fixture',
  )
})

beforeEach(() => {
  root = mkdtempSync(path.join(artifacts, 'changed-file-check-'))
  cpSync(seed, root, { recursive: true })
})

afterAll(() => {
  if (seed) rmSync(seed, { recursive: true, force: true })
})

afterEach(() => {
  // The fixture is always created inside this workspace's disposable artifacts directory.
  if (!root.startsWith(artifacts + path.sep)) throw new Error('Unexpected fixture path')
  rmSync(root, { recursive: true, force: true })
})

it('selects modified, staged, renamed and untracked current sources without duplicates', () => {
  write('src/changed.ts', 'export const value = 2\n')
  git('add', 'src/changed.ts')
  write('src/changed.ts', 'export const value = 3\n')
  rmSync(path.join(root, 'src/removed.ts'))
  renameSync(path.join(root, 'src/rename.ts'), path.join(root, 'src/新 名.tsx'))
  git('add', '-A')
  write('src/untracked file.ts', 'export {}\n')
  write('src/ignored.js')
  write('tests/outside.ts')
  write('backend/changed.py', 'value = 2\n')
  write('backend/新 文件.py', 'value = 1\n')
  expect(selectChangedFiles(root, 'frontend', 'HEAD')).toEqual({
    full: false,
    files: ['src/changed.ts', 'src/untracked file.ts', 'src/新 名.tsx'],
  })
  expect(selectChangedFiles(root, 'backend', 'HEAD')).toEqual({
    full: false,
    files: ['backend/changed.py', 'backend/新 文件.py'],
  })
})

it.each([
  ['frontend', 'eslint.config.js'],
  ['frontend', 'eslint.audit.config.js'],
  ['frontend', 'tsconfig.audit.json'],
  ['frontend', 'package-lock.json'],
  ['backend', 'pyproject.toml'],
  ['backend', 'backend/requirements-dev.txt'],
])('runs the full %s scope for added and deleted configuration %s', (scope, config) => {
  write(config, '{}\n')
  expect(selectChangedFiles(root, scope, 'HEAD').full).toBe(true)
  git('add', config)
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '--quiet',
    '-m',
    'Add configuration',
  )
  write(config, '{}\n\n')
  expect(selectChangedFiles(root, scope, 'HEAD').full).toBe(true)
  rmSync(path.join(root, config))
  const selection = selectChangedFiles(root, scope, 'HEAD')
  expect(selection).toEqual({ full: true, files: [] })
  const invocation = checkCommand(root, scope, selection)
  expect(invocation.args.at(-1)).toBe(scope === 'frontend' ? 'src' : 'backend')
  expect(invocation.args).not.toContain('--follow-imports=silent')
})

it('skips unrelated changes and deleted sources, but fails an invalid base', () => {
  write('README.md', 'changed\n')
  rmSync(path.join(root, 'src/removed.ts'))
  expect(runChangedFileCheck({ root, scope: 'frontend', base: 'HEAD' })).toBe(0)
  expect(() => runChangedFileCheck({ root, scope: 'frontend', base: 'missing-base' })).toThrow()
  expect(() => runChangedFileCheck({ root, scope: 'frontend', base: '--stat' })).toThrow()
})

it('passes selected paths as literal tool arguments and preserves the tool failure status', () => {
  write('src/新 file.ts', 'export {}\n')
  write(
    'node_modules/eslint/bin/eslint.js',
    `
    const fs = require('node:fs');
    fs.writeFileSync('invocation.json', JSON.stringify(process.argv.slice(2)));
    process.exit(7);
  `,
  )
  const script = path.join(repository, 'scripts/validation/changed-file-check.mjs')
  const result = spawnSync(process.execPath, [script, '--scope', 'frontend', '--base', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  })
  expect(result.status).toBe(7)
  expect(JSON.parse(readFileSync(path.join(root, 'invocation.json'), 'utf8'))).toEqual([
    '--config',
    'eslint.audit.config.js',
    'src/新 file.ts',
  ])
})

it('uses isolated Python and limits imported diagnostics only for changed-file checks', () => {
  write('backend/新 file.py', 'value = 1\n')
  const selection = selectChangedFiles(root, 'backend', 'HEAD')
  expect(checkCommand(root, 'backend', selection, 'custom python')).toEqual({
    command: 'custom python',
    args: [
      '-I',
      '-m',
      'mypy',
      '--config-file',
      'pyproject.toml',
      '--follow-imports=silent',
      'backend/新 file.py',
    ],
  })
})

it('honors CLI base defaults and rejects invalid arguments or references before skipping', () => {
  const script = path.join(repository, 'scripts/validation/changed-file-check.mjs')
  /** Capture the scoped check’s CLI output and status. */
  const run = (args: string[], base = 'HEAD') =>
    spawnSync(process.execPath, [script, ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, QUALITY_BASE_REF: base },
    })
  expect(run(['--scope', 'frontend']).stdout).toContain('skip')
  expect(run(['--scope', 'frontend'], 'missing-base').status).toBe(1)
  expect(run(['--scope', 'frontend'], '--stat').status).toBe(1)
  expect(run(['--scope', 'frontend', '--base', 'HEAD'], 'missing-base').status).toBe(0)
  expect(run(['--scope', 'invalid']).status).toBe(1)
  expect(run(['--scope']).status).toBe(1)
  expect(run(['--unknown', 'value']).status).toBe(1)
})
