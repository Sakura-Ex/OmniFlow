import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfigFromFile, runnerImport } from 'vite'

try {
  const [input, output, ...extra] = process.argv.slice(2)
  if (!input || !output || extra.length)
    throw new Error('Usage: node scripts/compat/main-v2.mjs INPUT.json OUTPUT.json')
  if (path.resolve(input) === path.resolve(output))
    throw new Error('Input and output must be different paths; the original is never overwritten.')
  const existing = await fs.lstat(output).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (existing)
    throw new Error(
      'Output already exists; choose a new path. Existing files are never overwritten.',
    )
  const payload = JSON.parse(await fs.readFile(input, 'utf8'))
  if (payload?.version !== 2) throw new Error('Only main version 2 is supported by this converter.')
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const config = await loadConfigFromFile(
    { command: 'serve', mode: 'development' },
    path.join(root, 'vite.config.ts'),
  )
  const {
    module: { convertMainV2 },
  } = await runnerImport(path.join(root, 'scripts/compat/convertMainV2.ts'), {
    root,
    resolve: config?.config.resolve,
  })
  const result = convertMainV2(payload)
  // Exclusive creation also rejects aliases/symlinks to existing input files.
  await fs.writeFile(output, JSON.stringify(result.document, null, 2) + '\n', { flag: 'wx' })
  for (const warning of result.warnings) process.stderr.write(`WARNING: ${warning}\n`)
  process.stdout.write(`Converted main v2 to ${result.document.version}: ${path.resolve(output)}\n`)
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
}
