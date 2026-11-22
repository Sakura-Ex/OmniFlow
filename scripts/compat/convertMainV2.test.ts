import { afterEach, assert, expect, it } from 'vitest'
import { copyFile, mkdir, readFile, realpath, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import fixture from '../../fixtures/compat/main-v2-starter.json'
import chestLine from '../../fixtures/compat/main-v2-chest-line.json'
import convertedChestLine from '../../fixtures/documents/main-v2-chest-line-converted.json?raw'
import { convertMainV2, type MainV2Document } from './convertMainV2'
import { compileNetwork } from '@/features/calculation/networkCompiler'
import {
  encodeCanvasDocument,
  readCanvasDocument,
  type ParsedCanvasDocument,
} from '@/features/file-io/canvasDocument'

const execute = promisify(execFile)
const directories: string[] = []
/** Clone the legacy document so each test owns its edits. */
const main = () => structuredClone(fixture) as MainV2Document
/** Compile the imported graph using its restored environment and routing. */
const compile = ({ ui, domain, environment, networkConfiguration }: ParsedCanvasDocument) =>
  compileNetwork({
    nodes: ui.nodes,
    edges: ui.edges,
    recipes: domain.recipes,
    environment,
    configuration: networkConfiguration,
    requestId: 'main-v2-compatibility',
    documentRevision: 0,
  })

it.each(['node', 'orphan-recipe'] as const)(
  'rejects reserved %s identities before legacy conversion can discard them',
  location => {
    const input = main()
    if (location === 'node') {
      const [node] = input.ui.nodes
      assert.isDefined(node)
      node.id = '__proto__'
    } else {
      const [recipe] = Object.values(input.domain.recipes)
      assert.isDefined(recipe)
      input.domain.recipes = { ...input.domain.recipes, ['__proto__']: recipe }
    }
    const json: unknown = JSON.parse(JSON.stringify(input))
    expect(() => convertMainV2(json)).toThrow('Unsupported identity: __proto__')
  },
)
afterEach(async () => {
  const temporaryRoot = path.resolve(tmpdir())
  for (const directory of directories.splice(0)) {
    const resolved = path.resolve(directory),
      relative = path.relative(temporaryRoot, resolved)
    if (
      !relative ||
      relative.startsWith('..') ||
      path.isAbsolute(relative) ||
      !path.basename(resolved).startsWith('omniflow-main-compat-')
    )
      throw new Error('Refusing to remove an unexpected compatibility-test directory')
    await rm(resolved, { recursive: true, force: true })
  }
})

it('converts the real main starter export into a file accepted by the current-only loader', () => {
  const original = main(),
    before = structuredClone(original)
  const { document, warnings } = convertMainV2(original)
  expect(document.version).toBe('1.0.0')
  expect(original).toEqual(before)
  const saved = JSON.stringify(document, null, 2) + '\n'
  expect(createHash('sha256').update(saved).digest('hex')).toBe(
    'd29c8214640ebc90ae428ac99a06f6ce9e3a56abe50b0f7b57ba6a18e840a29b',
  )
  const { document: parsed, warnings: readWarnings } = readCanvasDocument(JSON.parse(saved))
  expect(readWarnings).toEqual([])
  const resaved = JSON.stringify(encodeCanvasDocument(parsed), null, 2) + '\n'
  expect(resaved).toBe(saved)
  expect(readCanvasDocument(JSON.parse(resaved))).toStrictEqual({
    document: parsed,
    warnings: readWarnings,
  })
  expect(parsed.ui.nodes.map(node => node.id)).toEqual(original.ui.nodes.map(node => node.id))
  expect(parsed.ui.edges).toHaveLength(original.ui.edges.length)
  expect(parsed.domain.recipes['node-1'].recipe_type_id).toBe('gt_electric')
  expect(parsed.domain.recipes['node-1'].recipe_type_parameters).toEqual({ eu_per_tick: 32 })
  expect(parsed.domain.recipes['node-1'].base_utility_inputs![0]).toMatchObject({
    portId: 'utility-gt_energy',
    unit: [{ baseUnitId: 'EU', exponent: 1 }],
  })
  expect(parsed.ui.edges[0]).toMatchObject({ sourceHandle: 'endpoint:0', targetHandle: 'input:0' })
  expect(Object.keys(parsed.networkConfiguration.ports)).toHaveLength(2)
  expect(warnings.join('\n')).toContain('20 TPS')
  expect(warnings.join('\n')).toContain('implicit Global/Void')
  expect(warnings.join('\n')).toContain('minimum delivery')
  expect(() => compile(parsed)).toThrow(new Error('node-3: 供电不足，请提高能源仓电压或数量。'))
})

it('regenerates the chest-line document and compiles the same LP after saving and reopening', () => {
  const { document } = convertMainV2(chestLine)
  const saved = JSON.stringify(document, null, 2) + '\n'
  expect(convertedChestLine.replaceAll('\r\n', '\n')).toBe(saved)
  const converted = readCanvasDocument(document)
  const reopened = readCanvasDocument(JSON.parse(convertedChestLine))
  expect(reopened).toStrictEqual(converted)
  expect(JSON.stringify(encodeCanvasDocument(reopened.document), null, 2) + '\n').toBe(saved)
  expect(compile(reopened.document).request).toStrictEqual(compile(converted.document).request)
})

it('converts actual main archetype/hardware fields and old string modifier states before current normalization', () => {
  const original = main(),
    input = original.domain.recipes['node-1']
  input.archetype_id = 'gt_electric'
  input.hardware_specs = { energyHatches: [{ tier: 'MV', amps: 2 }] }
  input.active_modifiers = ['gt_overclocker']
  input.modifier_states = { '0': { perfectOverclock: true } }
  input.base_inputs = []
  const converted = readCanvasDocument(convertMainV2(original).document).document.domain.recipes[
    'node-1'
  ]
  expect(converted.recipe_type_configuration).toEqual(input.hardware_specs)
  expect(converted.active_modifiers).toEqual([
    {
      instance_id: 'main:gt_overclocker:0',
      definition_id: 'gt_overclocker',
      uiState: { perfectOverclock: true },
    },
  ])
  expect(converted.base_inputs).toHaveLength(input.inputs.length)
})

it('preserves supported fixed utility edits and explicitly identifies unresolved duplicate-resource handles', () => {
  const original = main(),
    input = original.domain.recipes['node-1']
  input.base_utility_inputs = [
    {
      id: 'gt_eu',
      category: 'energy',
      amount: 16,
      time_base: 'rate_per_tick',
      routing_mode: 'global',
      is_utility: true,
      utility_type: 'energy:gt_eu',
      _uid: 'utility-gt_energy',
    },
  ]
  input.inputs.push({ ...input.inputs[0], _uid: 'second-water' })
  const { document, warnings } = convertMainV2(original)
  const parsed = readCanvasDocument(document).document
  expect(
    parsed.domain.recipes['node-1'].recipe_type_utility_overrides?.['utility-gt_energy'],
  ).toMatchObject({ amount: 16 })
  expect(parsed.ui.edges[0].data?.portIssue).toContain('ambiguous')
  expect(warnings.some(warning => warning.includes('requires manual repair'))).toBe(true)
})

it.each([1, 3, 4, 5, 6, 7, 8, '1.0.0', 'future'])(
  'rejects unsupported or development document version %s',
  version => {
    expect(() => convertMainV2({ ...main(), version })).toThrow()
  },
)

it('rejects development recipe aliases, unknown modifiers, orphan recipes and unrecoverable custom categories', () => {
  const development = main()
  Object.assign(development.domain.recipes['node-1'], { recipe_type_id: 'gt_electric' })
  expect(() => convertMainV2(development)).toThrow()
  const unknown = main()
  unknown.domain.recipes['node-1'].active_modifiers = ['unknown-main-plugin']
  expect(() => convertMainV2(unknown)).toThrow('Unknown main modifier')
  const orphan = main()
  orphan.domain.recipes.orphan = orphan.domain.recipes['node-1']
  expect(() => convertMainV2(orphan)).toThrow('orphan recipe')
  const custom = main()
  custom.domain.recipes['node-1'].inputs[0].category = 'unsaved-custom-unit'
  expect(() => convertMainV2(custom)).toThrow('no saved unit registry')
})

it('runs the standalone CLI on real main data and never overwrites its input or an existing output', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'omniflow-main-compat-'))
  directories.push(directory)
  const input = path.join(directory, 'input.json'),
    output = path.join(directory, 'current.json')
  const original = JSON.stringify(main())
  await writeFile(input, original)
  const result = await execute(process.execPath, ['scripts/compat/main-v2.mjs', input, output])
  expect(result.stderr).toContain('WARNING:')
  const saved = await readFile(output, 'utf8')
  expect(saved).toBe(JSON.stringify(convertMainV2(fixture).document, null, 2) + '\n')
  expect(readCanvasDocument(JSON.parse(saved)).document.ui.nodes).toHaveLength(
    fixture.ui.nodes.length,
  )
  await expect(
    execute(process.execPath, ['scripts/compat/main-v2.mjs', input, input]),
  ).rejects.toThrow()
  await expect(
    execute(process.execPath, ['scripts/compat/main-v2.mjs', input, output]),
  ).rejects.toThrow()
  expect(await readFile(input, 'utf8')).toBe(original)
  expect(await readFile(output, 'utf8')).toBe(saved)
  const unsupported = path.join(directory, 'unsupported.json'),
    rejected = path.join(directory, 'rejected.json')
  await writeFile(unsupported, JSON.stringify({ ...main(), version: 8 }))
  await expect(
    execute(process.execPath, ['scripts/compat/main-v2.mjs', unsupported, rejected]),
  ).rejects.toThrow('Only main version 2')
  await expect(readFile(rejected)).rejects.toThrow()
}, 60000)

it('runs the standalone SSR conversion without scanning unrelated browser entries', async () => {
  const root = await realpath(fileURLToPath(new URL('../../', import.meta.url)))
  const artifacts = path.join(root, 'artifacts')
  await mkdir(artifacts, { recursive: true })
  if ((await realpath(artifacts)) !== artifacts) throw new Error('Unexpected artifacts path')
  const project = await mkdtemp(path.join(artifacts, 'compat-cli-'))
  if (path.dirname(await realpath(project)) !== artifacts)
    throw new Error('Unexpected CLI fixture path')
  try {
    const scripts = path.join(project, 'scripts', 'compat')
    const src = path.join(project, 'src')
    await mkdir(scripts, { recursive: true })
    await mkdir(src)
    await copyFile(
      path.join(root, 'scripts', 'compat', 'main-v2.mjs'),
      path.join(scripts, 'main-v2.mjs'),
    )
    await copyFile(path.join(root, 'vite.config.ts'), path.join(project, 'vite.config.ts'))
    await writeFile(path.join(project, 'package.json'), '{"type":"module"}')
    await writeFile(path.join(project, 'input.json'), '{"version":2}')
    await writeFile(
      path.join(project, 'unrelated.html'),
      '<script type="module">import "unresolved-compat-browser-only"</script>',
    )
    await writeFile(path.join(src, 'document.ts'), 'export const document = { version: "1.0.0" }')
    await writeFile(
      path.join(scripts, 'convertMainV2.ts'),
      `import { document } from '@/document'
export const convertMainV2 = () => ({ document, warnings: [] })`,
    )

    const result = await execute(
      process.execPath,
      ['scripts/compat/main-v2.mjs', 'input.json', 'output.json'],
      { cwd: project, env: { ...process.env, DEBUG: 'vite:deps' }, timeout: 10000 },
    )
    expect(result.stderr).not.toContain('scanning for dependencies')
    expect(result.stderr).not.toContain('unresolved-compat-browser-only')
    expect(JSON.parse(await readFile(path.join(project, 'output.json'), 'utf8'))).toEqual({
      version: '1.0.0',
    })
  } finally {
    await rm(project, { recursive: true, force: true })
  }
}, 15000)
