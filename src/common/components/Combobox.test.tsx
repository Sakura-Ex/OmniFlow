// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { act, useState } from 'react'
import { button, change, click, key, mount, required } from '../../../tests/helpers/reactDom'
import { Combobox } from './Combobox'
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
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
    click(
      Array.from(document.querySelectorAll<HTMLElement>('[role=option]')).find(
        item => item.textContent === 'Supplier',
      )!,
    )
    expect(onChange).toHaveBeenCalledExactlyOnceWith('supplier')
    expect(document.querySelector('[role=listbox]')).toBeNull()
  },
)
it('routes arrows, filtering and Enter through the input, skipping disabled options', () => {
  const onChange = vi.fn()
  mount(<Combobox value="" onChange={onChange} options={options} />)
  const input = required<HTMLInputElement>('input')
  act(() => input.focus())
  key(input, 'ArrowDown')
  expect(document.getElementById(input.getAttribute('aria-activedescendant')!)?.textContent).toBe(
    'Supplier',
  )
  key(input, 'ArrowUp')
  expect(document.getElementById(input.getAttribute('aria-activedescendant')!)?.textContent).toBe(
    'Consumer',
  )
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
  const pointer = add.mock.calls.filter(([name]) => name === 'pointerdown').at(-1)!
  const resize = windowAdd.mock.calls.filter(([name]) => name === 'resize').at(-1)!
  const scroll = windowAdd.mock.calls.filter(([name]) => name === 'scroll').at(-1)!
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
