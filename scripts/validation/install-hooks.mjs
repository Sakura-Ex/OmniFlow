import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

// Explicit opt-in: npm install/CI never changes a developer's hooks configuration.
// Git's Windows autocrlf can otherwise make the shell pass a CR in the message filename.
writeFileSync(
  '.githooks/commit-msg',
  readFileSync('.githooks/commit-msg', 'utf8').replaceAll('\r\n', '\n'),
)
chmodSync('.githooks/commit-msg', 0o755)
execFileSync('git', ['config', '--local', 'core.hooksPath', '.githooks'], {
  cwd: process.cwd(),
  stdio: 'inherit',
  windowsHide: true,
})
console.log('Installed .githooks/commit-msg via local core.hooksPath=.githooks')
