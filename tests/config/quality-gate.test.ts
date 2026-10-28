import { expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))

it.each(['src/nonexistent-quality-gate.test.ts', 'src/../tests/config/eslint-boundaries.test.ts'])(
  'fails visibly instead of silently omitting a requested test: %s', selected => {
    const artifacts = path.join(root, 'artifacts')
    mkdirSync(artifacts, { recursive: true })
    const output = mkdtempSync(path.join(artifacts, 'quality-contract-'))
    if (!output.startsWith(artifacts + path.sep)) throw new Error('Unexpected test output directory')
    try {
      const result = spawnSync(process.execPath, ['scripts/quality-gate.mjs', '--test', selected, '--output', output],
        { cwd: root, encoding: 'utf8' })
      expect(result.status).toBe(1)
      const report = JSON.parse(readFileSync(path.join(output, 'summary.json'), 'utf8'))
      expect(report).toMatchObject({ status: 'fail', phase: 'tool-error' })
      expect(report.error).toBeTruthy()
    } finally {
      // mkdtemp is constrained to this workspace's disposable artifact directory.
      rmSync(output, { recursive: true, force: true })
    }
  },
)
