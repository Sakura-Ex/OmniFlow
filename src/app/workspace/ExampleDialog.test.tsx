// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { mount, change, click, button, required, modal } from '../../../tests/helpers/reactDom'
import { ExampleDialog } from './ExampleDialog'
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
const onLoad = vi.fn<(id: string) => boolean>(),
  onClose = vi.fn()
beforeEach(() => {
  onLoad.mockReset()
  onClose.mockReset()
})
it('retains selected examples after refusal or errors and closes only after successful retry', () => {
  mount(<ExampleDialog onLoad={onLoad} onClose={onClose} />)
  change(required<HTMLSelectElement>('select'), 'simple')
  onLoad
    .mockReturnValueOnce(false)
    .mockImplementationOnce(() => {
      throw new Error('invalid example')
    })
    .mockReturnValueOnce(true)
  click(button('example.open'))
  expect(onLoad).toHaveBeenCalledWith('simple')
  expect(onClose).not.toHaveBeenCalled()
  expect(required<HTMLDialogElement>('dialog').open).toBe(true)
  click(button('example.open'))
  expect(required('[role=alert]').textContent).toBe('Error: invalid example')
  expect(required<HTMLSelectElement>('select').value).toBe('simple')
  expect(required<HTMLDialogElement>('dialog').open).toBe(true)
  click(button('example.open'))
  expect(onClose).toHaveBeenCalledOnce()
  expect(document.querySelector('[role=alert]')).toBeNull()
})
it('opens on mount, cancels without loading, and closes on unmount', () => {
  const root = mount(<ExampleDialog onLoad={onLoad} onClose={onClose} />)
  expect(modal.show).toHaveBeenCalledOnce()
  const selection = required<HTMLSelectElement>('select')
  change(selection, 'simple')
  const latestClose = vi.fn()
  root.render(<ExampleDialog onLoad={onLoad} onClose={latestClose} />)
  expect(required('select')).toBe(selection)
  expect(selection.value).toBe('simple')
  expect(modal.show).toHaveBeenCalledOnce()
  const cancel = new Event('cancel', { cancelable: true })
  void act(() => required('dialog').dispatchEvent(cancel))
  expect(cancel.defaultPrevented).toBe(true)
  expect(latestClose).toHaveBeenCalledOnce()
  expect(onClose).not.toHaveBeenCalled()
  expect(required<HTMLDialogElement>('dialog').open).toBe(true)
  click(button('common.close'))
  expect(latestClose).toHaveBeenCalledTimes(2)
  expect(onLoad).not.toHaveBeenCalled()
  root.unmount()
  expect(modal.close).toHaveBeenCalledOnce()
  expect(latestClose).toHaveBeenCalledTimes(2)
})
