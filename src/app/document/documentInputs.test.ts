// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { mapGraphNodeData } from '@/common/utils/graphNode'
import { mount, click, button } from '../../../tests/helpers/reactDom'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { fixtureValue } from '../../../fixtures/assertions'
import * as codec from '@/features/file-io/compactDocument'
import * as calculation from '@/features/calculation/calculationSession'
import { useDocumentSession } from './useDocumentSession'
import { requestCalculation } from '@/features/calculation/calculationTransport'
import type { LPResponse } from '@/common/types/lp'
import { useCalculation } from '@/features/calculation/hooks/useCalculation'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { captureDocument } from '@/features/file-io/captureDocument'
import { captureDocumentSnapshot, restoreSnapshot } from '@/features/canvas/hooks/useUndoRedo'
import { createHistory } from '@/common/utils/history'
import { applyDocumentSnapshot } from '@/features/file-io/replaceDocument'
import { useSettingsStore } from '@/features/settings/settings.store'
import { saveDocumentRecovery } from '@/features/file-io/documentRecovery'
vi.mock('@/features/calculation/calculationTransport', () => ({ requestCalculation: vi.fn() }))
vi.mock('@/features/file-io/documentRecovery', () => ({
  /**
   * Resolve recovery persistence successfully.
   * @returns A promise resolving to the saved status.
   */
  saveDocumentRecovery: vi.fn(() => Promise.resolve('saved')),
}))
const initial = {
  canvas: useCanvasStore.getState(),
  recipes: useRecipeStore.getState(),
  settings: useSettingsStore.getState(),
  display: useNodeDisplayStore.getState(),
  registry: useGlobalResourceTable.getState(),
}
beforeEach(() => {
  vi.useFakeTimers()
  const fixture = compilerFixture()
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: {} })
  useRecipeStore.getState().loadAll(fixture.recipes)
  useCanvasStore.setState({
    nodes: fixture.nodes,
    edges: fixture.edges,
    networkConfiguration: fixture.configuration,
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  act(() => {
    useCanvasStore.setState(initial.canvas, true)
    useRecipeStore.setState(initial.recipes, true)
    useSettingsStore.setState(initial.settings, true)
    useNodeDisplayStore.setState(initial.display, true)
    useGlobalResourceTable.setState(initial.registry, true)
  })
})
/** Mount the real application subscription owners together.
 * @returns Calculation control backed by actual hooks.
 */
function Harness() {
  useDocumentSession()
  const { handleCalculate } = useCalculation()
  return createElement(
    'button',
    {
      /** Expose the click handler on the test control. */
      onClick: () => {
        void handleCalculate()
      },
    },
    'Calculate',
  )
}
it('does not encode documents or calculation keys for real selection, measurement and result notifications', () => {
  const encode = vi.spyOn(codec, 'encodeCanvasDocument'),
    key = vi.spyOn(calculation, 'calculationDocumentKey')
  const root = mount(createElement(Harness))
  encode.mockClear()
  key.mockClear()
  act(() => {
    const canvas = useCanvasStore.getState()
    canvas.setNodes(canvas.nodes.map(node => ({ ...node, selected: true })))
    canvas.setNodes(
      useCanvasStore.getState().nodes.map(node => ({ ...node, width: 120, height: 60 })),
    )
    canvas.setNodes(
      useCanvasStore
        .getState()
        .nodes.map(node => mapGraphNodeData(node, data => ({ ...data, operating_equivalent: 3 }))),
    )
    for (let index = 0; index < 20; index++) canvas.setSystemInputs({ ore: index })
    useCanvasStore.setState({ isDirty: true })
    useSettingsStore.setState({ tps: 21 })
  })
  expect(encode).not.toHaveBeenCalled()
  expect(key).not.toHaveBeenCalled()
  expect(useCanvasStore.getState().isDirty).toBe(false)
  root.unmount()
})
it('captures a position edit once despite dirty feedback, recovers it, and leaves calculation valid', async () => {
  const encode = vi.spyOn(codec, 'encodeCanvasDocument'),
    key = vi.spyOn(calculation, 'calculationDocumentKey')
  const root = mount(createElement(Harness))
  encode.mockClear()
  key.mockClear()
  vi.mocked(saveDocumentRecovery).mockClear()
  act(() =>
    useCanvasStore.getState().setNodes(
      useCanvasStore.getState().nodes.map(node => ({
        ...node,
        position: { x: node.position.x + 1, y: node.position.y },
      })),
    ),
  )
  expect(encode).toHaveBeenCalledOnce()
  expect(key).not.toHaveBeenCalled()
  expect(useCanvasStore.getState().isDirty).toBe(true)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000)
  })
  expect(saveDocumentRecovery).toHaveBeenCalledOnce()
  root.unmount()
})
it.each(['group', 'display', 'recipe', 'environment', 'registry', 'endpoint', 'edge'] as const)(
  'tracks persisted %s inputs and recovers their final document',
  async kind => {
    const key = vi.spyOn(calculation, 'calculationDocumentKey')
    const root = mount(createElement(Harness))
    key.mockClear()
    vi.mocked(saveDocumentRecovery).mockClear()
    act(() => {
      const canvas = useCanvasStore.getState()
      if (kind === 'group')
        canvas.setGroups([{ id: 'g', name: 'Group', nodeIds: [fixtureValue(canvas.nodes[0]).id] }])
      if (kind === 'display') useNodeDisplayStore.getState().selectMode('detailed')
      if (kind === 'recipe')
        useRecipeStore.getState().updateRecipe('r', { base_duration_seconds: 2 })
      if (kind === 'environment') useSettingsStore.getState().setTps(30)
      if (kind === 'registry')
        useGlobalResourceTable
          .getState()
          .updateCategory('item', { displayName: 'Changed category' })
      if (kind === 'endpoint')
        canvas.setNodes(
          canvas.nodes.map(node =>
            node.type === 'sourceNode'
              ? { ...node, data: { ...node.data, label: 'Changed endpoint' } }
              : node,
          ),
        )
      if (kind === 'edge')
        canvas.setEdges(canvas.edges.map(edge => ({ ...edge, label: 'Wire label' })))
    })
    expect(useCanvasStore.getState().isDirty).toBe(true)
    if (['group', 'display', 'registry', 'edge'].includes(kind)) expect(key).not.toHaveBeenCalled()
    else expect(key).toHaveBeenCalled()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(saveDocumentRecovery).toHaveBeenCalledOnce()
    expect(fixtureValue(vi.mocked(saveDocumentRecovery).mock.calls[0])[0].document).toEqual(
      captureDocument(),
    )
    root.unmount()
  },
)
it('cancels recovery after a real cross-owner transaction fails and rolls back', async () => {
  const root = mount(createElement(Harness))
  vi.mocked(saveDocumentRecovery).mockClear()
  const before = captureDocument(),
    candidate = structuredClone(before)
  candidate.environment.ticksPerSecond += 1
  const history = createHistory({
    /**
     * Capture document inputs from the test store.
     * @returns Snapshot for later restoration.
     */
    capture: () => captureDocumentSnapshot(useCanvasStore.getState()),
    /**
     * Restore the captured test state.
     * @param snapshot - Fixture state to load or restore.
     */
    restore: snapshot => {
      restoreSnapshot(snapshot)
      useCanvasStore.getState().setNodes(snapshot.nodes)
      useCanvasStore.getState().setEdges(snapshot.edges)
    },
  })
  act(() =>
    expect(() =>
      applyDocumentSnapshot(candidate, history.commit, {
        setNodes: useCanvasStore.getState().setNodes,
        setEdges: useCanvasStore.getState().setEdges,
        /**
         * Pass fixture nodes through local file loading without normalization.
         * @param node - Graph node being loaded.
         * @returns The supplied node.
         */
        normalizeCanvasNode: node => node,
        /** Simulate a failure during document application. */
        resetSystemStats: () => {
          throw new Error('transaction interrupted')
        },
      }),
    ).toThrow('transaction interrupted'),
  )
  expect(captureDocument()).toEqual(before)
  expect(useCanvasStore.getState().isDirty).toBe(false)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000)
  })
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
  root.unmount()
})
it('accepts an actual compiled calculation response without encoding the document again', async () => {
  let resolve!: (response: LPResponse) => void
  vi.mocked(requestCalculation).mockReturnValueOnce(
    new Promise(done => {
      resolve = done
    }),
  )
  const encode = vi.spyOn(codec, 'encodeCanvasDocument'),
    key = vi.spyOn(calculation, 'calculationDocumentKey')
  const root = mount(createElement(Harness))
  click(button('Calculate'))
  const request = fixtureValue(vi.mocked(requestCalculation).mock.calls.at(-1))[0]
  encode.mockClear()
  key.mockClear()
  await act(async () => {
    resolve({
      schema_version: 'omniflow.solver.lp.v2',
      request_id: request.request_id,
      document_revision: request.document_revision,
      compiler_fingerprint: request.compiler_fingerprint,
      status: 'limit_reached',
      solution: {
        variable_ids: request.variables.map(variable => variable.id),
        values: [10, 10, 10],
        feasibility: {
          passed: true,
          absolute_tolerance: 1e-8,
          relative_tolerance: 1e-8,
          max_violation: 0,
          row_residuals: [],
          bound_slacks: [],
        },
      },
      objective_results: [],
      diagnostics: [],
      model_stats: null,
      timings: { queue_ms: 0, solve_ms: 0, total_ms: 0 },
    })
    await Promise.resolve()
  })
  expect(useCanvasStore.getState().calculationStatus).toBe('feasible')
  expect(useCanvasStore.getState().systemOutputs).toEqual({ 'item:plate': 10 })
  expect(encode).not.toHaveBeenCalled()
  expect(key).not.toHaveBeenCalled()
  expect(useCanvasStore.getState().isDirty).toBe(false)
  root.unmount()
})
