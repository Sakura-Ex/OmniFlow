import { fixtureValue } from '../../../../../fixtures/assertions'
// @vitest-environment jsdom
import { act, StrictMode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { click, key, modal, mount, required } from '../../../../../tests/helpers/reactDom'
import { t } from '@/common/i18n'
import { InspectNetworkButton } from '@/features/calculation/components/InspectNetworkButton'
import { NetworkInspectorProvider } from '@/features/calculation/contexts/NetworkInspectorContext'
import { NodeDetails } from './NodePresentation'
import styles from './NodePresentation.module.css'

afterEach(() => vi.restoreAllMocks())

it('retains the node detail DOM, labels and canvas event isolation across presentation changes', () => {
  const canvasClick = vi.fn()
  const canvasKey = vi.fn()
  /**
   * Render the detail trigger with canvas event handlers.
   * @param updated - Whether to render the modified resource title.
   * @returns The detail trigger inside the canvas event boundary.
   */
  const render = (updated: boolean) => (
    <div onClick={canvasClick} onKeyDown={canvasKey}>
      <NodeDetails
        title={updated ? 'Updated resource' : 'Resource'}
        label="Resource details"
        inline
        triggerContent="+2"
      >
        <input defaultValue="retained draft" />
        <p>{updated ? 'Updated content' : 'Original content'}</p>
      </NodeDetails>
    </div>
  )
  const view = mount(render(false))
  const trigger = required<HTMLButtonElement>('button')
  const dialog = required<HTMLDialogElement>('dialog')
  const input = required<HTMLInputElement>('input')
  const header = required('dialog header')
  const body = input.parentElement
  expect(dialog.open).toBe(false)
  expect(modal.show).not.toHaveBeenCalled()
  expect(trigger.textContent).toBe('+2')
  expect(trigger.title).toBe('Resource details')
  expect(trigger.getAttribute('aria-label')).toBe('Resource details')
  expect(trigger.classList.contains(fixtureValue(styles.inlineButton))).toBe(true)
  expect(trigger.classList.contains('nodrag')).toBe(true)
  expect(trigger.classList.contains('nopan')).toBe(true)
  expect(Array.from(dialog.classList)).toEqual([styles.dialog, 'nodrag', 'nopan', 'nowheel'])
  key(trigger, 'Enter')
  click(trigger)
  expect(dialog.open).toBe(true)
  input.value = 'edited draft'
  click(input)
  key(input, 'Delete')
  view.render(render(true))
  expect(required('button')).toBe(trigger)
  expect(required('dialog')).toBe(dialog)
  expect(required('dialog header')).toBe(header)
  expect(required('input')).toBe(input)
  expect(input.parentElement).toBe(body)
  expect(input.value).toBe('edited draft')
  expect(dialog.textContent).toContain('Updated content')
  expect(required('dialog strong').textContent).toBe('Updated resource')
  expect(dialog.getAttribute('aria-labelledby')).toBe(required('dialog strong').id)
  expect(modal.show).toHaveBeenCalledExactlyOnceWith(dialog)
  expect(canvasClick).not.toHaveBeenCalled()
  expect(canvasKey).not.toHaveBeenCalled()
})

it.each(['button', 'cancel', 'native'] as const)(
  'synchronizes %s dismissal and restores only the explicit trigger after queued close',
  method => {
    const origin = document.body.appendChild(document.createElement('button'))
    origin.focus()
    const originFocus = vi.spyOn(origin, 'focus')
    const view = mount(
      <StrictMode>
        <NodeDetails title="Machine">
          <input />
        </NodeDetails>
      </StrictMode>,
    )
    const trigger = required<HTMLButtonElement>('button[aria-label]')
    const dialog = required<HTMLDialogElement>('dialog')
    const triggerFocus = vi.spyOn(trigger, 'focus')
    expect(trigger.getAttribute('aria-label')).toBe(t('canvas.nodeDetails'))
    click(trigger)
    required<HTMLInputElement>('input').focus()
    if (method === 'button') click(required<HTMLButtonElement>('dialog header button'))
    else if (method === 'cancel') {
      const event = new Event('cancel', { cancelable: true })
      void act(() => dialog.dispatchEvent(event))
      expect(event.defaultPrevented).toBe(true)
    } else act(() => dialog.close())
    expect(dialog.open).toBe(false)
    expect(modal.close).toHaveBeenCalledExactlyOnceWith(dialog)
    expect(triggerFocus).not.toHaveBeenCalled()
    expect(originFocus).not.toHaveBeenCalled()
    // The common shim omits the browser's queued close event; deliver it in a later act.
    void act(() => dialog.dispatchEvent(new Event('close')))
    expect(triggerFocus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
    expect(document.activeElement).toBe(trigger)
    click(trigger)
    expect(required('dialog')).toBe(dialog)
    expect(dialog.open).toBe(true)
    expect(modal.show).toHaveBeenCalledTimes(2)
    view.unmount()
    expect(dialog.open).toBe(false)
    expect(modal.close).toHaveBeenCalledTimes(2)
    expect(triggerFocus).toHaveBeenCalledOnce()
    expect(originFocus).not.toHaveBeenCalled()
  },
)

it('reopens after each real Inspect action closes natively before navigation', () => {
  const canvasClick = vi.fn()
  let navigations = 0
  /**
   * Check that the details dialog closes before navigating to the port.
   * @param nodeId - Machine node ID forwarded by the detail action.
   * @param portId - Port identity forwarded by the detail action.
   */
  const navigate = vi.fn((nodeId: string, portId: string) => {
    navigations += 1
    expect(required<HTMLDialogElement>('dialog').open).toBe(false)
    expect(modal.close).toHaveBeenCalledTimes(navigations)
    expect([nodeId, portId]).toEqual(['machine', 'persistent-port'])
  })
  mount(
    <div onClick={canvasClick}>
      <NetworkInspectorProvider value={navigate}>
        <NodeDetails title="Machine">
          <InspectNetworkButton nodeId="machine" portId="persistent-port" />
        </NodeDetails>
      </NetworkInspectorProvider>
    </div>,
  )
  const trigger = required<HTMLButtonElement>('button')
  const dialog = required<HTMLDialogElement>('dialog')
  const inspect = required<HTMLButtonElement>('dialog .nodrag')
  for (const count of [1, 2]) {
    click(trigger)
    expect(dialog.open).toBe(true)
    expect(modal.show).toHaveBeenCalledTimes(count)
    click(inspect)
    expect(navigate).toHaveBeenCalledTimes(count)
    void act(() => dialog.dispatchEvent(new Event('close')))
    expect(document.activeElement).toBe(trigger)
    expect(modal.close).toHaveBeenCalledTimes(count)
  }
  expect(canvasClick).not.toHaveBeenCalled()
})
