import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const bootstrap = fileURLToPath(new URL('../../scripts/start.ps1', import.meta.url))
const harness = fileURLToPath(new URL('./start-launcher.ps1', import.meta.url))
const launcher = fileURLToPath(new URL('../../scripts/launch.mjs', import.meta.url))
const frontend = new URL('../../scripts/start-frontend.mjs', import.meta.url)
const installedVite = fileURLToPath(new URL('../../node_modules/vite', import.meta.url))
const fixtureTitle = '<title>OmniFlow</title>'
const frontendTimeout = 10_000
const shutdownTimeout = 5_000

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

/** Launch the production frontend fixture, fetch its built asset, and stop it. */
async function runFrontend(project: string, expanded: string) {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const address = socket.address()
  await new Promise<void>(resolve => socket.close(() => resolve()))
  if (!address || typeof address === 'string') throw new Error('Expected a TCP listener')
  const { port } = address
  const url = new URL(`http://127.0.0.1:${port}/`)
  const child = spawn(process.execPath, ['scripts/start-frontend.mjs', String(port)], {
    cwd: project,
    env: { ...process.env, LAUNCHER_TEST_INPUT: expanded },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const done = new Promise<void>(resolve => child.once('close', () => resolve()))
  let spawnError: Error | undefined
  let output = ''
  let errors = ''
  child.on('error', error => {
    spawnError = error
  })
  child.stdout.on('data', data => (output += String(data)))
  child.stderr.on('data', data => (errors += String(data)))
  const deadline = AbortSignal.timeout(frontendTimeout)
  let result: { entry: string; js: string } | Error
  try {
    let html: string | undefined
    // Vite's terminal output can include ANSI escapes inside the displayed URL.
    while (!deadline.aborted && child.exitCode === null && child.signalCode === null) {
      if (spawnError) throw spawnError
      const page = await fetch(url, {
        headers: { connection: 'close' },
        signal: AbortSignal.any([deadline, AbortSignal.timeout(1000)]),
      })
        .then(async response => ({
          ok: response.ok,
          body: await response.text(),
        }))
        .catch(() => undefined)
      if (page?.ok && page.body.includes(fixtureTitle)) {
        html = page.body
        break
      }
      await sleep(50)
    }
    if (html === undefined) {
      throw new Error(
        `Frontend did not serve the fixture at ${url} (exit ${child.exitCode}, signal ${child.signalCode})`,
      )
    }
    const entry = /src="([^"]+\.js)"/.exec(html)?.[1]
    if (!entry) throw new Error(html)
    const asset = await fetch(new URL(entry, url), {
      headers: { connection: 'close' },
      signal: AbortSignal.timeout(frontendTimeout),
    })
    expect(asset.ok).toBe(true)
    expect(asset.headers.get('content-type')).toMatch(/(?:java|ecma)script/)
    result = { entry, js: await asset.text() }
  } catch (error) {
    result = new Error(`Frontend check failed at ${url}\n${output}${errors}`, {
      cause: error,
    })
  }

  try {
    child.kill('SIGTERM')
    const timer = new AbortController()
    const closed = await Promise.race([
      done.then(() => true),
      sleep(shutdownTimeout, false, { signal: timer.signal }),
    ]).finally(() => timer.abort())
    if (!closed) {
      child.kill('SIGKILL')
      await done
      throw new Error(
        `Frontend at ${url} did not close within ${shutdownTimeout} ms of SIGTERM and was stopped with SIGKILL`,
      )
    }
    await expect(
      fetch(url, {
        signal: AbortSignal.timeout(1000),
      }),
    ).rejects.toMatchObject({
      cause: { code: 'ECONNREFUSED' },
    })
  } catch (error) {
    if (result instanceof Error) {
      throw new AggregateError([result, error], `Frontend check and cleanup failed at ${url}`, {
        cause: error,
      })
    }
    throw error
  }
  if (result instanceof Error) throw result
  return result
}

it('keys cached builds by expanded Vite env and source and republishes missing assets', async () => {
  const project = await mkdtemp(join(tmpdir(), 'omniflow-launcher-'))
  try {
    for (const dir of ['scripts', 'node_modules', 'src', 'public']) await mkdir(join(project, dir))
    await symlink(installedVite, join(project, 'node_modules', 'vite'), 'junction')
    await writeFile(join(project, 'scripts/start-frontend.mjs'), await readFile(frontend))
    await writeFile(
      join(project, 'index.html'),
      `${fixtureTitle}<script type="module" src="/src/main.js"></script>`,
    )
    await writeFile(join(project, '.env'), 'VITE_VALUE=${LAUNCHER_TEST_INPUT}\n')
    await writeFile(join(project, 'src/main.js'), 'window.value = import.meta.env.VITE_VALUE')
    const cache = join(project, 'node_modules/.cache/omniflow-launcher')
    const initial = await runFrontend(project, 'fixture-a')
    expect(initial.js).toContain('fixture-a')
    const initialGenerations = await readdir(cache)
    expect(initialGenerations).toHaveLength(1)
    expect(await runFrontend(project, 'fixture-a')).toEqual(initial)
    expect(await readdir(cache)).toEqual(initialGenerations)
    const changed = await runFrontend(project, 'fixture-b')
    expect(changed.js).toContain('fixture-b')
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
    expect(await readdir(cache)).toHaveLength(4)
    await writeFile(join(project, 'src/main.js'), 'window.value = "source-updated"')
    expect((await runFrontend(project, 'fixture-b')).js).toContain('source-updated')
    expect(await readdir(cache)).toHaveLength(5)
    await writeFile(join(project, 'package-lock.json'), '{}')
    expect((await runFrontend(project, 'fixture-b')).js).toContain('source-updated')
    expect(await readdir(cache)).toHaveLength(6)
  } finally {
    await rm(project, { recursive: true, force: true })
  }
}, 150_000)
