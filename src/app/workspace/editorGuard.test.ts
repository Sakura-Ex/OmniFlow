import { expect, it, vi } from 'vitest'
import { createEditorGuard } from './editorGuard'

it('keeps the first pending selection and restores its original selection on cancellation', () => {
  const guard = createEditorGuard()
  const navigate = vi.fn()
  const restore = vi.fn()
  const laterNavigate = vi.fn()
  const laterRestore = vi.fn()
  guard.register({
    dirty: true,
    /**
     * Report a successful save to the guard.
     * @returns True to admit the pending action.
     */
    save: () => true,
    discard: vi.fn(),
  })
  guard.request(navigate, restore)
  guard.request(laterNavigate, laterRestore)
  guard.cancel()
  expect(restore).toHaveBeenCalledOnce()
  expect(navigate).not.toHaveBeenCalled()
  expect(laterNavigate).not.toHaveBeenCalled()
  expect(laterRestore).toHaveBeenCalledExactlyOnceWith('busy')
  expect(guard.getSnapshot()).toMatchObject({ asking: false, returnFocus: true })
})

it('retains invalid drafts and cancels navigation when save fails or throws', async () => {
  for (const save of [
    () => false,
    () => {
      throw new Error('Validation failed')
    },
  ]) {
    const guard = createEditorGuard()
    const navigate = vi.fn()
    const restore = vi.fn()
    const discard = vi.fn()
    guard.register({ dirty: true, save, discard })
    guard.request(navigate, restore)
    await guard.save()
    expect(navigate).not.toHaveBeenCalled()
    expect(discard).not.toHaveBeenCalled()
    expect(restore).toHaveBeenCalledOnce()
    expect(guard.hasDraft()).toBe(true)
    expect(guard.getSnapshot()).toMatchObject({
      asking: false,
      saving: false,
      failed: true,
      returnFocus: true,
    })
  }
})

it('executes a pending action only once across repeated asynchronous save clicks', async () => {
  const guard = createEditorGuard()
  let complete!: (saved: boolean) => void
  /**
   * Hold the draft save until the test supplies its result.
   * @returns A promise controlled by the fixture's completion callback.
   */
  const save = vi.fn(
    () =>
      new Promise<boolean>(resolve => {
        complete = resolve
      }),
  )
  const navigate = vi.fn()
  guard.register({ dirty: true, save, discard: vi.fn() })
  guard.request(navigate)
  const first = guard.save()
  const second = guard.save()
  guard.cancel()
  guard.discard()
  expect(guard.getSnapshot().saving).toBe(true)
  complete(true)
  await Promise.all([first, second])
  expect(save).toHaveBeenCalledOnce()
  expect(navigate).toHaveBeenCalledOnce()
  expect(guard.getSnapshot()).toMatchObject({ asking: false, saving: false })
})

it('invalidates a pending async save on document replacement', async () => {
  const guard = createEditorGuard()
  let complete!: (saved: boolean) => void
  const navigateOldDocument = vi.fn()
  guard.register({
    dirty: true,
    /**
     * Exercise the configured draft-save outcome in the guard.
     * @returns Promise for the configured draft-save result.
     */
    save: () =>
      new Promise(resolve => {
        complete = resolve
      }),
    discard: vi.fn(),
  })
  guard.request(navigateOldDocument)
  const saving = guard.save()
  guard.reset()
  complete(true)
  await saving
  expect(navigateOldDocument).not.toHaveBeenCalled()
  expect(guard.hasDraft()).toBe(false)
  expect(guard.getSnapshot().asking).toBe(false)
})

it('discards through the editor before navigation and does not prompt for clean view actions', () => {
  const guard = createEditorGuard()
  const calls: string[] = []
  guard.register({
    dirty: true,
    /**
     * Report a successful save to the guard.
     * @returns True to admit the pending action.
     */
    save: () => true,
    /**
     * Record the guard calling discard.
     * @returns New call count in the fixture log.
     */
    discard: () => calls.push('discard'),
  })
  guard.request(() => calls.push('navigate'))
  guard.discard()
  expect(calls).toEqual(['discard', 'navigate'])
  guard.register({
    dirty: false,
    /**
     * Report a successful save to the guard.
     * @returns True to admit the pending action.
     */
    save: () => true,
    discard: vi.fn(),
  })
  guard.request(() => calls.push('clean'))
  expect(calls).toEqual(['discard', 'navigate', 'clean'])
  expect(guard.getSnapshot().asking).toBe(false)
})

it.each(['reset', 'disposed'] as const)(
  'settles an asynchronous save once on %s and ignores its late success',
  async reason => {
    const guard = createEditorGuard(),
      accepted = vi.fn(),
      cancelled = vi.fn()
    let complete!: (value: boolean) => void
    guard.register({
      dirty: true,
      /** Provide a discard callback for a draft with no cleanup effects. */
      discard: () => {},
      /**
       * Exercise the configured draft-save outcome in the guard.
       * @returns Promise for the configured draft-save result.
       */
      save: () =>
        new Promise(resolve => {
          complete = resolve
        }),
    })
    expect(guard.request(accepted, cancelled)).toBe('pending')
    const saving = guard.save()
    guard.reset(reason)
    expect(cancelled).toHaveBeenCalledExactlyOnceWith(reason)
    complete(true)
    await saving
    expect(accepted).not.toHaveBeenCalled()
    expect(cancelled).toHaveBeenCalledOnce()
  },
)

it('settles discard failure without accepting and allows a fresh request', () => {
  const guard = createEditorGuard(),
    accepted = vi.fn(),
    cancelled = vi.fn()
  guard.register({
    dirty: true,
    /**
     * Report a successful save to the guard.
     * @returns True to admit the pending action.
     */
    save: () => true,
    /** Simulate failure while discarding the draft. */
    discard: () => {
      throw new Error('discard failed')
    },
  })
  guard.request(accepted, cancelled)
  guard.discard()
  expect(cancelled).toHaveBeenCalledExactlyOnceWith('discard-failed')
  expect(accepted).not.toHaveBeenCalled()
  expect(guard.getSnapshot().failed).toBe(true)
  expect(guard.request(accepted, cancelled)).toBe('pending')
  guard.cancel()
  expect(cancelled).toHaveBeenCalledTimes(2)
})

it('releases only an aborted request while keeping later requests usable', () => {
  const guard = createEditorGuard(),
    owner = new AbortController(),
    accepted = vi.fn(),
    cancelled = vi.fn()
  guard.register({
    dirty: true,
    /**
     * Report a failed save to the guard.
     * @returns False to keep the draft open.
     */
    save: () => false,
    /** Provide a discard callback for a draft with no cleanup effects. */
    discard: () => {},
  })
  expect(guard.request(accepted, cancelled, owner.signal)).toBe('pending')
  owner.abort()
  expect(cancelled).toHaveBeenCalledExactlyOnceWith('disposed')
  expect(guard.getSnapshot().asking).toBe(false)
  expect(guard.request(accepted, cancelled, owner.signal)).toBe('rejected')
  expect(guard.request(accepted, cancelled)).toBe('pending')
  expect(accepted).not.toHaveBeenCalled()
})
