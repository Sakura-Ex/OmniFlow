import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const bootstrap = fileURLToPath(new URL('../../scripts/start.ps1', import.meta.url))
const harness = fileURLToPath(new URL('./start-launcher.ps1', import.meta.url))
const launcher = fileURLToPath(new URL('../../scripts/launch.mjs', import.meta.url))
const frontend = new URL('../../scripts/start-frontend.mjs', import.meta.url)
const installedVite = fileURLToPath(new URL('../../node_modules/vite', import.meta.url))

const cases = [
  { scenario: 'normal', code: 0, commands: ['-m backend.launcher --check'] },
  { scenario: 'missing-packages', code: 1, commands: ['-m backend.launcher --check'] },
  { scenario: 'broken-python', code: 1, commands: ['-m backend.launcher --check'] },
  {
    scenario: 'install-packages',
    code: 0,
    commands: ['-m backend.launcher --check', '-m pip install -r backend/requirements.txt'],
  },
  {
    scenario: 'missing-python',
    code: 0,
    commands: ['-3 -m venv .venv', '-m backend.launcher --check'],
  },
]

it.skipIf(process.platform !== 'win32').each(cases)(
  'preserves Windows bootstrap behavior for $scenario',
  ({ scenario, code, commands }) => {
    const result = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        harness,
        '-Launcher',
        bootstrap,
        '-Scenario',
        scenario,
      ],
      { encoding: 'utf8' },
    )
    expect(result.status, result.stderr).toBe(0)
    const line = result.stdout.split(/\r?\n/).find(value => value.startsWith('BOOTSTRAP_RESULT='))
    expect(line, result.stdout).toBeDefined()
    expect(JSON.parse(line!.slice('BOOTSTRAP_RESULT='.length))).toEqual({
      exitCode: code,
      invocations: commands,
      restoredLocation: true,
    })
  },
)

it('rejects invalid and equal ports before preparing the environment', () => {
  const invalid = spawnSync(process.execPath, [launcher, '-BackendPort', '65536'], {
    encoding: 'utf8',
  })
  expect(invalid.status).toBe(1)
  expect(invalid.stderr).toContain('Expected port')
  const equal = spawnSync(process.execPath, [launcher, '-FrontendPort', '7998'], {
    encoding: 'utf8',
  })
  expect(equal.status).toBe(1)
  expect(equal.stderr).toContain('must be different')
})

it('rejects an occupied port without stopping its existing service', async () => {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Expected a TCP listener')
    const result = spawnSync(
      process.execPath,
      [launcher, '-FrontendPort', String(address.port), '-NoBrowser'],
      { encoding: 'utf8' },
    )
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(`Cannot bind port ${address.port}`)
    expect(server.listening).toBe(true)
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})

/** Launch the production frontend fixture, return its HTML/output, and stop it. */
async function runFrontend(project: string, expanded: string) {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const address = socket.address()
  await new Promise<void>(resolve => socket.close(() => resolve()))
  if (!address || typeof address === 'string') throw new Error('Expected a TCP listener')
  const { port } = address
  const child = spawn(process.execPath, ['scripts/start-frontend.mjs', String(port)], {
    cwd: project,
    env: { ...process.env, LAUNCHER_TEST_INPUT: expanded },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const done = once(child, 'exit')
  let output = ''
  let errors = ''
  child.stderr.on('data', data => (errors += String(data)))
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(output + errors)), 8000)
      child.stdout.on('data', data => {
        output += String(data)
        const location = /http:\/\/127\.0\.0\.1:\d+/.exec(output)?.[0]
        if (location) {
          clearTimeout(timeout)
          resolve(location)
        }
      })
      child.once('exit', () => {
        clearTimeout(timeout)
        reject(new Error(output + errors))
      })
    })
    const page = await fetch(url)
    const html = await page.text()
    const entry = /src="([^"]+\.js)"/.exec(html)?.[1]
    if (!entry) throw new Error(html)
    const asset = await fetch(new URL(entry, url))
    expect(asset.ok).toBe(true)
    return { output, entry, js: await asset.text() }
  } finally {
    child.kill()
    await done
  }
}

it('keys cached builds by expanded Vite env and source and republishes missing assets', async () => {
  const project = await mkdtemp(join(tmpdir(), 'omniflow-launcher-'))
  try {
    for (const dir of ['scripts', 'node_modules', 'src', 'public']) await mkdir(join(project, dir))
    await symlink(installedVite, join(project, 'node_modules', 'vite'), 'junction')
    await writeFile(join(project, 'scripts/start-frontend.mjs'), await readFile(frontend))
    await writeFile(
      join(project, 'index.html'),
      '<title>OmniFlow</title><script type="module" src="/src/main.js"></script>',
    )
    await writeFile(join(project, '.env'), 'VITE_VALUE=${LAUNCHER_TEST_INPUT}\n')
    await writeFile(join(project, 'src/main.js'), 'window.value = import.meta.env.VITE_VALUE')
    const initial = await runFrontend(project, 'fixture-a')
    expect(initial.js).toContain('fixture-a')
    expect((await runFrontend(project, 'fixture-a')).output).toContain(
      'Reusing cached frontend build.',
    )
    const changed = await runFrontend(project, 'fixture-b')
    expect(changed.js).toContain('fixture-b')
    const cache = join(project, 'node_modules/.cache/omniflow-launcher')
    const generations = await readdir(cache)
    expect(generations).toHaveLength(2)
    await Promise.all(
      generations.map(generation =>
        rm(join(cache, generation, changed.entry.slice(1)), { force: true }),
      ),
    )
    expect((await runFrontend(project, 'fixture-b')).js).toContain('fixture-b')
    expect(await readdir(cache)).toEqual(expect.arrayContaining(generations))
    expect(await readdir(cache)).toHaveLength(3)
    const repaired = (await readdir(cache)).find(generation => !generations.includes(generation))
    expect(repaired).toBeDefined()
    // Leave the inventory and JS in place, as they could be while another build is publishing.
    await rm(join(cache, repaired!, '.launcher-ready'), { recursive: true })
    const unpublished = await runFrontend(project, 'fixture-b')
    expect(unpublished.js).toContain('fixture-b')
    expect(unpublished.output).not.toContain('Reusing cached frontend build.')
    expect(await readdir(cache)).toHaveLength(4)
    await writeFile(join(project, 'src/main.js'), 'window.value = "source-updated"')
    expect((await runFrontend(project, 'fixture-b')).js).toContain('source-updated')
    await writeFile(join(project, 'package-lock.json'), '{}')
    expect((await runFrontend(project, 'fixture-b')).output).not.toContain(
      'Reusing cached frontend build.',
    )
  } finally {
    await rm(project, { recursive: true, force: true })
  }
}, 30_000)
