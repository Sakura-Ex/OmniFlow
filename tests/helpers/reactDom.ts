import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, vi } from 'vitest'

// DOM integration only: jsdom has no browser top layer. Native modal behavior
// remains a browser contract; these shims expose lifecycle calls and open state.
export const modal = { show: vi.fn(), close: vi.fn() }
const mounted = new Set<() => void>()
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  modal.show.mockReset()
  modal.close.mockReset()
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
    modal.show(this)
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
    modal.close(this)
  }
  HTMLElement.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  for (const unmount of mounted) unmount()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

/** Mount a real React root; updates and cleanup run through React's scheduler. */
export function mount(
  node: ReactNode,
  host: HTMLElement = document.body.appendChild(document.createElement('div')),
) {
  const root = createRoot(host)
  const unmount = () => {
    if (mounted.delete(unmount)) act(() => root.unmount())
  }
  mounted.add(unmount)
  act(() => root.render(node))
  return { host, unmount, render: (next: ReactNode) => act(() => root.render(next)) }
}

/** Send user events through React's DOM event delegation. */
export function click(element: HTMLElement) {
  act(() => element.click())
}
export function change(element: HTMLInputElement | HTMLSelectElement, value: string) {
  act(() => {
    const prototype =
      element instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(
      new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }),
    )
  })
}
export function key(element: HTMLElement, value: string) {
  act(() =>
    element.dispatchEvent(
      new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }),
    ),
  )
}
export function button(text: string): HTMLButtonElement {
  const found = Array.from(document.querySelectorAll('button')).find(
    element => element.textContent === text,
  )
  if (!found) throw new Error(`Button not found: ${text}`)
  return found
}
/** Retry an observable assertion, flushing React's updates between observations. */
export async function eventually(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(async () => {})
    assertion()
  })
}
export function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector)
  if (!element) throw new Error(`Element not found: ${selector}`)
  return element
}
