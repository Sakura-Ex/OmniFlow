// @vitest-environment jsdom
import { fixtureValue } from '../../../fixtures/assertions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { button, click, eventually, mount } from '../../../tests/helpers/reactDom'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { requestCalculation } from '@/features/calculation/calculationTransport'
import { useCalculation } from '@/features/calculation/hooks/useCalculation'
import { commitEndpointEditor, captureNodeEditor } from './editorCommit'
import type { LPRequest, LPResponse } from '@/common/types/lp'
vi.mock('@/features/calculation/calculationTransport', () => ({ requestCalculation: vi.fn() }))
const canvas = useCanvasStore.getState(),
  recipes = useRecipeStore.getState(),
  settings = useSettingsStore.getState()
/** Mount the actual calculation lifecycle.
 * @returns A calculate action.
 */
function Controls() {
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
/** Supply a verified transport response for the independent three-variable fixture.
 * @param request - Real compiled request.
 * @returns Matching solver envelope.
 */
function response(request: LPRequest): LPResponse {
  return {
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
  }
}
beforeEach(() => {
  const input = compilerFixture()
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: input.recipes })
  useCanvasStore.setState({
    nodes: input.nodes,
    edges: input.edges,
    networkConfiguration: fixtureValue(input.configuration),
  })
  vi.mocked(requestCalculation).mockReset()
})
afterEach(() => {
  act(() => {
    useCanvasStore.setState(canvas, true)
    useRecipeStore.setState(recipes, true)
    useSettingsStore.setState(settings, true)
  })
})
it.each(['s', 't'])(
  'edits endpoint %s after a real accepted projection and invalidates the result',
  async id => {
    vi.mocked(requestCalculation).mockImplementation(request => Promise.resolve(response(request)))
    mount(createElement(Controls))
    click(button('Calculate'))
    await eventually(() => expect(useCanvasStore.getState().calculationStatus).toBe('feasible'))
    const node = fixtureValue(useCanvasStore.getState().nodes.find(item => item.id === id))
    if (node.type !== 'sourceNode' && node.type !== 'targetNode')
      throw new Error('Expected fixture endpoint')
    expect(node.data.actual_amounts).toBeDefined()
    act(() => {
      const result = commitEndpointEditor(
        id,
        { ports: fixtureValue(node.data.ports).map(port => ({ ...port, amount: 12 })) },
        captureNodeEditor(id)?.baseline ?? null,
        action => action(),
        nodes => useCanvasStore.getState().setNodes(nodes),
      )
      expect(result).toEqual({ ok: true })
    })
    await eventually(() => expect(useCanvasStore.getState().calculationStatus).toBe('stale'))
    const edited = fixtureValue(useCanvasStore.getState().nodes.find(item => item.id === id))
    if (edited.type !== 'sourceNode' && edited.type !== 'targetNode')
      throw new Error('Expected fixture endpoint')
    expect(fixtureValue(edited.data.ports?.[0]).amount).toBe(12)
  },
)
