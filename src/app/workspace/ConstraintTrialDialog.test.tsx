// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import {
  button,
  change,
  click,
  eventually,
  modal,
  mount,
  required,
} from '../../../tests/helpers/reactDom'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { DocumentEditProvider } from '@/common/components/DocumentEditContext'
import type { RequestDocumentEdit } from '@/common/types/documentOperation'
import { LPResponseSchema, type LPRequest, type LPResponse } from '@/common/types/lp'
import { portKey } from '@/common/utils/portAddress'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { requestCalculation } from '@/features/calculation/calculationTransport'
import { constraintTrialChoices } from '@/features/calculation/constraintTrialChoices'
import { verifyCalculationEvidence } from '@/features/calculation/verifyCalculationEvidence'
import { captureTrialInput } from './trialDocument'
import { ConstraintTrialDialog } from './ConstraintTrialDialog'
import { createEditorGuard } from './editorGuard'

vi.mock('@/common/i18n', () => ({
  /**
   * Supply a deterministic translator for the rendered fixture.
   * @returns Translation fixture with a stable translation function.
   */
  useTranslation: () => ({
    locale: 'en',
    /**
     * Expose translation keys and fixture substitutions for assertions.
     * @param key - Translation key used by the component.
     * @returns Deterministic text derived from the translation key.
     */
    t: (key: string) => key,
  }),
}))
// Only the external solver adapter is replaced: stores, capture, compiler, runner and application stay real.
vi.mock('@/features/calculation/calculationTransport', () => ({ requestCalculation: vi.fn() }))

const canvas = useCanvasStore.getState(),
  recipes = useRecipeStore.getState(),
  settings = useSettingsStore.getState()
const source = portKey('s', 's')
const onClose = vi.fn(),
  /**
   * Run the supplied mutation immediately in the test.
   * @param action - Action issued by the component through the injected callback.
   * @returns {void}
   */
  commit = vi.fn((action: () => void) => action())
/**
 * Run a trial edit immediately in the test authorization fixture.
 * @param action - Mutation supplied by the test.
 * @returns Immediate accepted admission status.
 */
const immediate: RequestDocumentEdit = action => {
  action()
  return 'accepted'
}
/**
 * Mount a constraint trial dialog under the supplied edit authorization behavior.
 * @param request - Authorization behavior to inject.
 * @returns Mounted trial dialog fixture.
 */
const render = (request: RequestDocumentEdit = immediate) =>
  mount(
    <DocumentEditProvider value={commit}>
      <ConstraintTrialDialog request={request} onClose={onClose} />
    </DocumentEditProvider>,
  )
/** Select an eligible finite bound and objective from the captured compiled document. */
function selectTrial() {
  const { choices, model } = constraintTrialChoices(captureTrialInput())
  const choice = choices.find(item => item.kind === 'source')
  if (!choice || !model.request.objectives[0])
    throw new Error('Fixture needs a finite source and an objective')
  const selects = document.querySelectorAll('select')
  change(fixtureValue(selects[1]), choice.id)
  change(fixtureValue(selects[2]), model.request.objectives[0].id)
  change(required<HTMLInputElement>('input[type="number"]'), String(choice.change.upper + 5))
}
/** Keep solver settlement under test control even when cancellation is ignored.
 * @returns Pending response with explicit completion and failure controls.
 */
function deferred() {
  let resolve!: (value: LPResponse) => void, reject!: (error: Error) => void
  const promise = new Promise<LPResponse>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}
/** A feasible zero-flow vector for this homogeneous fixture, without claiming an optimum.
 * Schema and numerical replay also check that the external substitute supplies legal evidence.
 * @param request - Real compiled model submitted by the trial runner.
 * @returns Request-bound feasible evidence with incomplete optimization.
 */
function response(request: LPRequest): LPResponse {
  const evidence = {
    passed: true,
    absolute_tolerance: 1e-7,
    relative_tolerance: 1e-9,
    max_violation: 0,
    bound_slacks: request.variables.map(variable => ({
      variable_id: variable.id,
      value: 0,
      lower_slack: variable.lower === null ? null : -variable.lower,
      upper_slack: variable.upper,
      tolerance: 1e-7,
      violation: 0,
      passed: true,
    })),
    row_residuals: request.equalities.row_ids.map((row_id, index) => ({
      row_id,
      kind: 'equality',
      activity: 0,
      rhs: request.equalities.rhs[index],
      residual: 0,
      slack: null,
      tolerance: 1e-7,
      violation: 0,
      passed: true,
    })),
  }
  const result = LPResponseSchema.parse({
    schema_version: 'omniflow.solver.lp.v2',
    request_id: request.request_id,
    document_revision: request.document_revision,
    compiler_fingerprint: request.compiler_fingerprint,
    status: 'limit_reached',
    solution: {
      variable_ids: request.variables.map(variable => variable.id),
      values: request.variables.map(() => 0),
      feasibility: evidence,
    },
    objective_results: [],
    diagnostics: [],
    model_stats: null,
    timings: { queue_ms: 0, solve_ms: 0, total_ms: 0 },
  })
  verifyCalculationEvidence(request, result)
  return result
}
/** Run the configured trial and wait for its observable comparison. */
async function finish() {
  click(button('trial.run'))
  await eventually(() =>
    expect(document.querySelector('[aria-label="trial.comparison"]')).not.toBeNull(),
  )
}
beforeEach(() => {
  const input = compilerFixture()
  useCanvasStore.setState({
    nodes: input.nodes,
    edges: input.edges,
    networkConfiguration: fixtureValue(input.configuration),
    documentRevision: 1,
    isDirty: false,
  })
  useRecipeStore.setState({ recipes: input.recipes })
  vi.mocked(requestCalculation)
    .mockReset()
    .mockImplementation(request => Promise.resolve(response(request)))
  onClose.mockReset()
  commit.mockClear()
})
afterEach(() =>
  act(() => {
    useCanvasStore.setState(canvas, true)
    useRecipeStore.setState(recipes, true)
    useSettingsStore.setState(settings, true)
  }),
)

it.each(['cancel', 'invalid', 'throw', 'discard'] as const)(
  'releases the native trial immediately on draft %s and yields cleanup focus',
  async outcome => {
    const origin = document.body.appendChild(document.createElement('button'))
    origin.focus()
    const guard = createEditorGuard()
    guard.register({
      dirty: true,
      /**
       * Exercise the configured draft-save outcome in the guard.
       * @returns Whether the fixture accepts the draft save.
       */
      save: () => {
        if (outcome === 'throw') throw new Error('save failed')
        return false
      },
      /** Simulate failure while discarding the draft. */
      discard: () => {
        throw new Error('discard failed')
      },
    })
    const root = render(guard.request)
    selectTrial()
    await finish()
    const dialog = required<HTMLDialogElement>('dialog')
    const field = document.body.appendChild(document.createElement('input'))
    const focus = vi.spyOn(origin, 'focus')
    onClose.mockImplementationOnce(() => {
      expect(dialog.open).toBe(false)
      field.focus()
    })
    click(button('trial.apply'))
    expect(guard.getSnapshot().asking).toBe(true)
    await act(async () => {
      if (outcome === 'cancel') guard.cancel()
      else if (outcome === 'discard') guard.discard()
      else await guard.save()
    })
    expect(onClose).toHaveBeenCalledOnce()
    expect(commit).not.toHaveBeenCalled()
    expect(guard.hasDraft()).toBe(true)
    expect(guard.getSnapshot()).toMatchObject({ asking: false, returnFocus: true })
    expect(modal.close).toHaveBeenCalledOnce()
    root.unmount()
    expect(modal.close).toHaveBeenCalledOnce()
    expect(focus).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(field)
  },
)

it.each(['cancel', 'button'] as const)(
  'allows running %s dismissal and aborts independent owner signals before native cleanup',
  async dismissal => {
    let applicationSignal: AbortSignal | undefined, apply: (() => void) | undefined
    const root = render((action, _cancel, signal) => {
      apply = action
      applicationSignal = signal
      return 'pending'
    })
    selectTrial()
    await finish()
    click(button('trial.apply'))
    const pending = deferred()
    vi.mocked(requestCalculation).mockReturnValueOnce(pending.promise)
    click(button('trial.run'))
    const [submitted, options] = fixtureValue(vi.mocked(requestCalculation).mock.calls[2])
    expect(applicationSignal).not.toBe(options.signal)
    expect(applicationSignal?.aborted).toBe(false)
    expect(options.signal.aborted).toBe(false)
    if (dismissal === 'cancel') {
      const event = new Event('cancel', { cancelable: true })
      act(() => {
        required('dialog').dispatchEvent(event)
      })
      expect(event.defaultPrevented).toBe(true)
    } else click(button('common.close'))
    expect(onClose).toHaveBeenCalledOnce()
    expect(options.signal.aborted).toBe(false)
    modal.close.mockImplementationOnce(() => {
      expect(applicationSignal?.aborted).toBe(true)
      expect(options.signal.aborted).toBe(true)
      apply?.()
      expect(commit).not.toHaveBeenCalled()
    })
    root.unmount()
    expect(modal.close).toHaveBeenCalledOnce()
    await act(async () => {
      pending.resolve(response(submitted))
      await pending.promise
    })
    expect(requestCalculation).toHaveBeenCalledTimes(3)
    expect(onClose).toHaveBeenCalledOnce()
  },
)

it('requires a finite increase and an existing objective, solves isolated models, then explicitly applies the reviewed bound', async () => {
  render()
  expect(modal.show).toHaveBeenCalledOnce()
  expect(button('trial.run').disabled).toBe(true)
  selectTrial()
  const upper = required<HTMLInputElement>('input[type="number"]')
  for (const value of ['', '-1', '0', '10', '1e309']) {
    change(upper, value)
    expect(button('trial.run').disabled).toBe(true)
  }
  change(upper, '15')
  const objective = fixtureValue(document.querySelectorAll('select')[2])
  const id = objective.value
  change(objective, '')
  expect(button('trial.run').disabled).toBe(true)
  change(objective, id)
  await finish()
  const requests = vi.mocked(requestCalculation).mock.calls.map(([request]) => request)
  expect(requests).toHaveLength(2)
  const baselineRequest = fixtureValue(requests[0])
  const candidateRequest = fixtureValue(requests[1])
  expect(baselineRequest.request_id).not.toBe(candidateRequest.request_id)
  expect(
    requests.map(
      request => request.variables.find(variable => variable.id === `source:${source}`)?.upper,
    ),
  ).toEqual([10, 15])
  expect(candidateRequest.objectives).toEqual(baselineRequest.objectives)
  expect(document.body.textContent).toContain('trial.conclusion.unproven')
  expect(
    fixtureValue(useCanvasStore.getState().networkConfiguration.ports[source]).boundary,
  ).toMatchObject({
    capacity: 10,
  })
  expect(commit).not.toHaveBeenCalled()
  click(button('trial.apply'))
  expect(commit).toHaveBeenCalledOnce()
  expect(onClose).toHaveBeenCalledOnce()
  expect(
    fixtureValue(useCanvasStore.getState().networkConfiguration.ports[source]).boundary,
  ).toMatchObject({
    capacity: 15,
  })
})

it.each(['resolve', 'reject'] as const)(
  'keeps cancellation authoritative when an abort-ignoring transport later %ss',
  async settlement => {
    const pending = deferred()
    vi.mocked(requestCalculation).mockReturnValueOnce(pending.promise)
    render()
    selectTrial()
    click(button('trial.run'))
    const [request, options] = fixtureValue(vi.mocked(requestCalculation).mock.calls[0])
    expect(options.signal.aborted).toBe(false)
    click(button('trial.cancel'))
    expect(options.signal.aborted).toBe(true)
    await act(async () => {
      if (settlement === 'resolve') pending.resolve(response(request))
      else pending.reject(new Error('late transport failure'))
      await pending.promise.catch(() => {})
    })
    expect(document.querySelector('[role="status"]')).toBeNull()
    expect(document.querySelector('[aria-label="trial.comparison"]')).toBeNull()
    expect(document.body.textContent).toContain('trial.cancelled')
    expect(document.body.textContent).not.toContain('late transport failure')
    expect(button('trial.run').disabled).toBe(false)
    expect(required('footer').textContent).not.toContain('trial.apply')
    expect(requestCalculation).toHaveBeenCalledOnce()
    expect(commit).not.toHaveBeenCalled()
  },
)

it.each(['resolve', 'reject'] as const)(
  'aborts transport on unmount and isolates its late %s from a newly mounted dialog',
  async settlement => {
    const pending = deferred()
    vi.mocked(requestCalculation).mockReturnValueOnce(pending.promise)
    const first = render()
    selectTrial()
    click(button('trial.run'))
    const [request, options] = fixtureValue(vi.mocked(requestCalculation).mock.calls[0])
    first.unmount()
    expect(options.signal.aborted).toBe(true)
    expect(modal.close).toHaveBeenCalledOnce()
    render()
    selectTrial()
    await finish()
    await act(async () => {
      if (settlement === 'resolve') pending.resolve(response(request))
      else pending.reject(new Error('old document transport failure'))
      await pending.promise.catch(() => {})
    })
    expect(document.querySelector('[role="status"]')?.textContent).toBe('trial.run.complete')
    expect(document.body.textContent).not.toContain('old document transport failure')
    expect(button('trial.apply').disabled).toBe(false)
    expect(requestCalculation).toHaveBeenCalledTimes(3)
    expect(commit).not.toHaveBeenCalled()
  },
)

const edits = {
  /**
   * Invalidate the current calculation revision in the fixture store.
   * @returns {void}
   */
  revision: () => useCanvasStore.getState().invalidateCalculation(),
  /**
   * Change the duration of the fixture recipe.
   * @returns {void}
   */
  recipe: () => useRecipeStore.getState().updateRecipe('r', { duration_seconds: 2 }),
  /**
   * Change the fixture's ticks per second.
   * @returns {void}
   */
  settings: () => useSettingsStore.getState().setTps(40),
}
it.each(Object.entries(edits))(
  'invalidates eligibility after a real %s edit and drops a pending baseline before any candidate dispatch',
  async (_kind, edit) => {
    const pending = deferred()
    vi.mocked(requestCalculation).mockReturnValueOnce(pending.promise)
    render()
    selectTrial()
    click(button('trial.run'))
    const [request] = fixtureValue(vi.mocked(requestCalculation).mock.calls[0])
    act(edit)
    expect(document.body.textContent).toContain('trial.stale')
    await act(async () => {
      pending.resolve(response(request))
      await pending.promise
    })
    await eventually(() => expect(button('trial.run').disabled).toBe(true))
    expect(document.querySelector('[aria-label="trial.comparison"]')).toBeNull()
    expect(required('footer').textContent).not.toContain('trial.apply')
    expect(requestCalculation).toHaveBeenCalledOnce()
    expect(commit).not.toHaveBeenCalled()
  },
)

it.each(['document', 'unmount', 'new-run'] as const)(
  'rejects a draft-delayed application after %s invalidates its authorization',
  async reason => {
    let apply!: () => void, applicationSignal: AbortSignal | undefined
    /**
     * Capture the proposed apply action and signal without authorizing immediately.
     * @param action - Mutation supplied by the test.
     * @param _cancel - Cancellation callback supplied to the guard.
     * @param signal - Lifetime signal supplied by the dialog.
     * @returns Pending admission status while the test owns the action.
     */
    const request: RequestDocumentEdit = (action, _cancel, signal) => {
      apply = action
      applicationSignal = signal
      return 'pending'
    }
    const root = render(request)
    selectTrial()
    await finish()
    click(button('trial.apply'))
    expect(applicationSignal?.aborted).toBe(false)
    if (reason === 'document') {
      act(edits.revision)
      expect(button('trial.apply').disabled).toBe(true)
      expect(button('trial.run').disabled).toBe(true)
    }
    if (reason === 'unmount') {
      root.unmount()
      expect(applicationSignal?.aborted).toBe(true)
    }
    if (reason === 'new-run') await finish()
    act(() => apply())
    expect(commit).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(
      fixtureValue(useCanvasStore.getState().networkConfiguration.ports[source]).boundary,
    ).toMatchObject({
      capacity: 10,
    })
  },
)

it('reports a current transport failure and allows a successful retry without applying anything implicitly', async () => {
  vi.mocked(requestCalculation).mockRejectedValueOnce(new Error('solver unavailable'))
  render()
  selectTrial()
  click(button('trial.run'))
  await eventually(() => expect(document.body.textContent).toContain('solver unavailable'))
  expect(button('trial.run').disabled).toBe(false)
  expect(document.querySelector('[aria-label="trial.comparison"]')).toBeNull()
  await finish()
  expect(document.body.textContent).not.toContain('solver unavailable')
  expect(commit).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
})
