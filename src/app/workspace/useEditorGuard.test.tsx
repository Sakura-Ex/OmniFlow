// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, eventually, click, modal, required } from '../../../tests/helpers/reactDom'
import type { EditorDraft } from '@/common/components/EditorDraftContext'
import { DraftLeaveDialog } from './DraftLeaveDialog'
import { useEditorGuard } from './useEditorGuard'

let guard: ReturnType<typeof useEditorGuard>
const apply = vi.fn()

beforeEach(() => {
  apply.mockClear()
  const value: unknown = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'focus')?.value
  if (typeof value !== 'function') throw new Error('HTMLElement.prototype.focus must be callable')
  const nativeFocus = value
  // Match the browser constraint: React autoFocus runs before showModal's effect.
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
    this: HTMLElement,
    options?: FocusOptions,
  ) {
    if (!this.closest('dialog:not([open])')) nativeFocus.call(this, options)
  })
})
afterEach(() => vi.restoreAllMocks())

/** Exercise the real guard and leave dialog while retaining a docked editor's DOM.
 * @param props - Editor availability and validation state.
 * @param props.unavailable - Reason the remembered window control cannot receive focus.
 * @param props.invalid - Whether the machine limit has failed validation.
 * @param props.save - Editor-owned save, including delayed validation or commit.
 * @returns A persistent editor and its guarded operation dialog.
 */
function Harness({
  unavailable,
  invalid = false,
  save = () => false,
}: {
  unavailable?: 'hidden' | 'inert' | 'disabled'
  invalid?: boolean
  save?: EditorDraft['save']
}) {
  const current = useEditorGuard()
  useLayoutEffect(() => {
    guard = current
    current.register({
      dirty: true,
      save,
      /** Provide a discard callback for a draft with no cleanup effects. */
      discard: () => {},
    })
  })
  return (
    <>
      <aside data-workspace-properties tabIndex={-1}>
        <button>Recipe tab</button>
        <header hidden={unavailable === 'hidden'} inert={unavailable === 'inert'}>
          <button data-dock disabled={unavailable === 'disabled'}>
            Return to sidebar
          </button>
        </header>
        <input aria-label="Machine name" defaultValue="Draft machine" />
        <input aria-label="Machine limit" aria-invalid={invalid || undefined} />
      </aside>
      <button data-apply onClick={() => current.request(apply)}>
        Apply trial
      </button>
      {current.asking && (
        <DraftLeaveDialog
          saving={current.saving}
          onSave={current.save}
          onDiscard={current.discard}
          onCancel={current.cancel}
        />
      )}
    </>
  )
}

it('requests browser confirmation while the registered draft is dirty', () => {
  const view = mount(<Harness />)
  const dirty = new Event('beforeunload', { cancelable: true })
  const legacy = vi.spyOn(dirty, 'returnValue', 'set')
  window.dispatchEvent(dirty)
  expect(dirty.defaultPrevented).toBe(true)
  expect(legacy).toHaveBeenCalledWith('')
  guard.register(null)
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
  view.unmount()
})

it.each(['hidden', 'inert', 'disabled'] as const)(
  'returns to an available draft field when the remembered dock button becomes %s',
  async unavailable => {
    apply.mockClear()
    const view = mount(<Harness />)
    const dock = required<HTMLButtonElement>('[data-dock]')
    act(() => dock.focus())
    view.render(<Harness unavailable={unavailable} />)
    const trigger = required<HTMLButtonElement>('[data-apply]')
    act(() => trigger.focus())
    click(trigger)
    click(required<HTMLButtonElement>('dialog footer button'))
    await eventually(() =>
      expect(document.activeElement).toBe(required('input[aria-label="Machine name"]')),
    )
    expect(dock.isConnected).toBe(true)
    expect(document.querySelector('dialog')).toBeNull()
    expect(required<HTMLInputElement>('input[aria-label="Machine name"]').value).toBe(
      'Draft machine',
    )
    expect(guard.hasDraft()).toBe(true)
    expect(apply).not.toHaveBeenCalled()
  },
)

it('restores the remembered available field after cancellation', async () => {
  mount(<Harness />)
  const field = required<HTMLInputElement>('input[aria-label="Machine limit"]')
  act(() => field.focus())
  click(required('[data-apply]'))
  act(() => guard.cancel())
  await eventually(() => expect(document.activeElement).toBe(field))
})

it.each(['invalid', 'throw'] as const)(
  'prioritizes the invalid field after an editor save returns %s and permits retry',
  async outcome => {
    /**
     * Simulate the selected draft-save failure.
     * @returns False for a failed save that does not throw.
     */
    const save = vi.fn(() => {
      if (outcome === 'throw') throw new Error('Editor save failed')
      return false
    })
    mount(<Harness invalid save={save} />)
    act(() => required<HTMLElement>('input[aria-label="Machine name"]').focus())
    click(required('[data-apply]'))
    const dialog = required<HTMLDialogElement>('dialog')
    click(required('dialog footer button:last-child'))
    await eventually(() => expect(document.activeElement).toBe(required('[aria-invalid="true"]')))
    expect(modal.close).toHaveBeenCalledExactlyOnceWith(dialog)
    expect(dialog.open).toBe(false)
    expect(guard.hasDraft()).toBe(true)
    expect(apply).not.toHaveBeenCalled()
    expect(required<HTMLInputElement>('input[aria-label="Machine name"]').value).toBe(
      'Draft machine',
    )
    save.mockReturnValueOnce(true)
    click(required('[data-apply]'))
    click(required('dialog footer button:last-child'))
    await eventually(() => expect(apply).toHaveBeenCalledOnce())
    expect(document.querySelector('dialog')).toBeNull()
    expect(save).toHaveBeenCalledTimes(2)
    expect(modal.close).toHaveBeenCalledTimes(2)
  },
)

it('restores the captured origin synchronously before guard RAF and permits another Escape', async () => {
  mount(<Harness />)
  const field = required<HTMLInputElement>('input[aria-label="Machine limit"]')
  const trigger = required<HTMLButtonElement>('[data-apply]')
  act(() => {
    field.focus()
    trigger.focus()
  })
  click(trigger)
  const dialog = required<HTMLDialogElement>('dialog')
  act(() => required<HTMLElement>('dialog button').focus())
  const focus = vi.spyOn(trigger, 'focus')
  focus.mockClear()
  const cancel = new Event('cancel', { cancelable: true })
  void act(() => dialog.dispatchEvent(cancel))
  expect(cancel.defaultPrevented).toBe(true)
  expect(modal.close).toHaveBeenCalledExactlyOnceWith(dialog)
  expect(document.activeElement).toBe(trigger)
  expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
  await eventually(() => expect(document.activeElement).toBe(field))
  expect(guard.hasDraft()).toBe(true)
  click(trigger)
  const retry = new Event('cancel', { cancelable: true })
  void act(() => required('dialog').dispatchEvent(retry))
  expect(retry.defaultPrevented).toBe(true)
  await eventually(() => expect(document.activeElement).toBe(field))
  expect(modal.close).toHaveBeenCalledTimes(2)
  expect(document.querySelector('dialog')).toBeNull()
  expect(apply).not.toHaveBeenCalled()
})

it.each([false, true])(
  'keeps a deferred save exclusive until it settles (saved: %s)',
  async saved => {
    let complete!: (result: boolean) => void
    const pending = new Promise<boolean>(resolve => {
      complete = resolve
    })
    /**
     * Keep the draft save pending while the test triggers a competing action.
     * @returns The controlled save promise.
     */
    const save = vi.fn(() => pending)
    mount(<Harness invalid={!saved} save={save} />)
    click(required('[data-apply]'))
    const dialog = required<HTMLDialogElement>('dialog')
    const submit = required<HTMLButtonElement>('dialog footer button:last-child')
    act(() => {
      submit.click()
      submit.click()
    })
    expect(save).toHaveBeenCalledOnce()
    expect(guard.saving).toBe(true)
    expect(Array.from(dialog.querySelectorAll('button')).every(button => button.disabled)).toBe(
      true,
    )
    const cancel = new Event('cancel', { cancelable: true })
    void act(() => dialog.dispatchEvent(cancel))
    expect(cancel.defaultPrevented).toBe(true)
    expect(guard.asking).toBe(true)
    expect(dialog.open).toBe(true)
    expect(modal.show).toHaveBeenCalledOnce()
    expect(modal.close).not.toHaveBeenCalled()
    expect(apply).not.toHaveBeenCalled()
    await act(async () => {
      complete(saved)
      await pending
    })
    expect(modal.close).toHaveBeenCalledExactlyOnceWith(dialog)
    expect(document.querySelector('dialog')).toBeNull()
    expect(save).toHaveBeenCalledOnce()
    if (saved) expect(apply).toHaveBeenCalledOnce()
    else {
      expect(apply).not.toHaveBeenCalled()
      expect(guard.hasDraft()).toBe(true)
      await eventually(() => expect(document.activeElement).toBe(required('[aria-invalid="true"]')))
    }
  },
)

it('falls back to the property panel when no draft field remains available', async () => {
  mount(<Harness unavailable="hidden" />)
  const name = required<HTMLInputElement>('input[aria-label="Machine name"]')
  act(() => name.focus())
  name.hidden = true
  required<HTMLInputElement>('input[aria-label="Machine limit"]').disabled = true
  click(required('[data-apply]'))
  act(() => guard.cancel())
  await eventually(() =>
    expect(document.activeElement).toBe(required('[data-workspace-properties]')),
  )
})
