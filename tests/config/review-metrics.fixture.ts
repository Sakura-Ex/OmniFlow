import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach } from 'vitest'

const repository = path.resolve(import.meta.dirname, '../..')
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

/** Create the temporary repository used by review metric tests. */
export function fixture(files: Record<string, string> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'omniflow metrics '))
  roots.push(root)
  /** Write a nested file into the metrics fixture. */
  const write = (name: string, value: string) => {
    const file = path.join(root, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, value)
  }
  for (const name of [
    'structure-ratchet.mjs',
    'structure-metrics.mjs',
    'production-source-paths.mjs',
    'get-state-calls.mjs',
  ]) {
    const file = `scripts/validation/${name}`
    write(file, fs.readFileSync(path.join(repository, file), 'utf8'))
  }
  fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true })
  for (const dependency of ['typescript', 'prettier']) {
    fs.symlinkSync(
      path.join(repository, 'node_modules', dependency),
      path.join(root, 'node_modules', dependency),
      'junction',
    )
  }
  write(
    'tsconfig.app.json',
    JSON.stringify({
      compilerOptions: {
        target: 'es2023',
        module: 'esnext',
        moduleResolution: 'bundler',
        jsx: 'preserve',
        types: [],
      },
      include: ['src'],
    }),
  )
  write('src/app/components/MenuBar.tsx', 'export type MenuBarProps = { save: () => void }')
  for (const [name, text] of Object.entries(files)) write(name, text)
  return { root, write }
}

export const html =
  '<script type="module" src="/assets/entry.js"></script><link rel="stylesheet" href="/assets/entry.css">'
export const buildFiles = {
  'dist/index.html': html,
  'dist/assets/entry.js': 'console.log("initial")',
  'dist/assets/entry.css': 'body{color:red}',
}
