// @vitest-environment jsdom
import { act, lazy, useState } from 'react'
import { expect, it, vi } from 'vitest'
import { useModalDialog } from '@/common/components/useModalDialog'
import { click, modal, mount, required } from '../../../../tests/helpers/reactDom'
import { LazyDialog } from './LazyDialog'

/** Model an asynchronously loaded dialog with the normal modal focus lifecycle.
 * @param props - Dialog owner callbacks.
 * @param props.onClose - Dismiss the dialog.
 * @returns A modal with a focusable close action.
 */
function LoadedDialog({ onClose }: { onClose: () => void }) {
  const { ref, onCancel } = useModalDialog({
    onRequestClose: onClose,
    initialFocus: dialog => dialog.querySelector('button'),
  })
  return (
    <dialog ref={ref} aria-label="Loaded dialog" onCancel={onCancel}>
      <button type="button" onClick={onClose}>
        Done
      </button>
    </dialog>
  )
}

/** @returns A mounted harness and controls for its pending import. */
function setup() {
  let resolve!: (module: { default: typeof LoadedDialog }) => void
  let reject!: (error: Error) => void
  const pending = new Promise<{ default: typeof LoadedDialog }>((fulfilled, rejected) => {
    resolve = fulfilled
    reject = rejected
  })
  const load = vi.fn(() => pending)
  const Content = lazy(load)
  /** @returns A trigger that stays mounted when the dialog closes. */
  function Harness() {
    const [open, setOpen] = useState(false)
    const close = () => setOpen(false)
    return (
      <>
        <button id="trigger" type="button" onClick={() => setOpen(true)}>
          Open
        </button>
        {open && (
          <LazyDialog onClose={close}>
            <Content onClose={close} />
          </LazyDialog>
        )}
      </>
    )
  }
  mount(<Harness />)
  const trigger = required<HTMLButtonElement>('#trigger')
  trigger.focus()
  return { pending, resolve, reject, load, trigger }
}

/** Dispatch the event emitted by the browser for Escape.
 * @param dialog - The active native dialog.
 */
function escape(dialog: HTMLDialogElement) {
  void act(() => dialog.dispatchEvent(new Event('cancel', { cancelable: true })))
}

it('loads on first open, transfers focus and returns it to the trigger on cancel', async () => {
  const { load, pending, resolve, trigger } = setup()
  expect(load).not.toHaveBeenCalled()
  click(trigger)
  expect(load).toHaveBeenCalledOnce()
  const loading = required<HTMLDialogElement>('dialog[open]')
  expect(loading.querySelector('[role="status"]')).not.toBeNull()
  expect(document.activeElement).toBe(loading.querySelector('button'))

  await act(async () => {
    resolve({ default: LoadedDialog })
    await pending
  })
  const loaded = required<HTMLDialogElement>('dialog[open][aria-label="Loaded dialog"]')
  expect(document.querySelectorAll('dialog[open]')).toHaveLength(1)
  expect(modal.close).toHaveBeenCalledWith(loading)
  expect(document.activeElement).toBe(loaded.querySelector('button'))
  escape(loaded)
  expect(document.querySelector('dialog')).toBeNull()
  expect(document.activeElement).toBe(trigger)
})

it('can cancel loading without opening a dialog on late resolution', async () => {
  const { pending, resolve, trigger } = setup()
  click(trigger)
  escape(required('dialog[open]'))
  expect(document.activeElement).toBe(trigger)
  await act(async () => {
    resolve({ default: LoadedDialog })
    await pending
  })
  expect(document.querySelector('dialog')).toBeNull()
  expect(document.activeElement).toBe(trigger)
})

it('lets the user close a failed import and restores focus', async () => {
  const { pending, reject, trigger } = setup()
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    click(trigger)
    await act(async () => {
      reject(new Error('Chunk unavailable'))
      await expect(pending).rejects.toThrow('Chunk unavailable')
    })
    const failure = required<HTMLDialogElement>('dialog[open]')
    expect(failure.querySelector('[role="alert"]')).not.toBeNull()
    const close = required<HTMLButtonElement>('dialog[open] button')
    expect(document.activeElement).toBe(close)
    click(close)
    expect(document.querySelector('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  } finally {
    log.mockRestore()
  }
})
