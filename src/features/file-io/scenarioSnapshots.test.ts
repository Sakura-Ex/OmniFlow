import { fixtureValue } from '../../../fixtures/assertions'
import { recipeNode } from '../../../fixtures/graphNodes'
import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import Dexie from 'dexie'
import { db } from '@/common/db/omniflowDb'
import { compileNetwork } from '@/features/calculation/networkCompiler'
import { captureDocument } from './captureDocument'
import { readCanvasDocument } from './canvasDocument'
import { CANVAS_DOCUMENT_VERSION } from './compactDocument'
import costDocument from '../../../fixtures/canvas/cost-alternatives.json'
import {
  compareScenarioConditionDetails,
  compareScenarioConditions,
  createScenarioSnapshot,
  listScenarioSnapshots,
  readScenarioSnapshot,
  saveScenarioSnapshot,
  scenarioCalculationInput,
} from './scenarioSnapshots'

beforeEach(async () => {
  await db.savedScenarios.clear()
})

it('adds scenario storage to an older database without losing existing library records', async () => {
  const previousSchema = Object.fromEntries(
    db.tables
      .filter(table => table.name !== 'savedScenarios')
      .map(table => [
        table.name,
        [table.schema.primKey.src, ...table.schema.indexes.map(index => index.src)].join(','),
      ]),
  )
  await db.delete()
  const old = new Dexie(db.name)
  old.version(2).stores(previousSchema)
  await old.open()
  const marker = { id: 'retained-import', createdAt: '2026-01-01T00:00:00.000Z' }
  await old.table('recipeLibraryImports').add(marker)
  old.close()
  await db.open()
  expect(await db.recipeLibraryImports.get(marker.id)).toEqual(marker)
  const snapshot = createScenarioSnapshot(
    'After upgrade',
    readCanvasDocument(costDocument).document,
  )
  await saveScenarioSnapshot(snapshot)
  expect((await listScenarioSnapshots()).snapshots).toEqual([snapshot])
})

it('stores compact independent inputs and reconstructs the same calculation without stored results', async () => {
  const current = captureDocument()
  const { document } = readCanvasDocument(costDocument)
  const expected = compileNetwork({
    nodes: document.ui.nodes,
    edges: document.ui.edges,
    recipes: document.domain.recipes,
    configuration: document.networkConfiguration,
    environment: document.environment,
    requestId: 'before',
    documentRevision: 0,
  })
  const recipeView = recipeNode(fixtureValue(document.ui.nodes[0]))
  recipeView.data = { ...recipeView.data, utilization: 0.5, machines_actual: 99 }
  const snapshot = createScenarioSnapshot('  Baseline  ', document)
  expect(snapshot.name).toBe('Baseline')
  expect(snapshot.document.version).toBe(CANVAS_DOCUMENT_VERSION)
  expect(JSON.stringify(snapshot.document)).not.toContain('machines_actual')
  expect(JSON.stringify(snapshot.document)).not.toContain('utilization')
  const saving = saveScenarioSnapshot(snapshot)
  snapshot.name = 'later edit'
  fixtureValue(document.domain.recipes.r).duration_seconds = 999
  await saving
  const read = await listScenarioSnapshots()
  expect(read.issues).toEqual([])
  expect(fixtureValue(read.snapshots[0]).name).toBe('Baseline')
  const rebuilt = scenarioCalculationInput(fixtureValue(read.snapshots[0]), 'after')
  expect(compileNetwork(rebuilt).fingerprint).toBe(expected.fingerprint)
  fixtureValue(rebuilt.recipes.r).duration_seconds = 100
  expect(
    fixtureValue(scenarioCalculationInput(fixtureValue(read.snapshots[0]), 'again').recipes.r)
      .duration_seconds,
  ).toBe(1)
  expect(captureDocument()).toEqual(current)
})

it('retries the same identity idempotently and refuses conflicting replacement', async () => {
  const snapshot = createScenarioSnapshot('Original', readCanvasDocument(costDocument).document)
  await Promise.all([saveScenarioSnapshot(snapshot), saveScenarioSnapshot(snapshot)])
  expect(await db.savedScenarios.count()).toBe(1)
  await expect(saveScenarioSnapshot({ ...snapshot, name: 'Changed' })).rejects.toThrow(
    'different content',
  )
  expect((await listScenarioSnapshots()).snapshots[0]).toEqual(snapshot)
})

it.each([2, 3, 4, 5, 6, 7, 8])(
  'rejects unsupported document version %s in saved scenarios',
  async version => {
    const snapshot = createScenarioSnapshot('Original', readCanvasDocument(costDocument).document)
    const unsupported = { ...snapshot, document: { ...snapshot.document, version } }
    await db.savedScenarios.add(unsupported)
    expect(() => readScenarioSnapshot(unsupported)).toThrow()
    const listed = await listScenarioSnapshots()
    expect(listed.snapshots).toEqual([])
    expect(listed.issues.map(issue => issue.id)).toEqual([snapshot.id])
    expect(await db.savedScenarios.count()).toBe(1)
  },
)

it('isolates damaged records without deleting them or blocking valid snapshots', async () => {
  const snapshot = createScenarioSnapshot('Valid', readCanvasDocument(costDocument).document)
  await saveScenarioSnapshot(snapshot)
  await db.savedScenarios.add({
    id: 'damaged',
    name: 'Unreadable',
    createdAt: snapshot.createdAt,
    document: { version: 999 },
  })
  const result = await listScenarioSnapshots()
  expect(result.snapshots).toEqual([snapshot])
  expect(result.issues.map(issue => issue.id)).toEqual(['damaged'])
  expect(await db.savedScenarios.count()).toBe(2)
  expect(() => createScenarioSnapshot(' ', readCanvasDocument(costDocument).document)).toThrow()
  expect(() => readScenarioSnapshot({ ...snapshot, createdAt: 'invalid' })).toThrow()
})

it.each([
  { label: 'missing date', metadata: { name: 'Damaged' } },
  { label: 'null date', metadata: { name: 'Damaged', createdAt: null } },
  { label: 'boolean date', metadata: { name: 'Damaged', createdAt: false } },
  { label: 'object date', metadata: { name: 'Damaged', createdAt: {} } },
  { label: 'invalid date string', metadata: { name: 'Damaged', createdAt: 'not-a-date' } },
  { label: 'invalid name', metadata: { name: null, createdAt: '2026-01-01T00:00:00.000Z' } },
])('reports $label even when the secondary date index omits the record', async ({ metadata }) => {
  const snapshot = createScenarioSnapshot('Healthy', readCanvasDocument(costDocument).document)
  const damaged = { id: 'damaged', ...metadata, document: snapshot.document }
  // A persisted record is untrusted even when current writers use stricter types.
  const records = db.table<
    { id: string; name: unknown; createdAt?: unknown; document: unknown },
    string
  >('savedScenarios')
  await records.bulkAdd([snapshot, damaged])
  const before = await records.toArray()
  const result = await listScenarioSnapshots()
  expect(result.snapshots).toEqual([snapshot])
  expect(result.issues).toHaveLength(1)
  expect(result.issues[0]?.id).toBe('damaged')
  expect(result.issues[0]?.message).toEqual(expect.any(String))
  expect(result.issues[0]?.message.length).toBeGreaterThan(0)
  expect(await records.toArray()).toEqual(before)
})

it.each([
  ['2026-01-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z', '2026-03-01T00:00:00.000Z'],
  ['2026-01-01T00:00:00Z', '2026-01-01T00:00:00.0001Z', '2026-01-01T00:00:00.1Z'],
  ['2026-01-01T00:00Z', '2026-01-01T00:00:00.0001Z', '2026-01-01T00:00:01Z'],
])(
  'orders validated snapshots newest first across date precisions (%s, %s, %s)',
  async (oldest, middle, newest) => {
    const document = createScenarioSnapshot(
      'Template',
      readCanvasDocument(costDocument).document,
    ).document
    const snapshots = [
      { id: 'middle', name: 'Middle', createdAt: middle, document },
      { id: 'oldest', name: 'Oldest', createdAt: oldest, document },
      { id: 'newest', name: 'Newest', createdAt: newest, document },
    ]
    await db.savedScenarios.bulkAdd(snapshots)
    const result = await listScenarioSnapshots()
    expect(result.snapshots.map(snapshot => snapshot.id)).toEqual(['newest', 'middle', 'oldest'])
    expect(result.issues).toEqual([])
  },
)

it('propagates write failures without altering document state or retained snapshots', async () => {
  const current = captureDocument(),
    first = createScenarioSnapshot('First', readCanvasDocument(costDocument).document)
  await saveScenarioSnapshot(first)
  const write = vi
    .spyOn(db.savedScenarios, 'add')
    .mockRejectedValueOnce(new Error('storage unavailable'))
  await expect(
    saveScenarioSnapshot(
      createScenarioSnapshot('Second', readCanvasDocument(costDocument).document),
    ),
  ).rejects.toThrow('storage unavailable')
  write.mockRestore()
  expect((await listScenarioSnapshots()).snapshots).toEqual([first])
  expect(captureDocument()).toEqual(current)
})

it('breaks equal creation-time ties by descending identity regardless of timestamp precision', async () => {
  const document = createScenarioSnapshot(
    'Template',
    readCanvasDocument(costDocument).document,
  ).document
  const snapshots = [
    { id: 'a', name: 'Seconds', createdAt: '2026-01-01T00:00:00Z', document },
    { id: 'z', name: 'Minutes', createdAt: '2026-01-01T00:00Z', document },
    { id: 'm', name: 'Fraction', createdAt: '2026-01-01T00:00:00.0000Z', document },
  ]
  await db.savedScenarios.bulkAdd(snapshots)
  const result = await listScenarioSnapshots()
  expect(result.issues).toEqual([])
  expect(result.snapshots).toEqual([snapshots[1], snapshots[2], snapshots[0]])
})

it('compares saved inputs independently of snapshot metadata and isolates layout changes', () => {
  const current = captureDocument()
  const baseline = createScenarioSnapshot('Baseline', readCanvasDocument(costDocument).document)
  const identical = createScenarioSnapshot(
    'Renamed copy',
    readCanvasDocument(costDocument).document,
  )
  expect(compareScenarioConditions(baseline, identical)).toEqual([])
  const { document } = readCanvasDocument(costDocument)
  fixtureValue(document.ui.nodes[0]).position.x += 100
  const moved = createScenarioSnapshot('Moved', document)
  expect(compareScenarioConditions(baseline, moved)).toEqual([
    { category: 'nodes', id: fixtureValue(document.ui.nodes[0]).id, kind: 'changed' },
  ])
  expect(compileNetwork(scenarioCalculationInput(baseline, 'before')).fingerprint).toBe(
    compileNetwork(scenarioCalculationInput(moved, 'after')).fingerprint,
  )
  fixtureValue(document.domain.recipes.r).base_duration_seconds = 2
  const changed = compareScenarioConditions(moved, createScenarioSnapshot('Slower', document))
  expect(changed).toContainEqual({ category: 'recipes', id: 'r', kind: 'changed' })
  expect(captureDocument()).toEqual(current)
})

it('distinguishes removed and added connections and policy changes', () => {
  const { document } = readCanvasDocument(costDocument)
  const baseline = createScenarioSnapshot('Baseline', document)
  const original = fixtureValue(document.ui.edges[0])
  document.ui.edges[0] = { ...original, id: 'replacement-edge' }
  document.networkConfiguration.machines['r'] = { installed: null, operatingUpper: 20 }
  const differences = compareScenarioConditions(
    baseline,
    createScenarioSnapshot('Changed', document),
  )
  expect(differences).toContainEqual({ category: 'edges', id: original.id, kind: 'removed' })
  expect(differences).toContainEqual({ category: 'edges', id: 'replacement-edge', kind: 'added' })
  expect(differences).toContainEqual({ category: 'machines', id: 'r', kind: 'added' })
})

it('shows exact machine bound changes and distinguishes absent policies from explicit nulls', () => {
  const { document } = readCanvasDocument(costDocument)
  const missing = createScenarioSnapshot('Missing policy', document)
  document.networkConfiguration.machines.r = { installed: null, operatingUpper: null }
  const unlimited = createScenarioSnapshot('Unlimited', document)
  const added = fixtureValue(
    compareScenarioConditionDetails(missing, unlimited).find(item => item.category === 'machines'),
  )
  expect(added.fields).toEqual([
    { path: ['installed'], baseline: undefined, candidate: null },
    { path: ['operatingUpper'], baseline: undefined, candidate: null },
  ])
  document.networkConfiguration.machines.r.operatingUpper = 3
  const candidate = createScenarioSnapshot('Bounded', document)
  expect(compareScenarioConditionDetails(unlimited, candidate)).toEqual([
    {
      category: 'machines',
      id: 'r',
      kind: 'changed',
      fields: [{ path: ['operatingUpper'], baseline: null, candidate: 3 }],
    },
  ])
})

it('compares recipe source fields once without generated payloads or shared-definition references', () => {
  const { document } = readCanvasDocument(costDocument)
  const baseline = createScenarioSnapshot('Before', document)
  fixtureValue(document.domain.recipes.r).base_duration_seconds = 2
  fixtureValue(fixtureValue(document.domain.recipes.r).base_inputs[0]).amount = 2
  const changes = compareScenarioConditionDetails(
    baseline,
    createScenarioSnapshot('After', document),
  )
  const fields = fixtureValue(
    changes.find(item => item.category === 'recipes' && item.id === 'r'),
  ).fields
  expect(fields).toEqual([
    { path: ['duration_seconds'], baseline: 1, candidate: 2 },
    { path: ['inputs', '0', 'amount'], baseline: 1, candidate: 2 },
  ])
  expect(JSON.stringify(changes)).not.toContain('_computed')
  expect(JSON.stringify(changes)).not.toContain('base_inputs')
  expect(JSON.stringify(changes)).not.toContain('definition')
})

it('rejects a broken recipe definition reference through the scenario comparison entry', () => {
  const baseline = createScenarioSnapshot('Baseline', readCanvasDocument(costDocument).document)
  const damaged = structuredClone(baseline)
  fixtureValue(Object.values(damaged.document.domain.recipes)[0]).definition = 'missing-definition'
  expect(() => readScenarioSnapshot(damaged)).toThrow(
    'Missing recipe definition: missing-definition',
  )
  expect(() => compareScenarioConditionDetails(baseline, damaged)).toThrow(
    'Missing recipe definition: missing-definition',
  )
})

it('ignores definition alias changes and retains arbitrary extension input paths', () => {
  const baseline = createScenarioSnapshot('Before', readCanvasDocument(costDocument).document),
    alias = structuredClone(baseline)
  const instance = fixtureValue(alias.document.domain.recipes.r),
    previous = instance.definition
  alias.document.domain.definitions['renamed-definition'] = fixtureValue(
    alias.document.domain.definitions[previous],
  )
  Reflect.deleteProperty(alias.document.domain.definitions, previous)
  instance.definition = 'renamed-definition'
  expect(compareScenarioConditionDetails(baseline, alias)).toEqual([])
  instance.metadata.extension = { nested: { enabled: false, label: '' } }
  const fields = fixtureValue(
    compareScenarioConditionDetails(baseline, alias).find(item => item.category === 'recipes'),
  ).fields
  expect(fields).toContainEqual({
    path: ['metadata', 'extension', 'nested', 'enabled'],
    baseline: undefined,
    candidate: false,
  })
  expect(fields).toContainEqual({
    path: ['metadata', 'extension', 'nested', 'label'],
    baseline: undefined,
    candidate: '',
  })
})
