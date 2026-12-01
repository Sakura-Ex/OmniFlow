// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { act } from 'react'
import {
  button,
  change,
  click,
  eventually,
  mount,
  required,
  modal,
} from '../../../tests/helpers/reactDom'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { runParameterScan, type ParameterScanRun } from '@/features/calculation/parameterScan'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { ParameterScanDialog } from './ParameterScanDialog'
const baseline = vi.hoisted(() => ({ current: true }))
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
vi.mock('./trialDocument', () => ({
  /**
   * Build trial input from the compiler fixture.
   * @returns Current trial input fixture.
   */
  captureTrialInput: () => compilerFixture(),
  /**
   * Read the test flag that controls whether trial inputs are still current.
   * @returns Whether the captured trial input is current.
   */
  isTrialInputCurrent: () => baseline.current,
}))
vi.mock('@/features/calculation/parameterScan', async original => ({
  ...(await original<typeof import('@/features/calculation/parameterScan')>()),
  runParameterScan: vi.fn(),
}))
const onClose = vi.fn(),
  originalCanvas = useCanvasStore.getState()
const outcome: ParameterScanRun = {
  status: 'complete',
  parameter: { kind: 'boundary', portKey: '["s","s"]' },
  before: 10,
  unit: 'item/s',
  values: [0, 10],
  points: [],
}
/**
 * Mount a parameter scan dialog with the shared close spy.
 * @returns Mounted parameter scan dialog.
 */
const render = () => mount(<ParameterScanDialog onClose={onClose} />)
/**
 * Set a scan field by its zero-based input position.
 * @param index - Zero-based input index.
 * @param value - Value chosen for this test case.
 * @returns {void}
 */
const field = (index: number, value: string) =>
  change(fixtureValue(document.querySelectorAll('input')[index]), value)
/**
 * Select a bound parameter in the scan dialog.
 * @returns {void}
 */
const selectBound = () =>
  change(
    required<HTMLSelectElement>('select'),
    required<HTMLOptionElement>('option[value]:not([value=""])').value,
  )
beforeEach(() => {
  baseline.current = true
  onClose.mockReset()
  vi.mocked(runParameterScan).mockReset().mockResolvedValue(outcome)
})
afterEach(() => {
  act(() => useCanvasStore.setState(originalCanvas, true))
})
it('validates finite ranges/counts, dispatches explicit parameters and clears results after changes', async () => {
  render()
  expect(button('scan.run').disabled).toBe(true)
  selectBound()
  expect(button('scan.run').disabled).toBe(false)
  for (const [index, value] of [
    [0, '-1'],
    [1, '0'],
    [2, '32'],
    [2, '2.5'],
    [1, ''],
  ] as const) {
    field(index, value)
    expect(button('scan.run').disabled).toBe(true)
    field(0, '0')
    field(1, '10')
    field(2, '5')
  }
  click(button('scan.run'))
  await eventually(() =>
    expect(document.querySelector('[aria-label="scan.results"]')).not.toBeNull(),
  )
  expect(runParameterScan).toHaveBeenCalledOnce()
  expect(fixtureValue(vi.mocked(runParameterScan).mock.calls[0])[0]).toMatchObject({
    parameter: { kind: 'boundary', portKey: '["s","s"]' },
    min: 0,
    max: 10,
    samples: 5,
    budgetMs: 10000,
  })
  field(1, '20')
  expect(document.querySelector('[aria-label="scan.results"]')).toBeNull()
})
it.each(['range', 'document', 'cancel', 'close', 'escape', 'unmount'] as const)(
  'invalidates active work on %s and rejects late completion',
  async reason => {
    let resolve!: (result: ParameterScanRun) => void
    const run = new Promise<ParameterScanRun>(done => {
      resolve = done
    })
    vi.mocked(runParameterScan).mockReturnValueOnce(run)
    /**
     * Accept cancellation and hold the scan POST until its signal aborts.
     * @param _url - Destination supplied by the scan controller.
     * @param init - Request settings carrying the method and abort signal.
     * @returns A fulfilled cancellation response or a pending POST that rejects on abort.
     */
    const fetcher = vi.fn<typeof fetch>((_url, init) =>
      init?.method === 'DELETE'
        ? Promise.resolve(Response.json({ cancelled: true }))
        : new Promise((_resolve, reject) => {
            const signal = init?.signal
            signal?.addEventListener(
              'abort',
              () =>
                reject(
                  signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason)),
                ),
              { once: true },
            )
          }),
    )
    vi.stubGlobal('fetch', fetcher)
    const root = render()
    selectBound()
    click(button('scan.run'))
    expect(button('scan.run').disabled).toBe(true)
    const options = fixtureValue(vi.mocked(runParameterScan).mock.calls[0])[0]
    const request = { solver_options: { time_limit_ms: 5000 } } as Parameters<
      typeof options.solve
    >[0]
    const pending = options.solve(request)
    const rejection = expect(pending).rejects.toThrow()
    const [, init] = fixtureValue(fetcher.mock.calls[0])
    const signal = fixtureValue(init?.signal ?? undefined)
    expect(signal.aborted).toBe(false)
    if (reason === 'range') field(1, '20')
    if (reason === 'document') {
      baseline.current = false
      act(() => useCanvasStore.setState({ isDirty: !originalCanvas.isDirty }))
    }
    if (reason === 'cancel') click(button('trial.cancel'))
    if (reason === 'close' || reason === 'escape') {
      const latestClose = vi.fn()
      root.render(<ParameterScanDialog onClose={latestClose} />)
      expect(modal.show).toHaveBeenCalledOnce()
      expect(button('common.close').disabled).toBe(false)
      if (reason === 'close') click(button('common.close'))
      else {
        const cancel = new Event('cancel', { cancelable: true })
        void act(() => required('dialog').dispatchEvent(cancel))
        expect(cancel.defaultPrevented).toBe(true)
      }
      expect(latestClose).toHaveBeenCalledOnce()
      expect(onClose).not.toHaveBeenCalled()
      expect(required<HTMLDialogElement>('dialog').open).toBe(true)
      expect(modal.close).not.toHaveBeenCalled()
    }
    if (reason === 'unmount') {
      modal.close.mockImplementationOnce(() => {
        expect(options.isCurrent()).toBe(false)
        expect(signal.aborted).toBe(true)
      })
      root.unmount()
    }
    await rejection
    expect(signal.aborted).toBe(true)
    expect(options.isCurrent()).toBe(false)
    await act(async () => {
      resolve(outcome)
      await run
    })
    expect(document.querySelector('[aria-label="scan.results"]')).toBeNull()
    if (reason === 'document') {
      expect(document.body.textContent).toContain('scan.stale')
      expect(button('scan.run').disabled).toBe(true)
    }
    if (reason === 'range' || reason === 'cancel') expect(button('scan.run').disabled).toBe(false)
    if (reason === 'cancel') expect(document.body.textContent).toContain('scan.cancelled')
    if (reason === 'unmount') expect(modal.close).toHaveBeenCalledOnce()
  },
)
it('restores origin focus after aborting and unsubscribing, and ignores late errors after unmount', async () => {
  const trigger = document.body.appendChild(document.createElement('button'))
  trigger.focus()
  let subscriptions = 0
  const subscribe = useCanvasStore.subscribe
  const subscription = vi.spyOn(useCanvasStore, 'subscribe').mockImplementation(listener => {
    ++subscriptions
    const stop = subscribe(listener)
    return () => {
      --subscriptions
      stop()
    }
  })
  let reject!: (error: Error) => void
  const run = new Promise<ParameterScanRun>((_resolve, fail) => {
    reject = fail
  })
  vi.mocked(runParameterScan).mockReturnValueOnce(run)
  try {
    const root = render()
    selectBound()
    click(button('scan.run'))
    const options = fixtureValue(vi.mocked(runParameterScan).mock.calls[0])[0]
    expect(options.isCurrent()).toBe(true)
    expect(subscriptions).toBeGreaterThan(0)
    modal.close.mockImplementationOnce(() => {
      expect(options.isCurrent()).toBe(false)
      expect(subscriptions).toBe(0)
    })
    required<HTMLSelectElement>('select').focus()
    root.unmount()
    expect(modal.close).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(trigger)
    expect(onClose).not.toHaveBeenCalled()
    await act(async () => {
      reject(new Error('late scan failure'))
      await run.catch(() => {})
    })
    expect(document.querySelector('[role=alert]')).toBeNull()
  } finally {
    subscription.mockRestore()
  }
})
