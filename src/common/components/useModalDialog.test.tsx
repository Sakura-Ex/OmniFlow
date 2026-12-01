// @vitest-environment jsdom
import { act, StrictMode, useEffect, type ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { mount, modal, required } from '../../../tests/helpers/reactDom'
import { useModalDialog, type ModalDialogOptions } from './useModalDialog'

afterEach(() => vi.restoreAllMocks())

/** Exercise the hook without owning or replacing the persistent form.
 * @param root0 - Modal policies and optional persistent form content.
 * @param root0.children - Content whose identity must survive presentation changes.
 * @returns A native dialog with a stable form.
 */
function Fixture({ children, ...options }: ModalDialogOptions & { children?: ReactNode }) {
  const { ref, onCancel } = useModalDialog(options)
  return (
    <dialog ref={ref} onCancel={onCancel}>
      <form>{children ?? <input defaultValue="draft" />}</form>
    </dialog>
  )
}

/** Dispatch native cancel; jsdom does not generate it from an Escape key event. */
function cancel() {
  const event = new Event('cancel', { cancelable: true })
  void act(() => required('dialog').dispatchEvent(event))
  expect(event.defaultPrevented).toBe(true)
}

it('keeps the same form and registration across controlled modal transitions', () => {
  const unregister = vi.fn()
  /**
   * Register the modal and give the test its teardown callback.
   * @returns Callback used during unregistration.
   */
  const register = vi.fn(() => unregister)
  /** Register a form lifetime independently of modal presentation.
   * @returns An uncontrolled draft field.
   */
  function Draft() {
    useEffect(register, [register])
    return <input defaultValue="retained draft" />
  }
  const request = vi.fn()
  /**
   * Build the test modal alongside the draft used to verify focus restoration.
   * @param active - Whether the modal is open.
   * @returns Modal fixture with an adjacent draft.
   */
  const render = (active: boolean) => (
    <Fixture modal={active} onRequestClose={request}>
      <Draft />
    </Fixture>
  )
  const view = mount(render(false))
  const dialog = required<HTMLDialogElement>('dialog')
  const form = required('form')
  const input = required<HTMLInputElement>('input')
  input.value = 'edited draft'
  expect(modal.show).not.toHaveBeenCalled()
  view.render(render(true))
  expect(modal.show).toHaveBeenCalledExactlyOnceWith(dialog)
  view.render(render(false))
  expect(dialog.open).toBe(false)
  expect(modal.close).toHaveBeenCalledExactlyOnceWith(dialog)
  view.render(render(true))
  expect(dialog.open).toBe(true)
  expect(required('dialog')).toBe(dialog)
  expect(required('form')).toBe(form)
  expect(required('input')).toBe(input)
  expect(input.value).toBe('edited draft')
  expect(register).toHaveBeenCalledOnce()
  expect(unregister).not.toHaveBeenCalled()
  view.unmount()
  expect(unregister).toHaveBeenCalledOnce()
  expect(request).not.toHaveBeenCalled()
})

it('releases each StrictMode modal lifetime without requesting an owner close', () => {
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (
    this: HTMLDialogElement,
  ) {
    if (this.open) throw new DOMException('Already open', 'InvalidStateError')
    this.open = true
    modal.show(this)
  })
  const request = vi.fn()
  const view = mount(
    <StrictMode>
      <Fixture onRequestClose={request} />
    </StrictMode>,
  )
  const dialog = required<HTMLDialogElement>('dialog')
  expect(dialog.open).toBe(true)
  expect(modal.show).toHaveBeenCalledTimes(2)
  expect(modal.close).toHaveBeenCalledOnce()
  void act(() => dialog.dispatchEvent(new Event('close')))
  expect(request).not.toHaveBeenCalled()
  view.unmount()
  expect(dialog.open).toBe(false)
  expect(modal.close).toHaveBeenCalledTimes(2)
  expect(request).not.toHaveBeenCalled()
})

it('uses current close and cleanup policies without reopening on callback changes', () => {
  const origin = document.body.appendChild(document.createElement('button'))
  origin.focus()
  const oldRequest = vi.fn()
  const newRequest = vi.fn()
  /**
   * Return the previous focus target from the original render.
   * @param previous - Element focused before the dialog opened.
   * @returns The same focus target.
   */
  const oldRestore = vi.fn((previous: HTMLElement | null) => previous)
  /**
   * Suppress automatic focus restoration for the current render.
   * @returns Null to leave focus unchanged.
   */
  const restore = vi.fn(() => null)
  const view = mount(<Fixture onRequestClose={oldRequest} restoreFocus={oldRestore} />)
  cancel()
  expect(oldRequest).toHaveBeenCalledOnce()
  expect(required<HTMLDialogElement>('dialog').open).toBe(true)
  view.render(<Fixture onRequestClose={newRequest} restoreFocus={restore} />)
  cancel()
  cancel()
  expect(newRequest).toHaveBeenCalledTimes(2)
  expect(modal.show).toHaveBeenCalledOnce()
  expect(modal.close).not.toHaveBeenCalled()
  required<HTMLInputElement>('input').focus()
  const focus = vi.spyOn(origin, 'focus')
  view.unmount()
  expect(modal.close).toHaveBeenCalledOnce()
  expect(oldRestore).not.toHaveBeenCalled()
  expect(restore).toHaveBeenCalledExactlyOnceWith(origin)
  expect(focus).not.toHaveBeenCalled()
  expect(newRequest).toHaveBeenCalledTimes(2)
})

it('uses a replacement focus destination supplied in the closing render', () => {
  const destination = document.body.appendChild(document.createElement('button'))
  /**
   * Suppress focus restoration in the original dialog configuration.
   * @returns Null to leave focus unchanged.
   */
  const oldRestore = vi.fn(() => null)
  const request = vi.fn()
  const view = mount(<Fixture onRequestClose={request} restoreFocus={oldRestore} />)
  required<HTMLInputElement>('input').focus()
  view.render(<Fixture modal={false} onRequestClose={request} restoreFocus={() => destination} />)
  expect(oldRestore).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(destination)
  expect(modal.show).toHaveBeenCalledOnce()
  expect(modal.close).toHaveBeenCalledOnce()
  expect(request).not.toHaveBeenCalled()
})

it.each([false, true])('restores the origin only while connected (removed: %s)', removed => {
  const origin = document.body.appendChild(document.createElement('button'))
  origin.focus()
  const view = mount(<Fixture onRequestClose={vi.fn()} />)
  required<HTMLInputElement>('input').focus()
  const focus = vi.spyOn(origin, 'focus')
  if (removed) origin.remove()
  view.unmount()
  if (removed) expect(focus).not.toHaveBeenCalled()
  else {
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
    expect(document.activeElement).toBe(origin)
  }
})

it('applies initial focus after opening and uses the latest policy on the next opening', () => {
  /**
   * Resolve the initial focus target after the dialog is open.
   * @param dialog - Native dialog containing the test input.
   * @returns The input element if present.
   */
  const first = vi.fn((dialog: HTMLDialogElement) => {
    expect(dialog.open).toBe(true)
    return dialog.querySelector('input')
  })
  /**
   * Leave focus unchanged after replacing the resolver.
   * @returns Null to skip initial focus.
   */
  const next = vi.fn(() => null)
  const request = vi.fn()
  const view = mount(<Fixture modal={false} onRequestClose={request} initialFocus={first} />)
  expect(first).not.toHaveBeenCalled()
  view.render(<Fixture onRequestClose={request} initialFocus={first} />)
  expect(first).toHaveBeenCalledExactlyOnceWith(required('dialog'))
  expect(document.activeElement).toBe(required('input'))
  view.render(<Fixture onRequestClose={request} initialFocus={next} />)
  expect(next).not.toHaveBeenCalled()
  expect(modal.show).toHaveBeenCalledOnce()
  view.render(<Fixture modal={false} onRequestClose={request} initialFocus={next} />)
  view.render(<Fixture onRequestClose={request} initialFocus={next} />)
  expect(next).toHaveBeenCalledExactlyOnceWith(required('dialog'))
  expect(modal.show).toHaveBeenCalledTimes(2)
})
