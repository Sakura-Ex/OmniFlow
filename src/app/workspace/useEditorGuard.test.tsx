// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react'
import { expect, it, vi } from 'vitest'
import { mount, eventually, click, required } from '../../../tests/helpers/reactDom'
import { DraftLeaveDialog } from './DraftLeaveDialog'
import { useEditorGuard } from './useEditorGuard'

let guard: ReturnType<typeof useEditorGuard>
const apply = vi.fn()

/** Exercise the real guard and leave dialog while retaining a docked editor's DOM.
 * @param props - Editor availability and validation state.
 * @param props.unavailable - Reason the remembered window control cannot receive focus.
 * @param props.invalid - Whether the machine limit has failed validation.
 * @returns A persistent editor and its guarded operation dialog.
 */
function Harness({
  unavailable,
  invalid = false,
}: {
  unavailable?: 'hidden' | 'inert' | 'disabled'
  invalid?: boolean
}) {
  const current = useEditorGuard()
  useLayoutEffect(() => {
    guard = current
    current.register({ dirty: true, save: () => false, discard: () => {} })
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

it('prioritizes the invalid field after a failed save', async () => {
  mount(<Harness invalid />)
  act(() => required<HTMLElement>('input[aria-label="Machine name"]').focus())
  click(required('[data-apply]'))
  await act(async () => {
    await guard.save()
  })
  await eventually(() => expect(document.activeElement).toBe(required('[aria-invalid="true"]')))
  expect(guard.hasDraft()).toBe(true)
})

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
