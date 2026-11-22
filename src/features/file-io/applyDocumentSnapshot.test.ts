import { afterEach, expect, it, vi } from 'vitest'
import { createHistory } from '@/common/utils/history'
import { createSaveBaseline } from '@/common/utils/saveBaseline'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { captureDocumentSnapshot, restoreSnapshot } from '@/features/canvas/hooks/useUndoRedo'
import { normalizeCanvasNode } from '@/features/canvas/canvas.validators'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { captureDocument } from './captureDocument'
import { createScenarioSnapshot } from './scenarioSnapshots'
import { readCanvasDocument } from './canvasDocument'
import { applyDocumentSnapshot } from './replaceDocument'
import fixture from '../../../fixtures/canvas/cost-alternatives.json'
import scenarioFixture from '../../../fixtures/documents/scenario-applied.json'

/**
 * Capture the canvas and domain state before changing the test document.
 * @returns The current document snapshot.
 */
const capture = () => captureDocumentSnapshot(useCanvasStore.getState())
const initial = capture()
/**
 * Restore the test snapshot and reattach its graph to the canvas store.
 * @param snapshot - Snapshot taken before the test.
 */
const restore = (snapshot: ReturnType<typeof capture>) => {
  restoreSnapshot(snapshot)
  useCanvasStore.getState().setNodes(snapshot.nodes)
  useCanvasStore.getState().setEdges(snapshot.edges)
}
afterEach(() => restore(initial))
/**
 * Expose real store actions to the snapshot application test.
 * @returns The snapshot application adapters.
 */
const adapters = () => ({
  setNodes: useCanvasStore.getState().setNodes,
  setEdges: useCanvasStore.getState().setEdges,
  normalizeCanvasNode,
  resetSystemStats: useCanvasStore.getState().invalidateCalculation,
})

it('applies complete saved inputs as one reversible edit without acknowledging a file save', () => {
  const before = captureDocument(),
    baseline = createSaveBaseline(before),
    history = createHistory({ capture, restore })
  const { document } = readCanvasDocument(fixture)
  document.environment = { ...document.environment, ticksPerSecond: 60 }
  document.ui.nodeDisplayMode = 'detailed'
  document.registry.entries = {
    'item:ore': { fullId: 'item:ore', displayName: 'Named ore' },
    'item:plate': { fullId: 'item:plate' },
  }
  document.ui.groups = [{ id: 'saved-group', name: 'Saved machines', nodeIds: ['r'] }]
  const scenario = createScenarioSnapshot('Candidate', document)
  const saved = structuredClone(scenario)
  applyDocumentSnapshot(scenario.document, history.commit, adapters())
  const after = captureDocument()
  expect(after).toEqual(scenario.document)
  expect(baseline.isDirty(after)).toBe(true)
  expect(useNodeDisplayStore.getState().mode).toBe('detailed')
  expect(useCanvasStore.getState().calculationStatus).toBe('stale')
  expect(scenario).toEqual(saved)
  history.undo()
  expect(captureDocument()).toEqual(before)
  expect(history.canUndo()).toBe(false)
  expect(baseline.isDirty(captureDocument())).toBe(false)
  history.redo()
  expect(captureDocument()).toEqual(after)
})

it('rolls back nodes, recipes, units and display when application fails midway', () => {
  const before = captureDocument(),
    history = createHistory({ capture, restore })
  const scenario = createScenarioSnapshot('Candidate', readCanvasDocument(fixture).document)
  expect(() =>
    applyDocumentSnapshot(scenario.document, history.commit, {
      ...adapters(),
      /**
       * Force node normalization to fail so the test can verify rollback.
       * @throws Error for each attempted normalization.
       */
      normalizeCanvasNode: () => {
        throw new Error('normalization failed')
      },
    }),
  ).toThrow('normalization failed')
  expect(captureDocument()).toEqual(before)
  expect(history.canUndo()).toBe(false)
})

it('captures the maintained scenario document after applying it to a different canvas', () => {
  const baseline = createScenarioSnapshot('Baseline', readCanvasDocument(fixture).document)
  const scenario = createScenarioSnapshot(
    'Fixed cooling installation',
    readCanvasDocument(scenarioFixture).document,
  )
  const history = createHistory({ capture, restore })
  applyDocumentSnapshot(baseline.document, history.commit, adapters())
  const before = captureDocument()
  applyDocumentSnapshot(scenario.document, history.commit, adapters())
  expect(captureDocument()).toEqual(scenarioFixture)
  history.undo()
  expect(captureDocument()).toEqual(before)
  history.redo()
  expect(captureDocument()).toEqual(scenarioFixture)
})

it('validates saved content before entering the document transaction', () => {
  const before = captureDocument(),
    commit = vi.fn()
  const scenario = createScenarioSnapshot('Candidate', readCanvasDocument(fixture).document)
  scenario.document = { version: 999 } as unknown as typeof scenario.document
  expect(() => applyDocumentSnapshot(scenario.document, commit, adapters())).toThrow()
  expect(commit).not.toHaveBeenCalled()
  expect(captureDocument()).toEqual(before)
})
