import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { writeFile } from 'node:fs/promises'
const server = await createServer({ configFile: false, resolve: { alias: { '@': fileURLToPath(new URL('../../src', import.meta.url)) } }, server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true } })
try {
  const { recirculationFixture } = await server.ssrLoadModule('/fixtures/compiler/numericalCases.ts')
  const { compileNetwork } = await server.ssrLoadModule('/src/features/calculation/networkCompiler.ts')
  await writeFile(new URL('./numerical-models.json', import.meta.url), JSON.stringify([{ id: 'numeric-recirculation', request: compileNetwork(recirculationFixture()).request, expected: { status: 'success', values: [40, 10, 40] } }], null, 2) + '\n')
} finally { await server.close() }
