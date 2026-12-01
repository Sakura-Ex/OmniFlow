import { fixtureValue } from '../../../../fixtures/assertions'
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { LPResponseSchema, type LPRequest, type LPResponse } from '@/common/types/lp'
import { button, click, eventually, mount } from '../../../../tests/helpers/reactDom'
import { compilerFixture } from '../../../../fixtures/compiler/cases'
import { recirculationFixture } from '../../../../fixtures/compiler/numericalCases'
import { portKey } from '@/common/utils/portAddress'
import rejectionJson from '../../../../fixtures/lp/input-rejections.json?raw'
import diagnosticResponses from '../../../../fixtures/diagnostics/responses.json'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { requestCalculation } from '../calculationTransport'
import { useCalculation } from './useCalculation'
import * as calculationSession from '../calculationSession'
import * as compiler from '../networkCompiler'
vi.mock('../calculationTransport', () => ({ requestCalculation: vi.fn() }))
const canvas = useCanvasStore.getState(),
  recipes = useRecipeStore.getState(),
  settings = useSettingsStore.getState()

/**
 * The network adapter is the only substitute; compiler, acceptance tokens, stores and projection stay real.
 * @returns Calculate and reset buttons plus the projected hook state.
 */
function Controls() {
  const { handleCalculate, resetSystemStats, systemOutputs, error } = useCalculation()
  return createElement(
    'div',
    null,
    createElement(
      'button',
      {
        /** Start the calculation through the hook’s public action. */
        onClick: () => {
          void handleCalculate()
        },
      },
      'Calculate',
    ),
    createElement('button', { onClick: resetSystemStats }, 'Reset'),
    createElement('output', null, JSON.stringify({ systemOutputs, error })),
  )
}
/**
 * Build a syntactically complete limit-reached response for the submitted request.
 * @param request - Request echoed into the accepted response envelope.
 * @param amount - Value repeated in the three solution entries.
 * @returns Response accepted by the real hook validation.
 */
function response(request: LPRequest, amount = 10): LPResponse {
  return {
    schema_version: 'omniflow.solver.lp.v2',
    request_id: request.request_id,
    document_revision: request.document_revision,
    compiler_fingerprint: request.compiler_fingerprint,
    status: 'limit_reached',
    solution: {
      variable_ids: request.variables.map(variable => variable.id),
      values: [amount, amount, amount],
      feasibility: {
        passed: true,
        absolute_tolerance: 1e-8,
        relative_tolerance: 1e-8,
        max_violation: 0,
        row_residuals: [],
        bound_slacks: request.variables.map(variable => ({
          variable_id: variable.id,
          value: amount,
          lower_slack: variable.lower === null ? null : amount - variable.lower,
          upper_slack: variable.upper === null ? null : variable.upper - amount,
          tolerance: 1e-8,
          violation: 0,
          passed: true,
        })),
      },
    },
    objective_results: [],
    diagnostics: [],
    model_stats: null,
    timings: { queue_ms: 0, solve_ms: 0, total_ms: 0 },
  }
}
/**
 * Create a response promise that the test settles explicitly to model pending work.
 * @returns Unsettled promise paired with its external resolver.
 */
function deferred() {
  let resolve!: (value: LPResponse) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<LPResponse>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}
/** Bind shared real solver evidence to the hook's generated request identity.
 * @param request - Submitted operating or diagnostic request.
 * @param stored - Shared solver response, including its verified vector.
 * @returns A response for the same compiled model with the current envelope.
 */
function bindResponse(request: LPRequest, stored: unknown): LPResponse {
  return {
    ...LPResponseSchema.parse(stored),
    request_id: request.request_id,
    document_revision: request.document_revision,
    compiler_fingerprint: request.compiler_fingerprint,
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
it('compiles real stores and publishes accepted projections through a real React subscription', async () => {
  vi.mocked(requestCalculation).mockImplementation(request => Promise.resolve(response(request)))
  mount(createElement(Controls))
  click(button('Calculate'))
  await eventually(() => expect(useCanvasStore.getState().calculationStatus).toBe('feasible'))
  expect(useCanvasStore.getState().systemInputs).toEqual({ 'item:ore': 10 })
  expect(useCanvasStore.getState().systemOutputs).toEqual({ 'item:plate': 10 })
  expect(output().textContent).toContain('"item:plate":10')
  expect(
    fixtureValue(useCanvasStore.getState().nodes.find(node => node.id === 'r')).data
      .operating_equivalent,
  ).toBe(10)
  expect(useCanvasStore.getState().resultEvidence?.recipes.r?.machine_name).toBe('test')
  expect(useCanvasStore.getState().activeLimits).toEqual([
    expect.objectContaining({ kind: 'source', atLimit: true, benefit: 'unknown', nodeIds: ['s'] }),
  ])
})
it.each([false, true])(
  'compiles one post-notification owner snapshot when running subscribers edit inputs, dragging=%s',
  async dragging => {
    const compile = vi.spyOn(compiler, 'compileNetwork')
    const pending = deferred()
    vi.mocked(requestCalculation).mockReturnValueOnce(pending.promise)
    mount(createElement(Controls))
    let edited = false
    const dispose = useCanvasStore.subscribe(state => {
      if (edited || state.calculationStatus !== 'running') return
      edited = true
      const configuration = structuredClone(state.networkConfiguration)
      fixtureValue(configuration.ports[portKey('s', 's')]).boundary = {
        kind: 'source',
        capacity: 8,
      }
      useCanvasStore.setState({
        nodes: state.nodes.toReversed().map(node => ({ ...node, dragging })),
        edges: state.edges.toReversed(),
        networkConfiguration: configuration,
      })
      useRecipeStore.getState().updateRecipe('r', { duration_seconds: 2 })
      useSettingsStore.getState().setTps(40)
    })
    try {
      click(button('Calculate'))
      const state = useCanvasStore.getState()
      expect(compile.mock.calls[0]?.[0]).toMatchObject({
        nodes: state.nodes,
        edges: state.edges,
        recipes: useRecipeStore.getState().recipes,
        configuration: state.networkConfiguration,
        environment: useSettingsStore.getState().units,
        documentRevision: state.documentRevision,
      })
      const [request, options] = fixtureValue(vi.mocked(requestCalculation).mock.calls[0])
      expect(request.document_revision).toBe(state.documentRevision)
      expect(options.signal.aborted).toBe(!dragging)
      await act(async () => {
        pending.resolve(response(request, 0))
        await pending.promise
      })
      expect(useCanvasStore.getState().lastCalculationResult !== null).toBe(dragging)
    } finally {
      dispose()
      compile.mockRestore()
    }
  },
)
it('defers input comparison and key serialization until dragging ends', () => {
  mount(createElement(Controls))
  const nodes = useCanvasStore.getState().nodes
  const compare = vi.spyOn(calculationSession, 'sameCalculationInputs')
  const serialize = vi.spyOn(calculationSession, 'calculationDocumentKey')
  const canvasRead = vi.spyOn(useCanvasStore, 'getState')
  try {
    act(() => {
      useCanvasStore.setState({
        nodes: nodes.map(node => ({ ...node, dragging: true })),
      })
      useRecipeStore.getState().updateRecipe('r', { duration_seconds: 2 })
      useSettingsStore.getState().setTps(40)
    })
    expect(compare).not.toHaveBeenCalled()
    expect(serialize).not.toHaveBeenCalled()
    // Recipe edit, environment-driven recipe rebuild and settings each notify the hook once.
    expect(canvasRead).toHaveBeenCalledTimes(3)
    act(() =>
      useCanvasStore.setState({
        nodes: nodes.map(node => ({ ...node, dragging: false })),
      }),
    )
    expect(compare).toHaveBeenCalled()
    expect(serialize).toHaveBeenCalledTimes(1)
    expect(useCanvasStore.getState().calculationStatus).toBe('stale')
  } finally {
    compare.mockRestore()
    serialize.mockRestore()
    canvasRead.mockRestore()
  }
})
it.each([false, true])('reads owners once per notification, dragging=%s', dragging => {
  const nodes = useCanvasStore.getState().nodes.map(node => ({ ...node, dragging }))
  useCanvasStore.setState({ nodes })
  mount(createElement(Controls))
  const canvasRead = vi.spyOn(useCanvasStore, 'getState')
  const recipeRead = vi.spyOn(useRecipeStore, 'getState')
  const settingsRead = vi.spyOn(useSettingsStore, 'getState')
  const compare = vi.spyOn(calculationSession, 'sameCalculationInputs')
  const serialize = vi.spyOn(calculationSession, 'calculationDocumentKey')
  try {
    // Direct writes perform no getState. Stable units avoid recipe-store environment recomputation.
    for (const [notify, canvasReads] of [
      [() => useCanvasStore.setState({ nodes }), 0],
      [() => useRecipeStore.setState({}), 1],
      [() => useSettingsStore.setState({ tps: 40 }), 1],
    ] as const) {
      vi.clearAllMocks()
      act(notify)
      expect(canvasRead).toHaveBeenCalledTimes(canvasReads)
      expect(recipeRead).toHaveBeenCalledTimes(dragging ? 0 : 1)
      expect(settingsRead).toHaveBeenCalledTimes(dragging ? 0 : 1)
      expect(compare).toHaveBeenCalledTimes(dragging ? 0 : 1)
      expect(serialize).not.toHaveBeenCalled()
    }
  } finally {
    canvasRead.mockRestore()
    recipeRead.mockRestore()
    settingsRead.mockRestore()
    compare.mockRestore()
    serialize.mockRestore()
  }
})
it('rejects a late failure after a revision-only change', async () => {
  const pending = deferred()
  vi.mocked(requestCalculation).mockReturnValueOnce(pending.promise)
  mount(createElement(Controls))
  click(button('Calculate'))
  act(() =>
    useCanvasStore.setState({
      documentRevision: useCanvasStore.getState().documentRevision + 1,
    }),
  )
  expect(fixtureValue(vi.mocked(requestCalculation).mock.calls[0])[1].signal.aborted).toBe(false)
  await act(async () => {
    pending.reject(new Error('obsolete failure'))
    await pending.promise.catch(() => {})
  })
  expect(useCanvasStore.getState().error).toBeNull()
  expect(useCanvasStore.getState().calculationStatus).toBe('running')
})
it('rejects old limits after a result subscriber synchronously edits inputs', async () => {
  vi.mocked(requestCalculation).mockImplementation(request => Promise.resolve(response(request)))
  mount(createElement(Controls))
  let edited = false
  const dispose = useCanvasStore.subscribe(state => {
    if (edited || state.lastCalculationResult === null) return
    edited = true
    useRecipeStore.getState().updateRecipe('r', { duration_seconds: 2 })
  })
  try {
    click(button('Calculate'))
    await eventually(() => expect(useCanvasStore.getState().calculationStatus).toBe('stale'))
    expect(useCanvasStore.getState().activeLimits).toEqual([])
    expect(useCanvasStore.getState().diagnosticReport).toBeUndefined()
    expect(fixtureValue(vi.mocked(requestCalculation).mock.calls[0])[1].signal.aborted).toBe(true)
  } finally {
    dispose()
  }
})
it.each(['publish', 'recipe', 'reset', 'unmount'] as const)(
  'keeps diagnostic evidence separate from operating results on %s',
  async reason => {
    const configuration = structuredClone(useCanvasStore.getState().networkConfiguration)
    fixtureValue(configuration.ports[portKey('s', 's')]).boundary = { kind: 'source', capacity: 5 }
    fixtureValue(configuration.ports[portKey('t', 't')]).boundary = {
      kind: 'delivery',
      mode: 'exact',
      amount: 10,
      capacity: null,
    }
    useCanvasStore.getState().setNetworkConfiguration(configuration)
    const fixture = fixtureValue(diagnosticResponses[0])
    const pending = deferred()
    vi.mocked(requestCalculation)
      .mockImplementationOnce(request => Promise.resolve(bindResponse(request, fixture.original)))
      .mockReturnValueOnce(pending.promise)
    const root = mount(createElement(Controls))
    click(button('Calculate'))
    await eventually(() => expect(requestCalculation).toHaveBeenCalledTimes(2))
    const [request, options] = fixtureValue(vi.mocked(requestCalculation).mock.calls[1])
    expect(request.variables.map(variable => variable.id)).toEqual(
      fixture.response.solution.variable_ids,
    )
    expect(useCanvasStore.getState().calculationStatus).toBe('error')
    expect(options.signal.aborted).toBe(false)
    act(() => {
      if (reason === 'recipe') useRecipeStore.getState().updateRecipe('r', { duration_seconds: 2 })
      if (reason === 'reset') button('Reset').click()
      if (reason === 'unmount') root.unmount()
    })
    expect(options.signal.aborted).toBe(reason !== 'publish')
    await act(async () => {
      pending.resolve(bindResponse(request, fixture.response))
      await pending.promise
    })
    const state = useCanvasStore.getState()
    if (reason === 'publish') {
      expect(state.diagnosticReport).toMatchObject({
        status: 'explained',
        issues: [
          expect.objectContaining({
            kind: 'missing_supply',
            amount: 5,
          }),
        ],
      })
      expect(state.diagnosticReport?.issues[0]?.nodeIds).toEqual(expect.arrayContaining(['s', 'r']))
      expect(state.calculationStatus).toBe('error')
    } else expect(state.diagnosticReport).toBeUndefined()
    expect(state.lastCalculationResult).toBeNull()
    expect(state.resultEvidence).toBeNull()
    expect(state.systemOutputs).toEqual({})
  },
)
it.each(['recipe', 'settings', 'topology', 'unmount', 'reset'] as const)(
  'aborts pending work on %s and never accepts its late response',
  async reason => {
    const pending = deferred()
    vi.mocked(requestCalculation).mockReturnValueOnce(pending.promise)
    const root = mount(createElement(Controls))
    click(button('Calculate'))
    const [submitted, options] = fixtureValue(vi.mocked(requestCalculation).mock.calls[0])
    expect(options.signal.aborted).toBe(false)
    act(() => {
      if (reason === 'recipe') useRecipeStore.getState().updateRecipe('r', { duration_seconds: 2 })
      if (reason === 'settings') useSettingsStore.getState().setTps(40)
      if (reason === 'topology') useCanvasStore.getState().setEdges([])
      if (reason === 'unmount') root.unmount()
    })
    if (reason === 'reset') click(button('Reset'))
    expect(options.signal.aborted).toBe(true)
    const reads = [
      vi.spyOn(useCanvasStore, 'getState'),
      vi.spyOn(useRecipeStore, 'getState'),
      vi.spyOn(useSettingsStore, 'getState'),
    ]
    try {
      await act(async () => {
        pending.resolve(response(submitted))
        await pending.promise
      })
      for (const read of reads) expect(read).not.toHaveBeenCalled()
    } finally {
      for (const read of reads) read.mockRestore()
    }
    expect(useCanvasStore.getState().lastCalculationResult).toBeNull()
    expect(useCanvasStore.getState().systemOutputs).toEqual({})
  },
)
it.each(['revision', 'drag'] as const)(
  'rejects a stale response even before session cancellation on %s',
  async reason => {
    const pending = deferred()
    vi.mocked(requestCalculation).mockReturnValueOnce(pending.promise)
    mount(createElement(Controls))
    click(button('Calculate'))
    const [request, options] = fixtureValue(vi.mocked(requestCalculation).mock.calls[0])
    act(() => {
      const current = useCanvasStore.getState()
      if (reason === 'revision') {
        useCanvasStore.setState({ documentRevision: current.documentRevision + 1 })
      } else {
        useCanvasStore.setState({ nodes: current.nodes.map(node => ({ ...node, dragging: true })) })
        useRecipeStore.getState().updateRecipe('r', { duration_seconds: 2 })
      }
    })
    expect(options.signal.aborted).toBe(false)
    await act(async () => {
      pending.resolve(response(request))
      await pending.promise
    })
    expect(useCanvasStore.getState().lastCalculationResult).toBeNull()
    expect(useCanvasStore.getState().systemOutputs).toEqual({})
    if (reason === 'drag') {
      act(() =>
        useCanvasStore.setState({
          nodes: useCanvasStore.getState().nodes.map(node => ({ ...node, dragging: false })),
        }),
      )
      expect(options.signal.aborted).toBe(true)
      expect(useCanvasStore.getState().calculationStatus).toBe('stale')
    }
  },
)
it('keeps presentation edits current and rejects an older run after a newer result is accepted', async () => {
  const first = deferred(),
    second = deferred()
  vi.mocked(requestCalculation)
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
  mount(createElement(Controls))
  click(button('Calculate'))
  const [oldRequest, oldOptions] = fixtureValue(vi.mocked(requestCalculation).mock.calls[0])
  act(() =>
    useCanvasStore.setState({
      nodes: useCanvasStore
        .getState()
        .nodes.map(node => ({ ...node, selected: true, position: { x: 100, y: 200 } })),
    }),
  )
  expect(oldOptions.signal.aborted).toBe(false)
  click(button('Calculate'))
  const [newRequest] = fixtureValue(vi.mocked(requestCalculation).mock.calls[1])
  expect(oldOptions.signal.aborted).toBe(true)
  await act(async () => {
    second.resolve(response(newRequest, 5))
    await second.promise
  })
  await eventually(() =>
    expect(useCanvasStore.getState().systemOutputs).toEqual({ 'item:plate': 5 }),
  )
  await act(async () => {
    first.resolve(response(oldRequest, 10))
    await first.promise
  })
  expect(useCanvasStore.getState().systemOutputs).toEqual({ 'item:plate': 5 })
})
it('unsubscribes stores on unmount and presents transport failures without accepting a result', async () => {
  vi.mocked(requestCalculation).mockRejectedValueOnce(new Error('offline'))
  const root = mount(createElement(Controls))
  click(button('Calculate'))
  await eventually(() => expect(output().textContent).toContain('offline'))
  root.unmount()
  const revision = useCanvasStore.getState().documentRevision
  useSettingsStore.getState().setTps(35)
  expect(useCanvasStore.getState().documentRevision).toBe(revision)
})

it.each(
  JSON.parse(rejectionJson) as Array<{
    id: string
    http_status: number
    response: { diagnostics: Array<{ message: string }> }
  }>,
)('presents $id through the real response reader as input failure', async fixture => {
  const transport =
    await vi.importActual<typeof import('../calculationTransport')>('../calculationTransport')
  /**
   * Serve the recorded HTTP status and response body.
   * @returns A promise resolving to the recorded status and body as a Response.
   */
  const send: typeof fetch = () =>
    Promise.resolve(Response.json(fixture.response, { status: fixture.http_status }))
  vi.mocked(requestCalculation).mockImplementation((request, options) =>
    transport.requestCalculation(request, {
      ...options,
      backendUrl: 'http://solver.invalid',
      fetch: send,
    }),
  )
  mount(createElement(Controls))
  click(button('Calculate'))
  await eventually(() => expect(useCanvasStore.getState().error).toMatch(/^invalid_model:/))
  expect(useCanvasStore.getState().lastCalculationResult).toBeNull()
  expect(useCanvasStore.getState().systemOutputs).toEqual({})
  expect(document.querySelector('output')?.textContent).toContain(
    fixture.response.diagnostics[0]?.message,
  )
  expect(document.querySelector('output')?.textContent).not.toContain('solver_error')
})
it.each([
  { nodeId: 'r', portId: 'feed-0', resourceId: 'ore', quantity: false },
  {
    nodeId: 'node"\\special',
    portId: 'port["fake","port"]\\"',
    resourceId: 'ore["fake","resource"]\\"',
    quantity: false,
  },
  {
    nodeId: 'node"\\special',
    portId: 'port["fake","port"]\\"',
    resourceId: 'ore["fake","resource"]\\"',
    quantity: true,
  },
])(
  'locates conversion failure through the real hook for $nodeId quantity=$quantity',
  async ({ nodeId, portId, resourceId, quantity }) => {
    const input = recirculationFixture([Number.MIN_VALUE])
    const recipe = fixtureValue(input.recipes.r)
    recipe.duration_seconds = quantity ? 0.001 : 2
    recipe.inputs[0] = {
      ...fixtureValue(recipe.inputs[0]),
      portId,
      id: resourceId,
      ...(quantity ? { unit: [{ baseUnitId: 'item', prefixId: 'milli', exponent: 1 }] } : {}),
    }
    input.nodes = input.nodes.map(node => (node.id === 'r' ? { ...node, id: nodeId } : node))
    useRecipeStore.setState({ recipes: { [nodeId]: recipe } })
    useCanvasStore.setState({
      nodes: input.nodes,
      edges: [],
      networkConfiguration: fixtureValue(input.configuration),
    })
    mount(createElement(Controls))
    click(button('Calculate'))
    await eventually(() => expect(useCanvasStore.getState().error).toContain('underflow to zero'))
    const state = useCanvasStore.getState()
    expect(requestCalculation).not.toHaveBeenCalled()
    const issues = state.calculationIssues
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      node_id: nodeId,
      path: [portKey(nodeId, portId)],
      code: 'compile_error',
    })
    expect(issues[0]?.message).toContain('underflow to zero')
    expect(document.querySelector('output')?.textContent).toContain('underflow to zero')
  },
)

/** @returns The mounted calculation output element. */
function output(): HTMLOutputElement {
  const element = document.querySelector('output')
  if (element === null) throw new Error('Expected calculation output')
  return element
}
