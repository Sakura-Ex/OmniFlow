import { afterEach, assert, expect, it } from 'vitest'
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fixture from '../../fixtures/compat/main-v2-starter.json'
import { convertMainV2, type MainV2Document } from './convertMainV2'
import { readCanvasDocument } from '@/features/file-io/canvasDocument'

const execute = promisify(execFile)
const directories: string[] = []
const main = () => structuredClone(fixture) as MainV2Document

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
  const parsed = readCanvasDocument(JSON.parse(JSON.stringify(document))).document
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
