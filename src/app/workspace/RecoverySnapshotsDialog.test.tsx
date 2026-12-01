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
import { encodeCanvasDocument } from '@/features/file-io/canvasDocument'
import { createBlankDocument } from '@/features/file-io/createBlankDocument'
import {
  getDocumentRecovery,
  listDocumentRecovery,
  saveDocumentRecovery,
  type DocumentRecoveryRecord,
} from '@/features/file-io/documentRecovery'
import { captureDocument } from '@/features/file-io/captureDocument'
import { RecoverySnapshotsDialog } from './RecoverySnapshotsDialog'
import { createEditorGuard } from './editorGuard'
import type { DocumentEditCancellation } from '@/common/types/documentOperation'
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
vi.mock('@/features/file-io/documentRecovery', () => ({
  getDocumentRecovery: vi.fn(),
  listDocumentRecovery: vi.fn(),
  saveDocumentRecovery: vi.fn(),
}))
vi.mock('@/features/file-io/captureDocument', () => ({ captureDocument: vi.fn() }))
const onClose = vi.fn(),
  onApply = vi.fn()
let identity: symbol, source: DocumentRecoveryRecord
let pending: (() => void) | undefined,
  cancelled: ((reason?: DocumentEditCancellation) => void) | undefined
/**
 * Run the supplied mutation immediately in the test.
 * @param action - Action issued by the component through the injected callback.
 * @returns {void}
 */
const request = vi.fn<
  (action: () => void, cancel?: (reason?: DocumentEditCancellation) => void) => void
>(action => action())
/**
 * Mount a recovery picker wired to the fixture guard and callbacks.
 * @returns Mounted recovery picker fixture.
 */
const render = () =>
  mount(
    <RecoverySnapshotsDialog
      request={(action, cancel) => {
        const accept = vi.fn(action)
        request(accept, reason => cancel?.(reason ?? 'cancelled'))
        return accept.mock.calls.length ? 'accepted' : 'pending'
      }}
      getDocumentIdentity={() => identity}
      onApply={onApply}
      onClose={onClose}
    />,
  )
/**
 * Mount the recovery picker and wait until its record list is populated.
 * @returns Promise for the mounted fixture after the record list loads.
 */
const ready = async () => {
  const root = render()
  await eventually(() => expect(document.querySelector('option[value=source]')).not.toBeNull())
  change(required<HTMLSelectElement>('select'), 'source')
  return root
}
/**
 * Create a promise that the test settles explicitly to model pending recovery work.
 * @returns Unsettled promise paired with its external resolver.
 */
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => {
    resolve = done
  })
  return { promise, resolve }
}
beforeEach(() => {
  vi.clearAllMocks()
  identity = Symbol('document')
  pending = undefined
  cancelled = undefined
  source = {
    id: 'source',
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-02T00:00:00.000Z',
    reason: 'automatic',
    revision: 3,
    document: encodeCanvasDocument(createBlankDocument()),
  }
  vi.mocked(captureDocument)
    .mockReset()
    .mockReturnValue(encodeCanvasDocument(createBlankDocument()))
  vi.mocked(listDocumentRecovery)
    .mockReset()
    .mockResolvedValue({ records: [source], issues: [] })
  vi.mocked(getDocumentRecovery)
    .mockReset()
    .mockImplementation(() => Promise.resolve(structuredClone(source)))
  vi.mocked(saveDocumentRecovery).mockReset().mockResolvedValue('saved')
  request.mockReset().mockImplementation(action => action())
})
afterEach(() => vi.restoreAllMocks())
it('backs up committed inputs before applying the selected recovery exactly once', async () => {
  await ready()
  expect(document.body.textContent).toContain('recovery.counts')
  expect(modal.show).toHaveBeenCalledOnce()
  const current = captureDocument()
  click(button('recovery.restore'))
  click(button('recovery.restoring'))
  await eventually(() => expect(onClose).toHaveBeenCalledOnce())
  expect(saveDocumentRecovery).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ reason: 'before_restore', revision: 0, document: current }),
  )
  expect(onApply).toHaveBeenCalledExactlyOnceWith(source.document)
  expect(fixtureValue(vi.mocked(saveDocumentRecovery).mock.invocationCallOrder[0])).toBeLessThan(
    fixtureValue(onApply.mock.invocationCallOrder[0]),
  )
  expect(getDocumentRecovery).toHaveBeenCalledTimes(2)
})
it.each(['capture', 'backup', 'read'] as const)(
  'retains current inputs and allows retry after %s failure',
  async failure => {
    await ready()
    if (failure === 'capture')
      vi.mocked(captureDocument).mockImplementationOnce(() => {
        throw new Error('failure')
      })
    if (failure === 'backup')
      vi.mocked(saveDocumentRecovery).mockRejectedValueOnce(new Error('failure'))
    if (failure === 'read')
      vi.mocked(getDocumentRecovery).mockRejectedValueOnce(new Error('failure'))
    click(button('recovery.restore'))
    await eventually(() => expect(required('[role=alert]').textContent).toContain('failure'))
    expect(onApply).not.toHaveBeenCalled()
    expect(button('recovery.restore').disabled).toBe(false)
    click(button('recovery.restore'))
    await eventually(() => expect(onApply).toHaveBeenCalledOnce())
  },
)
it.each(['replace', 'content', 'unmount', 'source'] as const)(
  'rejects %s changes while backup is pending',
  async changeKind => {
    const root = await ready(),
      write = deferred<'saved'>()
    vi.mocked(saveDocumentRecovery).mockReturnValueOnce(write.promise)
    click(button('recovery.restore'))
    await eventually(() => expect(saveDocumentRecovery).toHaveBeenCalledOnce())
    if (changeKind === 'replace') identity = Symbol('replacement')
    if (changeKind === 'content')
      vi.mocked(captureDocument).mockReturnValue({
        ...captureDocument(),
        environment: { ...captureDocument().environment, ticksPerSecond: 40 },
      })
    if (changeKind === 'source') source = { ...source, revision: 4 }
    if (changeKind === 'unmount') root.unmount()
    await act(async () => {
      write.resolve('saved')
      await write.promise
    })
    if (changeKind !== 'unmount')
      await eventually(() => expect(button('recovery.restore').disabled).toBe(false))
    expect(onApply).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  },
)
it('re-enters draft arbitration after storage and re-reads after delayed acceptance', async () => {
  await ready()
  request
    .mockImplementationOnce(action => action())
    .mockImplementationOnce((action, cancel) => {
      pending = action
      cancelled = cancel
    })
  click(button('recovery.restore'))
  await eventually(() => expect(pending).toBeTypeOf('function'))
  source = { ...source, revision: 4 }
  act(() => fixtureValue(pending)())
  await eventually(() =>
    expect(required('[role=alert]').textContent).toContain('recovery.sourceChanged'),
  )
  expect(onApply).not.toHaveBeenCalled()
  expect(getDocumentRecovery).toHaveBeenCalledTimes(3)
})
it.each(['cancel', 'invalid', 'throw', 'discard'] as const)(
  'returns to the retained draft after %s',
  async outcome => {
    const origin = document.body.appendChild(document.createElement('button'))
    origin.focus()
    const root = await ready()
    const dialog = required<HTMLDialogElement>('dialog')
    const field = document.body.appendChild(document.createElement('input'))
    const focus = vi.spyOn(origin, 'focus')
    onClose.mockImplementationOnce(() => {
      expect(dialog.open).toBe(false)
      field.focus()
    })
    const guard = createEditorGuard(),
      discard = vi.fn()
    guard.register({
      dirty: true,
      /** Simulate failure while discarding the draft. */
      discard: () => {
        discard()
        throw new Error('discard failed')
      },
      /**
       * Exercise the configured draft-save outcome in the guard.
       * @returns Whether the fixture accepts the draft save.
       */
      save: () => {
        if (outcome === 'throw') throw new Error('invalid')
        return false
      },
    })
    request.mockImplementation(guard.request)
    click(button('recovery.restore'))
    expect(guard.getSnapshot().asking).toBe(true)
    await act(async () => {
      if (outcome === 'cancel') guard.cancel()
      else if (outcome === 'discard') guard.discard()
      else await guard.save()
    })
    await eventually(() => expect(onClose).toHaveBeenCalledOnce())
    expect(onApply).not.toHaveBeenCalled()
    expect(saveDocumentRecovery).not.toHaveBeenCalled()
    expect(discard).toHaveBeenCalledTimes(outcome === 'discard' ? 1 : 0)
    expect(guard.hasDraft()).toBe(true)
    expect(guard.getSnapshot()).toMatchObject({
      asking: false,
      returnFocus: true,
      failed: outcome !== 'cancel',
    })
    expect(modal.close).toHaveBeenCalledOnce()
    root.unmount()
    expect(modal.close).toHaveBeenCalledOnce()
    expect(focus).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(field)
  },
)
it('rejects synchronous busy Escape, retries after failure and aborts the owner before native cleanup', async () => {
  const root = await ready(),
    read = deferred<DocumentRecoveryRecord | undefined>()
  vi.mocked(getDocumentRecovery).mockReturnValueOnce(read.promise)
  let signal: AbortSignal | undefined
  request.mockImplementationOnce(action => {
    action()
    const event = new Event('cancel', { cancelable: true })
    required('dialog').dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })
  click(button('recovery.restore'))
  expect(onClose).not.toHaveBeenCalled()
  await act(async () => {
    read.resolve(undefined)
    await read.promise
  })
  act(() => {
    required('dialog').dispatchEvent(new Event('cancel', { cancelable: true }))
  })
  expect(onClose).toHaveBeenCalledOnce()
  root.unmount()
  onClose.mockClear()
  // A pending guard request receives this modal lifetime's abort before native release.
  const next = mount(
    <RecoverySnapshotsDialog
      request={(_action, _cancel, current) => {
        signal = current
        return 'pending'
      }}
      getDocumentIdentity={() => identity}
      onApply={onApply}
      onClose={onClose}
    />,
  )
  await eventually(() => expect(document.querySelector('option[value=source]')).not.toBeNull())
  change(required<HTMLSelectElement>('select'), 'source')
  click(button('recovery.restore'))
  expect(signal?.aborted).toBe(false)
  const close = vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(function (
    this: HTMLDialogElement,
  ) {
    expect(signal?.aborted).toBe(true)
    this.open = false
  })
  next.unmount()
  expect(close).toHaveBeenCalledOnce()
  expect(onClose).not.toHaveBeenCalled()
})
it('settles cancellation after backup and rejects replacement during the initial guard', async () => {
  const root = await ready()
  request
    .mockImplementationOnce(action => action())
    .mockImplementationOnce((action, cancel) => {
      pending = action
      cancelled = cancel
    })
  click(button('recovery.restore'))
  await eventually(() => expect(cancelled).toBeTypeOf('function'))
  act(() => fixtureValue(cancelled)())
  await eventually(() => expect(onClose).toHaveBeenCalledOnce())
  expect(onApply).not.toHaveBeenCalled()
  expect(saveDocumentRecovery).toHaveBeenCalledOnce()
  root.unmount()
  onClose.mockClear()
  vi.mocked(saveDocumentRecovery).mockClear()
  await ready()
  request.mockImplementationOnce(action => {
    pending = action
  })
  click(button('recovery.restore'))
  identity = Symbol('replacement')
  act(() => fixtureValue(pending)())
  await eventually(() => expect(button('recovery.restore').disabled).toBe(false))
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
  expect(onApply).not.toHaveBeenCalled()
})
it('retains missing selection, retries failed refresh, and ignores reads after unmount', async () => {
  const root = await ready()
  vi.mocked(listDocumentRecovery).mockRejectedValueOnce(new Error('cannot refresh'))
  click(button('recovery.refresh'))
  await eventually(() => expect(required('[role=alert]').textContent).toContain('cannot refresh'))
  expect(required<HTMLSelectElement>('select').value).toBe('source')
  expect(button('recovery.restore').disabled).toBe(false)
  vi.mocked(listDocumentRecovery).mockResolvedValueOnce({ records: [], issues: [] })
  click(button('recovery.refresh'))
  await eventually(() => expect(button('recovery.restore').disabled).toBe(true))
  expect(required<HTMLSelectElement>('select').value).toBe('source')
  expect(document.body.textContent).toContain('recovery.missing')
  root.unmount()
  const read = deferred<DocumentRecoveryRecord | undefined>()
  const nextRoot = await ready()
  vi.mocked(getDocumentRecovery).mockReturnValueOnce(read.promise)
  click(button('recovery.restore'))
  nextRoot.unmount()
  await act(async () => {
    read.resolve(source)
    await read.promise
  })
  expect(onApply).not.toHaveBeenCalled()
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
})
it('reports initial storage failure without claiming an empty recovery library', async () => {
  vi.mocked(listDocumentRecovery).mockRejectedValueOnce(new Error('storage offline'))
  render()
  await eventually(() => expect(required('[role=alert]').textContent).toContain('storage offline'))
  expect(document.body.textContent).not.toContain('recovery.empty')
  click(button('recovery.refresh'))
  await eventually(() => expect(document.querySelector('option[value=source]')).not.toBeNull())
})
