import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, loadEnv, preview } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const cache = join(root, 'node_modules', '.cache', 'omniflow-launcher')
const mode = 'production'
const runtimeEnvironment = [process.env.NODE_ENV, process.env.NODE_OPTIONS]
const inventoryFile = '.launcher-assets.json'
const readyMarker = '.launcher-ready'

/**
 * Enumerate build inputs, including untracked source and public files.
 * @param {string} directory - Directory containing build inputs.
 * @returns {Promise<string[]>} Absolute input paths.
 */
async function inputFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const paths = await Promise.all(
    entries.map(entry => {
      const path = join(directory, entry.name)
      return entry.isDirectory() ? inputFiles(path) : path
    }),
  )
  return paths.flat()
}

/**
 * Fingerprint the current frontend sources, Vite configuration and build environment.
 * @returns {Promise<string>} Cache key for a complete production build.
 */
async function buildKey() {
  const rootFiles = await readdir(root)
  const paths = [
    ...rootFiles
      .filter(name =>
        /^(?:index\.html|package(?:-lock)?\.json|vite\.config\..+|tsconfig.*\.json|\.env(?:\.local|\.production(?:\.local)?)?)$/.test(
          name,
        ),
      )
      .map(name => join(root, name)),
    ...(await inputFiles(join(root, 'src'))),
    ...(await inputFiles(join(root, 'public'))),
    fileURLToPath(import.meta.url),
  ].sort()
  const hash = createHash('sha256')
  // Vite expands .env references against process.env, including non-public names.
  const environment = Object.entries(loadEnv(mode, root, 'VITE_')).sort()
  hash.update(
    JSON.stringify([process.version, process.arch, mode, runtimeEnvironment, environment]),
  )

  // Bound outstanding file handles while retaining deterministic ordering.
  for (let offset = 0; offset < paths.length; offset += 64) {
    const batch = paths.slice(offset, offset + 64)
    const contents = await Promise.all(batch.map(path => readFile(path)))
    for (const [index, path] of batch.entries()) {
      const content = contents[index]
      hash.update(JSON.stringify([relative(root, path), content.length]))
      hash.update(content)
    }
  }
  return hash.digest('hex')
}

/**
 * Check that the published HTML and its generated assets are still present.
 * @param {string} directory - Content-addressed build directory.
 * @returns {Promise<boolean>} Whether its Vite HTML entry exists.
 */
async function hasBuild(directory) {
  try {
    if (!(await stat(join(directory, readyMarker))).isDirectory()) return false
    const files = JSON.parse(await readFile(join(directory, inventoryFile), 'utf8'))
    if (typeof files !== 'object' || files === null || !Object.hasOwn(files, 'index.html')) {
      return false
    }
    const valid = await Promise.all(
      Object.entries(files).map(async ([path, size]) => {
        if (path.split(/[\\/]/).some(part => !part || part === '..' || part.includes(':')))
          return false
        const file = await stat(join(directory, path))
        return file.isFile() && file.size === size
      }),
    )
    return valid.every(Boolean)
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR' || error instanceof SyntaxError) {
      return false
    }
    throw error
  }
}

/**
 * Build privately and atomically publish the result so parallel launchers can share it.
 * @returns {Promise<string>} Published output directory.
 */
async function cachedBuild() {
  const key = await buildKey()
  await mkdir(cache, { recursive: true })
  for (const entry of await readdir(cache)) {
    if (entry.startsWith(`${key}-`) && (await hasBuild(join(cache, entry)))) {
      console.log('Reusing cached frontend build.')
      return join(cache, entry)
    }
  }

  // An incomplete generation may still be in use by another launch. Publish to a
  // fresh directory and leave older generations alone.
  const output = await mkdtemp(join(cache, `${key}-`))
  try {
    await build({ root, mode, build: { outDir: output } })
    if ((await buildKey()) !== key) {
      throw new Error('Frontend inputs changed during the build. Run start.bat again.')
    }
    const paths = await inputFiles(output)
    const inventory = await Promise.all(
      paths.map(async path => [relative(output, path), (await stat(path)).size]),
    )
    await writeFile(join(output, inventoryFile), JSON.stringify(Object.fromEntries(inventory)))
    // The marker publishes the generation without moving a directory that Windows may still hold open.
    await mkdir(join(output, readyMarker))
    return output
  } catch (error) {
    await rm(output, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
    throw error
  }
}

const port = Number(process.argv[2])
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('A valid frontend port is required.')
}
const outDir = await cachedBuild()
const server = await preview({
  root,
  mode,
  build: { outDir },
  preview: { host: '127.0.0.1', port, strictPort: true },
})
server.printUrls()
