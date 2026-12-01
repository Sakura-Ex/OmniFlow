// Frontend classification remains unchanged. Classification is conservative: TSX and hooks remain application
// logic unless a reviewed, exact presentation-only exception is added here.
const freeze = value => {
  for (const child of Object.values(value)) if (child && typeof child === 'object') freeze(child)
  return Object.freeze(value)
}

export const policy = freeze({
  version: 1,
  diffMinimum: 85,
  coreDiffMinimum: 100,
  maximumOverallDrop: 0.5,
  targets: { core: { branches: [90, 100], mutation: true }, application: { lines: [75, 85], branches: [75, 85] }, integration: { lines: [50, 70], branches: [50, 70] }, presentation: { lines: [0, 30] } },
  presentationFiles: [],
})

export const isSource = file => /^src\/.*\.(ts|tsx)$/.test(file) && !/\.(test|spec)\.(ts|tsx)$|\.d\.ts$/.test(file)

export const isBackendSource = file => /^backend\/.*\.py$/.test(file) && !/^backend\/(tests|benchmarks)\//.test(file)

export function layerFor(file) {
  if (isBackendSource(file)) return 'core'
  if (policy.presentationFiles.includes(file)) return 'presentation'
  if (/\/db\/|\/(calculationClient|calculationTransport|recoveryWriter|localPreferences)\.[^.]+$/.test(file)) return 'integration'
  if (file.endsWith('.tsx') || /^src\/(app|hooks)\//.test(file) || /\/hooks\/|\/use[A-Z]|\.store\.|\/contexts\//.test(file)) return 'application'
  // Domain helpers and pure functions default to the strongest requirement.
  return 'core'
}
