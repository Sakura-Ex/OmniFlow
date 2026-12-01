// @vitest-environment jsdom
import { assert, expect, it, vi } from 'vitest'
import { act, useState } from 'react'
import { button, change, click, key, mount, required } from '../../../tests/helpers/reactDom'
import { Combobox } from './Combobox'
import styles from './Combobox.module.css'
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
const options = [
  { value: 'disabled', label: 'Disabled', disabled: true },
  { value: 'supplier', label: 'Supplier' },
  { value: 'consumer', label: 'Consumer' },
]
it.each(['dialog', 'popover', 'outside'])(
  'portals into the %s scope and commits pointer selection',
  scope => {
    const host = document.createElement(scope === 'dialog' ? 'dialog' : 'div')
    if (scope === 'popover') host.setAttribute('popover', 'manual')
    document.body.append(host)
    const onChange = vi.fn()
    mount(<Combobox value="" onChange={onChange} options={options} />, host)
    const input = required<HTMLInputElement>('input')
    act(() => input.focus())
    const popup = required('[role=listbox]')
    expect(popup.parentElement).toBe(scope === 'outside' ? document.body : host)
    click(required<HTMLElement>('[role=option][aria-disabled=true]'))
    expect(onChange).not.toHaveBeenCalled()
    const supplier = Array.from(document.querySelectorAll<HTMLElement>('[role=option]')).find(
      item => item.textContent === 'Supplier',
    )
    assert(supplier, 'Expected the supplier option')
    click(supplier)
    expect(onChange).toHaveBeenCalledExactlyOnceWith('supplier')
    expect(document.querySelector('[role=listbox]')).toBeNull()
  },
)
it('routes arrows, filtering and Enter through the input, skipping disabled options', () => {
  const { input: inputClass, option: optionClass, active: activeClass } = styles
  if (!inputClass || !optionClass || !activeClass) throw new Error('Missing combobox styles')
  const onChange = vi.fn()
  mount(<Combobox value="" onChange={onChange} options={options} className="custom input-wide" />)
  const input = required<HTMLInputElement>('input')
  expect(input.className).toBe(`${inputClass} custom input-wide`)
  act(() => input.focus())
  expect(required('[role=option][aria-disabled=true]').className).toBe(optionClass)
  key(input, 'ArrowDown')
  const supplierId = input.getAttribute('aria-activedescendant')
  if (!supplierId) throw new Error('Missing active supplier option')
  const supplier = document.getElementById(supplierId)
  expect(supplier?.textContent).toBe('Supplier')
  expect(supplier?.className).toBe(`${optionClass} ${activeClass}`)
  key(input, 'ArrowUp')
  expect(supplier?.className).toBe(optionClass)
  const consumerId = input.getAttribute('aria-activedescendant')
  if (!consumerId) throw new Error('Missing active consumer option')
  expect(document.getElementById(consumerId)?.textContent).toBe('Consumer')
  change(input, 'sup')
  expect(
    Array.from(document.querySelectorAll('[role=option]')).map(item => item.textContent),
  ).toEqual(['Supplier'])
  key(input, 'Enter')
  expect(onChange).toHaveBeenCalledExactlyOnceWith('supplier')
  expect(input.getAttribute('aria-expanded')).toBe('false')
})
it('restores custom drafts with Escape, closes on outside pointer and removes listeners on unmount', () => {
  /**
   * Mount a custom-value combobox whose draft is owned by React state.
   * @returns The combobox bound to local state and an outside pointer target.
   */
  function Controlled() {
    const [value, setValue] = useState('original')
    return (
      <>
        <Combobox value={value} onChange={setValue} options={options} allowCustom />
        <button>Outside</button>
      </>
    )
  }
  const add = vi.spyOn(document, 'addEventListener')
  const remove = vi.spyOn(document, 'removeEventListener')
  const windowAdd = vi.spyOn(window, 'addEventListener')
  const windowRemove = vi.spyOn(window, 'removeEventListener')
  const root = mount(<Controlled />)
  const input = required<HTMLInputElement>('input')
  act(() => input.focus())
  change(input, 'draft')
  key(input, 'Escape')
  expect(input.value).toBe('original')
  expect(document.querySelector('[role=listbox]')).toBeNull()
  click(input)
  void act(() => button('Outside').dispatchEvent(new Event('pointerdown', { bubbles: true })))
  expect(input.getAttribute('aria-expanded')).toBe('false')
  click(input)
  const pointer = add.mock.calls.filter(([name]) => name === 'pointerdown').at(-1)
  const resize = windowAdd.mock.calls.filter(([name]) => name === 'resize').at(-1)
  const scroll = windowAdd.mock.calls.filter(([name]) => name === 'scroll').at(-1)
  assert(pointer, 'Expected a pointerdown listener')
  assert(resize, 'Expected a resize listener')
  assert(scroll, 'Expected a scroll listener')
  remove.mockClear()
  windowRemove.mockClear()
  root.unmount()
  expect(document.querySelector('[role=listbox]')).toBeNull()
  expect(remove).toHaveBeenCalledWith('pointerdown', pointer[1], true)
  expect(windowRemove).toHaveBeenCalledWith('resize', resize[1])
  expect(windowRemove).toHaveBeenCalledWith('scroll', scroll[1], true)
  add.mockRestore()
  remove.mockRestore()
  windowAdd.mockRestore()
  windowRemove.mockRestore()
})
