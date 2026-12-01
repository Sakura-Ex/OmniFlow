import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const host = '127.0.0.1'
const python = join(root, '.venv', 'Scripts', 'python.exe')
const vite = join(root, 'node_modules', 'vite', 'bin', 'vite.js')
const needsDependencies = 42
const shutdown = new AbortController()

/**
 * Read the Windows launcher's switches and validate its loopback ports.
 * @param {string[]} args - CLI arguments after the launcher filename.
 * @returns {{frontendPort: number, backendPort: number, noBrowser: boolean, dev: boolean, checkOnly: boolean}} Launch settings.
 */
function parseArguments(args) {
  const options = {
    frontendPort: 5173,
    backendPort: 7998,
    noBrowser: false,
    dev: false,
    checkOnly: false,
  }
  const booleanOptions = { '-nobrowser': 'noBrowser', '-dev': 'dev', '-checkonly': 'checkOnly' }
  for (let i = 0; i < args.length; i++) {
    const flag = args[i].toLowerCase()
    if (Object.hasOwn(booleanOptions, flag)) {
      options[booleanOptions[flag]] = true
    } else if (flag === '-frontendport' || flag === '-backendport') {
      const value = args[++i]
      const port = Number(value)
      if (!/^\d+$/.test(value ?? '') || port < 1 || port > 65535) {
        throw new Error(`Expected port 1–65535 after ${flag}.`)
      }
      options[flag === '-frontendport' ? 'frontendPort' : 'backendPort'] = port
    } else {
      throw new Error(`Unknown option: ${args[i]}`)
    }
  }
  if (options.frontendPort === options.backendPort) {
    throw new Error('FrontendPort and BackendPort must be different.')
  }
  return options
}

/**
 * Check that an existing listener will not be mistaken for a launcher-owned service.
 * @param {number} port - Loopback port to reserve briefly.
 * @returns {Promise<void>} Settles after releasing the test socket.
 */
function assertPortAvailable(port) {
  return new Promise((resolve, reject) => {
    const reservation = createServer()
    reservation.once('error', error =>
      reject(
        new Error(
          `Cannot bind port ${port}. Close its existing service or choose another port (see docs/starting.md).`,
          { cause: error },
        ),
      ),
    )
    reservation.listen(port, host, () => reservation.close(resolve))
  })
}

/**
 * Start an owned child and track exit from the instant it is created.
 * @param {string} program - Executable.
 * @param {string[]} args - Arguments without shell quoting.
 * @param {import('node:child_process').SpawnOptions} options - Child environment and output.
 * @returns {{child: import('node:child_process').ChildProcess, done: Promise<number | null>}} Process and exit result.
 */
function start(program, args, options) {
  const child = spawn(program, args, { cwd: root, windowsHide: true, ...options })
  const done = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', resolve)
  })
  done.catch(() => {})
  return { child, done }
}

/**
 * Use separate logs without keeping parent file handles open.
 * @param {string} program - Executable.
 * @param {string[]} args - Executable arguments.
 * @param {NodeJS.ProcessEnv} env - Child-specific environment.
 * @param {string} log - Output log path.
 * @param {string} errorLog - Error log path.
 * @param {'ignore' | 'pipe'} input - Optional private input channel to the child.
 * @returns {ReturnType<typeof start>} Managed child.
 */
function startLogged(program, args, env, log, errorLog, input = 'ignore') {
  const output = openSync(log, 'w')
  try {
    const errors = openSync(errorLog, 'w')
    try {
      return start(program, args, { env, stdio: [input, output, errors] })
    } finally {
      closeSync(errors)
    }
  } finally {
    closeSync(output)
  }
}

/**
 * Poll the service identity while the other service starts independently.
 * @param {string} url - Loopback HTTP endpoint.
 * @param {string} marker - Expected response text.
 * @param {AbortSignal} signal - Launch lifetime.
 * @returns {Promise<void>} Resolves only after the identity check succeeds.
 */
async function waitForService(url, marker, signal) {
  const deadline = performance.now() + 45_000
  while (performance.now() < deadline) {
    signal.throwIfAborted()
    try {
      const response = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]),
      })
      if (response.ok && (await response.text()).includes(marker)) return
      if (!response.ok) await response.body?.cancel()
    } catch {
      // Connection failures are expected until the child binds.
    }
    await sleep(50, undefined, { signal })
  }
  throw new Error(`Service did not become ready within 45 seconds: ${url}`)
}

/**
 * Verify the backend policy with the same preflight as a browser calculation.
 * @param {string} backendUrl - Calculation origin.
 * @param {string} frontendUrl - Launched page origin.
 * @param {AbortSignal} signal - Launch lifetime.
 */
async function checkBrowserAccess(backendUrl, frontendUrl, signal) {
  try {
    const response = await fetch(`${backendUrl}/api/calculate`, {
      method: 'OPTIONS',
      headers: {
        Origin: frontendUrl,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    })
    await response.body?.cancel()
    if (!response.ok || response.headers.get('Access-Control-Allow-Origin') !== frontendUrl) {
      throw new Error('Origin not allowed.')
    }
  } catch (error) {
    throw new Error(
      `Backend browser access check failed for ${frontendUrl}. Check OMNIFLOW_ALLOWED_ORIGINS.`,
      { cause: error },
    )
  }
}

/**
 * Start both services, then open the browser only after both readiness checks and CORS pass.
 * @param {ReturnType<typeof parseArguments>} options - Launch settings.
 * @returns {Promise<number>} Status or the specific dependency-install exit code.
 */
async function runServices({ frontendPort, backendPort, noBrowser, dev }) {
  shutdown.signal.throwIfAborted()
  const logs = join(root, 'logs')
  mkdirSync(logs, { recursive: true })
  const logDir = mkdtempSync(join(logs, 'start-'))
  const frontendUrl = `http://${host}:${frontendPort}`
  const backendUrl = `http://${host}:${backendPort}`
  const backendError = join(logDir, 'backend-error.log')
  const frontendError = join(logDir, 'frontend-error.log')
  const attempt = new AbortController()
  const signal = AbortSignal.any([shutdown.signal, attempt.signal])
  const services = []
  let input
  try {
    const backend = startLogged(
      python,
      ['-m', 'backend.launcher', String(backendPort), '--warm-on-stdin'],
      {
        ...process.env,
        OMNIFLOW_ALLOWED_ORIGINS: process.env.OMNIFLOW_ALLOWED_ORIGINS ?? frontendUrl,
      },
      join(logDir, 'backend.log'),
      backendError,
      'pipe',
    )
    services.push(backend)
    const frontendArgs = dev
      ? [vite, '--host', host, '--port', String(frontendPort), '--strictPort']
      : ['scripts/start-frontend.mjs', String(frontendPort)]
    const frontend = startLogged(
      process.execPath,
      frontendArgs,
      {
        ...process.env,
        VITE_BACKEND_URL: backendUrl,
      },
      join(logDir, 'frontend.log'),
      frontendError,
    )
    services.push(frontend)

    const exit = Promise.race([
      backend.done.then(code => ({ service: 'Backend', code })),
      frontend.done.then(code => ({ service: 'Frontend', code })),
    ])
    const backendReady = waitForService(
      `${backendUrl}/api/health`,
      'omniflow.solver.lp.v2',
      signal,
    ).then(async () => {
      await checkBrowserAccess(backendUrl, frontendUrl, signal)
      signal.throwIfAborted()
      // Compile the frontend and load the solver independently after backend checks pass.
      backend.child.stdin.on('error', error =>
        console.warn(`Could not signal solver prewarm: ${error.message}`),
      )
      backend.child.stdin.end('1')
    })
    const frontendReady = waitForService(frontendUrl, '<title>OmniFlow</title>', signal)
    const earlyExit = await Promise.race([
      exit,
      Promise.all([backendReady, frontendReady]).then(() => null),
    ])
    if (earlyExit?.service === 'Backend' && earlyExit.code === needsDependencies)
      return needsDependencies
    if (earlyExit)
      throw new Error(`${earlyExit.service} exited before readiness (exit ${earlyExit.code}).`)

    console.log(`Ready: ${frontendUrl}\nBackend: ${backendUrl}\nLogs: ${logDir}`)
    if (!noBrowser) {
      const browser = start('rundll32.exe', ['url.dll,FileProtocolHandler', frontendUrl], {
        stdio: 'ignore',
      })
      browser.done.then(
        code => {
          if (code) console.warn(`Could not open the browser. Open ${frontendUrl} manually.`)
        },
        () => console.warn(`Could not open the browser. Open ${frontendUrl} manually.`),
      )
      browser.child.unref()
    }
    input = createInterface({ input: process.stdin })
    console.log('Press Enter to stop both services (Ctrl+C also stops them)')
    // Console Ctrl+C is handled by readline, process signals, or both.
    input.on('SIGINT', () => shutdown.abort())
    const stop = new Promise(resolve => {
      input.once('line', () => resolve(null))
      input.once('close', () => resolve(null))
      signal.addEventListener('abort', () => resolve(null), { once: true })
      if (signal.aborted) resolve(null)
    })
    const stoppedService = await Promise.race([exit, stop])
    if (stoppedService)
      throw new Error(`${stoppedService.service} exited (exit ${stoppedService.code}).`)
    return 0
  } catch (error) {
    if (shutdown.signal.aborted) return 0
    for (const path of [backendError, frontendError]) {
      if (existsSync(path)) {
        const tail = readFileSync(path, 'utf8').trimEnd().split(/\r?\n/).slice(-20).join('\n')
        if (tail) console.error(tail)
      }
    }
    throw new Error(`${error.message} Logs: ${logDir}`, { cause: error })
  } finally {
    attempt.abort()
    input?.close()
    for (const { child } of services) child.kill()
    await Promise.allSettled(services.map(({ done }) => done))
  }
}

/**
 * Install missing dependencies or run the explicit environment check.
 * @param {boolean} checkOnly - Only validate the installed environment.
 */
async function prepare(checkOnly) {
  const bootstrap = start(
    'powershell.exe',
    [
      '-NoLogo',
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      join(root, 'scripts', 'start.ps1'),
      '-NodePath',
      process.execPath,
      ...(checkOnly ? ['-CheckOnly'] : []),
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )
  bootstrap.child.stdout.pipe(process.stdout, { end: false })
  bootstrap.child.stderr.pipe(process.stderr, { end: false })
  let stopping
  const stop = () => {
    const { pid, exitCode, signalCode } = bootstrap.child
    if (!pid || exitCode !== null || signalCode !== null) return
    // npm, pip and the Python venv redirector can all outlive their parent.
    const cleanup = start('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
    stopping = cleanup.done.then(
      code => {
        if (code !== 0) bootstrap.child.kill()
      },
      () => bootstrap.child.kill(),
    )
  }
  shutdown.signal.addEventListener('abort', stop, { once: true })
  try {
    const code = await bootstrap.done
    if (code !== 0 && !shutdown.signal.aborted)
      throw new Error(`Environment preparation failed (exit ${code}).`)
  } finally {
    shutdown.signal.removeEventListener('abort', stop)
    await stopping
  }
}

/** Run the Windows launcher. */
async function main() {
  const options = parseArguments(process.argv.slice(2))
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (!((major === 20 && minor >= 19) || (major === 22 && minor >= 12) || major > 22)) {
    throw new Error('Node.js 20.19+ / 22.12+ is required.')
  }
  if (options.checkOnly) {
    await prepare(true)
    return
  }
  const assertServicePorts = () =>
    Promise.all([
      assertPortAvailable(options.frontendPort),
      assertPortAvailable(options.backendPort),
    ])
  await assertServicePorts()
  if (!existsSync(vite) || !existsSync(python)) {
    console.log('OmniFlow - preparing the local runtime')
    await prepare(false)
    if (shutdown.signal.aborted) return
    await assertServicePorts()
  }
  if ((await runServices(options)) === needsDependencies) {
    await prepare(false)
    if (shutdown.signal.aborted) return
    await assertServicePorts()
    if ((await runServices(options)) === needsDependencies) {
      throw new Error('Backend dependencies still do not match backend/requirements.txt.')
    }
  }
}

for (const name of ['SIGINT', 'SIGTERM']) process.on(name, () => shutdown.abort())
main().catch(error => {
  if (shutdown.signal.aborted) return
  console.error(`Startup failed: ${error.message}`)
  process.exitCode = 1
})
