// One batch keeps Prettier's async API behind the gate's synchronous boundary.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

/** Hash the exact file contents used by the formatting baseline. */
const sha256 = value => createHash('sha256').update(value).digest('hex')
const { root, files } = JSON.parse(fs.readFileSync(0, 'utf8'))
const configPath = path.join(root, '.prettierrc.json')

try {
  const config = fs.existsSync(configPath) ? fs.readFileSync(configPath) : null
  const prettier = config ? await import('prettier') : null
  if (prettier && prettier.version !== '3.9.10')
    throw new Error(`Expected Prettier 3.9.10, received ${prettier.version}`)
  const result = []
  for (const { file, current, before } of files) {
    const comparison = { mode: 'raw', currentSha256: sha256(current) }
    if (!config) {
      comparison.reason = 'no-prettier-config'
      result.push({ comparison })
      continue
    }
    Object.assign(comparison, {
      version: prettier.version,
      configPath: '.prettierrc.json',
      configSha256: sha256(config),
    })
    try {
      const filepath = path.join(root, file)
      const ignorePath = path.join(root, '.prettierignore')
      const info = await prettier.getFileInfo(filepath, {
        ignorePath: fs.existsSync(ignorePath) ? ignorePath : undefined,
      })
      if (info.ignored) {
        comparison.reason = 'prettier-ignored'
        result.push({ comparison })
        continue
      }
      const options = await prettier.resolveConfig(filepath, {
        config: configPath,
        editorconfig: false,
      })
      comparison.optionsSha256 = sha256(JSON.stringify(options))
      if ((await prettier.format(current, { ...options, filepath })) !== current) {
        comparison.reason = 'current-not-format-clean'
        result.push({ comparison })
        continue
      }
      comparison.mode = 'prettier'
      comparison.baseSha256 = sha256(before)
      // The locked formatter can reflow method chains on its second pass.
      const firstPass = await prettier.format(before, { ...options, filepath })
      result.push({
        before: await prettier.format(firstPass, { ...options, filepath }),
        comparison,
      })
    } catch (error) {
      throw new Error(`${file}: ${error.message}`, { cause: error })
    }
  }
  process.stdout.write(JSON.stringify(result))
} catch (error) {
  process.stderr.write(`Coverage diff formatting failed: ${error.message}\n`)
  process.exitCode = 1
}
