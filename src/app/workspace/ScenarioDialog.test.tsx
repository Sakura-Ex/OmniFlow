// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { act } from 'react'
import {
  button,
  change,
  click,
  eventually,
  modal,
  mount,
  required,
} from '../../../tests/helpers/reactDom'
import { requestCalculation } from '@/features/calculation/calculationTransport'
import { captureDocument } from '@/features/file-io/captureDocument'
import {
  createScenarioSnapshot,
  listScenarioSnapshots,
  saveScenarioSnapshot,
} from '@/features/file-io/scenarioSnapshots'
import { createEditorGuard } from './editorGuard'
import { ScenarioDialog } from './ScenarioDialog'
vi.mock('@/common/i18n', () => ({
  /**
   * Supply a deterministic translator for the rendered fixture.
   * @returns Translation fixture with a stable translation function.
   */
  useTranslation: () => ({
    /**
     * Expose translation keys and fixture substitutions for assertions.
     * @param key - Translation key used by the component.
     * @returns Deterministic text derived from the translation key.
     */
    t: (key: string) => key,
  }),
}))
vi.mock('@/features/calculation/calculationTransport', () => ({ requestCalculation: vi.fn() }))
vi.mock('@/features/file-io/scenarioSnapshots', async original => ({
  ...(await original<typeof import('@/features/file-io/scenarioSnapshots')>()),
  listScenarioSnapshots: vi.fn(),
  saveScenarioSnapshot: vi.fn(),
}))
const guard = createEditorGuard(),
  onClose = vi.fn(),
  onApply = vi.fn()
/**
 * Mount the scenario comparison dialog with the shared draft guard.
 * @returns Mounted scenario dialog.
 */
const render = () =>
  mount(<ScenarioDialog request={guard.request} onClose={onClose} onApply={onApply} />)
/**
 * Set the scenario name field.
 * @param value - Value chosen for this test case.
 * @returns {void}
 */
const name = (value: string) => change(required<HTMLInputElement>('input'), value)
beforeEach(() => {
  guard.reset()
  vi.clearAllMocks()
  vi.mocked(listScenarioSnapshots).mockReset().mockResolvedValue({ snapshots: [], issues: [] })
  vi.mocked(saveScenarioSnapshot).mockReset().mockResolvedValue('saved-id')
})
afterEach(() => vi.restoreAllMocks())
it('keeps the name and current close callback while rejecting Escape during persistence', async () => {
  let reject!: (error: Error) => void
  const write = new Promise<string>((_, fail) => {
    reject = fail
  })
  vi.mocked(saveScenarioSnapshot).mockReturnValueOnce(write)
  const root = render()
  name('Retained')
  const input = required<HTMLInputElement>('input'),
    dialog = required<HTMLDialogElement>('dialog')
  const close = vi.fn()
  root.render(<ScenarioDialog request={guard.request} onClose={close} onApply={onApply} />)
  expect(required('input')).toBe(input)
  expect(input.value).toBe('Retained')
  click(button('scenario.saveCurrent'))
  const cancel = new Event('cancel', { cancelable: true })
  act(() => {
    dialog.dispatchEvent(cancel)
  })
  click(button('common.close'))
  expect(cancel.defaultPrevented).toBe(true)
  expect(close).not.toHaveBeenCalled()
  expect(dialog.open).toBe(true)
  await act(async () => {
    reject(new Error('retry'))
    await write.catch(() => {})
  })
  act(() => {
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
  })
  expect(close).toHaveBeenCalledOnce()
  expect(onClose).not.toHaveBeenCalled()
  expect(modal.show).toHaveBeenCalledOnce()
})
it.each(['close', 'escape'] as const)(
  'allows %s during comparison and aborts before modal cleanup',
  async reason => {
    const snapshot = createScenarioSnapshot('Compared', captureDocument())
    vi.mocked(listScenarioSnapshots).mockResolvedValue({ snapshots: [snapshot], issues: [] })
    let reject!: (error: Error) => void
    const comparison = new Promise<Awaited<ReturnType<typeof requestCalculation>>>((_, fail) => {
      reject = fail
    })
    vi.mocked(requestCalculation).mockReturnValueOnce(comparison)
    const root = render()
    await eventually(() => expect(document.querySelectorAll('option')).toHaveLength(4))
    for (const select of document.querySelectorAll('select')) change(select, snapshot.id)
    click(button('scenario.calculate'))
    expect(requestCalculation).toHaveBeenCalledOnce()
    const signal = fixtureValue(vi.mocked(requestCalculation).mock.calls[0])[1].signal
    expect(signal).toBeDefined()
    expect(signal.aborted).toBe(false)
    expect(button('common.close').disabled).toBe(false)
    if (reason === 'close') click(button('common.close'))
    else {
      const event = new Event('cancel', { cancelable: true })
      act(() => {
        required('dialog').dispatchEvent(event)
      })
      expect(event.defaultPrevented).toBe(true)
    }
    expect(onClose).toHaveBeenCalledOnce()
    const close = vi.spyOn(HTMLDialogElement.prototype, 'close')
    close.mockImplementation(function (this: HTMLDialogElement) {
      expect(signal.aborted).toBe(true)
      this.open = false
      modal.close(this)
    })
    root.unmount()
    expect(close).toHaveBeenCalledOnce()
    await act(async () => {
      reject(new Error('late comparison'))
      await comparison.catch(() => {})
    })
    expect(requestCalculation).toHaveBeenCalledOnce()
    expect(onClose).toHaveBeenCalledOnce()
  },
)
it.each(['cancel', 'invalid'] as const)(
  'returns to the draft after %s without capturing',
  async outcome => {
    render()
    name('Draft')
    guard.register({
      dirty: true,
      /**
       * Report a failed save to the guard.
       * @returns False to keep the draft open.
       */
      save: () => false,
      discard: vi.fn(),
    })
    click(button('scenario.saveCurrent'))
    await act(async () => {
      if (outcome === 'cancel') guard.cancel()
      else await guard.save()
    })
    expect(onClose).toHaveBeenCalledOnce()
    expect(saveScenarioSnapshot).not.toHaveBeenCalled()
  },
)
it('arbitrates applying a selected snapshot through the same draft guard', async () => {
  const snapshot = createScenarioSnapshot('Saved', captureDocument())
  vi.mocked(listScenarioSnapshots).mockResolvedValue({ snapshots: [snapshot], issues: [] })
  render()
  await eventually(() => expect(document.querySelectorAll('option')).toHaveLength(4))
  change(fixtureValue(document.querySelectorAll('select')[1]), snapshot.id)
  guard.register({
    dirty: true,
    /**
     * Report a failed save to the guard.
     * @returns False to keep the draft open.
     */
    save: () => false,
    discard: vi.fn(),
  })
  click(button('scenario.apply'))
  await act(async () => {
    await guard.save()
  })
  expect(onClose).toHaveBeenCalledOnce()
  expect(onApply).not.toHaveBeenCalled()
})
it('retains successful saves and disables duplicate retry when subsequent refresh fails', async () => {
  vi.mocked(listScenarioSnapshots)
    .mockResolvedValueOnce({ snapshots: [], issues: [] })
    .mockRejectedValueOnce(new Error('refresh failed'))
  render()
  name('Saved once')
  click(button('scenario.saveCurrent'))
  await eventually(() => expect(required('[role=alert]').textContent).toBe('Error: refresh failed'))
  expect(saveScenarioSnapshot).toHaveBeenCalledOnce()
  expect(required<HTMLInputElement>('input').value).toBe('')
  expect(button('scenario.saveCurrent').disabled).toBe(true)
  expect(button('scenario.apply').disabled).toBe(false)
  expect(required('[role=status]').textContent).toBe('scenario.saved')
})
it('preserves name after write failure for retry', async () => {
  vi.mocked(saveScenarioSnapshot).mockRejectedValueOnce(new Error('write failed'))
  render()
  name('Retry')
  click(button('scenario.saveCurrent'))
  await eventually(() => expect(required('[role=alert]').textContent).toBe('Error: write failed'))
  expect(required<HTMLInputElement>('input').value).toBe('Retry')
  expect(button('scenario.saveCurrent').disabled).toBe(false)
  expect(document.querySelector('[role=status]')).toBeNull()
})
it('ignores superseded list failures after saving and late saves after unmount', async () => {
  let reject!: (error: Error) => void
  const read = new Promise<Awaited<ReturnType<typeof listScenarioSnapshots>>>((_, fail) => {
    reject = fail
  })
  vi.mocked(listScenarioSnapshots).mockReturnValueOnce(read)
  const root = render()
  name('New')
  click(button('scenario.saveCurrent'))
  await eventually(() => expect(required('[role=status]').textContent).toBe('scenario.saved'))
  await act(async () => {
    reject(new Error('stale'))
    await read.catch(() => {})
  })
  expect(document.querySelector('[role=alert]')).toBeNull()
  let resolve!: (id: string) => void
  const saved = new Promise<string>(done => {
    resolve = done
  })
  vi.mocked(saveScenarioSnapshot).mockReturnValueOnce(saved)
  name('Late')
  click(button('scenario.saveCurrent'))
  root.unmount()
  const calls = vi.mocked(listScenarioSnapshots).mock.calls.length
  await act(async () => {
    resolve('late')
    await saved
  })
  expect(listScenarioSnapshots).toHaveBeenCalledTimes(calls)
  expect(onClose).not.toHaveBeenCalled()
})
