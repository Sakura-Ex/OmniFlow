import 'fake-indexeddb/auto'
import { fixtureValue } from '../../../fixtures/assertions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { db } from '@/common/db/omniflowDb'
import exampleJson from '../../../fixtures/recipes/basic-library.json?raw'
import exampleFixture from '../../../fixtures/recipes/basic-library.json'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { captureDocument } from '@/features/file-io/captureDocument'
import { readCanvasDocument } from '@/features/file-io/canvasDocument'
import { captureDocumentSnapshot, restoreSnapshot } from '@/features/canvas/hooks/useUndoRedo'
import { createHistory } from '@/common/utils/history'
import { parseRecipePackage } from './recipePackage'
import {
  commitRecipeImport,
  currentLibraryEntries,
  previewRecipeImport,
  readRecipeLibrary,
} from './library'
import {
  applyRecipeInstantiation,
  commitRecipeInstantiation,
  previewRecipeInstantiation,
} from './instantiation'

const initial = {
  canvas: useCanvasStore.getState(),
  recipes: useRecipeStore.getState(),
  settings: useSettingsStore.getState(),
  registry: useGlobalResourceTable.getState(),
}
/**
 * Parse the example package into library candidates for instantiation tests.
 * @returns The candidates from an import preview against an empty library.
 */
const entries = () =>
  previewRecipeImport(fixtureValue(parseRecipePackage(exampleJson).package), [], {
    entries: [],
    heads: [],
    issues: [],
    storage: { entryIds: [], sourceKeys: [] },
  }).rows.map(row => row.candidate)
beforeEach(async () => {
  await db.recipeLibraryEntries.clear()
  await db.recipeLibraryHeads.clear()
  await db.recipeLibraryImports.clear()
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
})

it('rechecks library sources before insertion but permits unrelated library additions', async () => {
  const accept = { 'crush-ore': 'accept', 'electric-smelting': 'accept' } as const
  await commitRecipeImport(
    previewRecipeImport(
      fixtureValue(parseRecipePackage(exampleJson).package),
      [],
      await readRecipeLibrary(),
    ),
    accept,
    false,
  )
  const plan = previewRecipeInstantiation(currentLibraryEntries(await readRecipeLibrary()), {
    x: 0,
    y: 0,
  })
  const changed = structuredClone(exampleFixture)
  changed.recipes = changed.recipes.map((recipe, index) =>
    index === 0 ? { ...recipe, duration_seconds: 10 } : recipe,
  )
  await commitRecipeImport(
    previewRecipeImport(
      fixtureValue(parseRecipePackage(JSON.stringify(changed)).package),
      [],
      await readRecipeLibrary(),
    ),
    accept,
    false,
  )
  const before = captureDocument()
  /**
   * Run the supplied mutation immediately in the test.
   * @param action - Action issued by the component through the injected callback.
   * @returns {void}
   */
  const commit = vi.fn((action: () => void) => action())
  await expect(commitRecipeInstantiation(plan, commit)).rejects.toThrow('库内容已改变')
  expect(commit).not.toHaveBeenCalled()
  expect(captureDocument()).toEqual(before)
  const fresh = previewRecipeInstantiation(currentLibraryEntries(await readRecipeLibrary()), {
    x: 0,
    y: 0,
  })
  changed.source.id = 'unrelated:source'
  await commitRecipeImport(
    previewRecipeImport(
      fixtureValue(parseRecipePackage(JSON.stringify(changed)).package),
      [],
      await readRecipeLibrary(),
    ),
    accept,
    false,
  )
  await commitRecipeInstantiation(fresh, commit)
  expect(commit).toHaveBeenCalledTimes(1)
  expect(useCanvasStore.getState().nodes).toHaveLength(2)
  await expect(commitRecipeInstantiation(fresh, commit)).rejects.toThrow('画布已改变')
})

it('keeps inserted recipes independent of later library updates and reopens without the library', async () => {
  const accept = { 'crush-ore': 'accept', 'electric-smelting': 'accept' } as const
  await commitRecipeImport(
    previewRecipeImport(
      fixtureValue(parseRecipePackage(exampleJson).package),
      [],
      await readRecipeLibrary(),
    ),
    accept,
    false,
  )
  const plan = previewRecipeInstantiation(currentLibraryEntries(await readRecipeLibrary()), {
    x: 0,
    y: 0,
  })
  await commitRecipeInstantiation(plan, action => action())
  const saved = captureDocument()
  const changed = structuredClone(exampleFixture)
  changed.recipes = changed.recipes.map((recipe, index) =>
    index === 0 ? { ...recipe, duration_seconds: 10 } : recipe,
  )
  await commitRecipeImport(
    previewRecipeImport(
      fixtureValue(parseRecipePackage(JSON.stringify(changed)).package),
      [],
      await readRecipeLibrary(),
    ),
    accept,
    false,
  )
  expect(captureDocument()).toEqual(saved)
  await db.recipeLibraryEntries.clear()
  await db.recipeLibraryHeads.clear()
  await db.recipeLibraryImports.clear()
  const restored = readCanvasDocument(JSON.parse(JSON.stringify(saved))).document
  expect(
    Object.values(restored.domain.recipes)
      .map(recipe => recipe.duration_seconds)
      .sort(),
  ).toEqual([2, 4])
  const gt = fixtureValue(
    Object.values(restored.domain.recipes).find(recipe => recipe.recipe_type_id === 'gt_electric'),
  )
  const energy = fixtureValue(gt.base_utility_inputs[0])
  expect(energy).toMatchObject({
    category: 'energy',
    id: 'gt_eu',
    amount: 32,
    routing_mode: 'global',
  })
  const planned = fixtureValue(plan.nodes.find(node => node.data.recipe_type_id === 'gt_electric'))
  expect(energy.portId).toBe(fixtureValue(planned.data.base_utility_inputs?.[0]).portId)
})
afterEach(() => {
  useCanvasStore.setState(initial.canvas, true)
  useRecipeStore.setState(initial.recipes, true)
  useSettingsStore.setState(initial.settings, true)
  useGlobalResourceTable.setState(initial.registry, true)
})

it('previews independent identities without mutation and inserts no wires or external supply', () => {
  const before = captureDocument()
  const library = entries()
  const a = previewRecipeInstantiation(library, { x: 100, y: 200 })
  const b = previewRecipeInstantiation(library, { x: 100, y: 200 })
  expect(captureDocument()).toEqual(before)
  expect(a.nodes.map(node => node.id)).not.toEqual(b.nodes.map(node => node.id))
  expect(a.globalResources).toContain('energy:gt_eu')
  applyRecipeInstantiation(a)
  expect(useCanvasStore.getState().nodes).toHaveLength(2)
  expect(useCanvasStore.getState().edges).toEqual([])
  expect(useCanvasStore.getState().networkConfiguration).toEqual(before.networkConfiguration)
  expect(entries().map(entry => entry.recipe)).toEqual(library.map(entry => entry.recipe))
})

it('rejects changed document inputs before any mutation', () => {
  const plan = previewRecipeInstantiation(entries(), { x: 0, y: 0 })
  useCanvasStore
    .getState()
    .setNodes([{ id: 'new', type: 'sourceNode', position: { x: 0, y: 0 }, data: { ports: [] } }])
  const changed = captureDocument()
  expect(() => applyRecipeInstantiation(plan)).toThrow('画布已改变')
  expect(captureDocument()).toEqual(changed)
})

it('requires explicit adoption of a different tick rate and merges the target tick meaning', () => {
  useSettingsStore.getState().setTps(40)
  expect(() => previewRecipeInstantiation(entries(), { x: 0, y: 0 })).toThrow('20 TPS')
  const plan = previewRecipeInstantiation(entries(), { x: 0, y: 0 }, true)
  expect(plan.adoptedTicks).toEqual([{ source: 20, target: 40 }])
  expect(plan.environment.definitions.find(unit => unit.id === 'tick')?.scale).toBe(1 / 40)
  applyRecipeInstantiation(plan)
  expect(useSettingsStore.getState().tps).toBe(40)
})

it('restores the whole insertion with one undo and rolls back a failed transaction', () => {
  const history = createHistory({
    /**
     * Record the active document before instantiating library recipes.
     * @returns The pre-edit document snapshot.
     */
    capture: () => captureDocumentSnapshot(useCanvasStore.getState()),
    /**
     * Restore domain state and canvas graph for an instantiation history action.
     * @param snapshot - Document snapshot to restore.
     */
    restore: snapshot => {
      restoreSnapshot(snapshot)
      useCanvasStore.getState().setNodes(snapshot.nodes)
      useCanvasStore.getState().setEdges(snapshot.edges)
    },
  })
  const before = captureDocument()
  const plan = previewRecipeInstantiation(entries(), { x: 0, y: 0 })
  history.commit(() => applyRecipeInstantiation(plan))
  const inserted = captureDocument()
  history.undo()
  expect(captureDocument()).toEqual(before)
  history.redo()
  expect(captureDocument()).toEqual(inserted)
  history.undo()
  expect(() =>
    history.commit(() => {
      applyRecipeInstantiation(plan)
      throw new Error('insertion failure')
    }),
  ).toThrow('insertion failure')
  expect(captureDocument()).toEqual(before)
})
