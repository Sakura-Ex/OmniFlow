// Prettier 3.9.10 can reflow method chains on pass two; see docs/testing.md.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../node_modules/prettier/bin/prettier.cjs', import.meta.url))
for (let pass = 0; pass < 2; pass++) {
  const result = spawnSync(process.execPath, [cli, '--write', ...process.argv.slice(2)], {
    stdio: 'inherit',
  })
  if (result.error) console.error(result.error.message)
  if (result.error || result.status !== 0) process.exit(result.status ?? 1)
}
