// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { version } from '../../../package.json'
import { ProductHelpDialog } from './ProductHelpDialog'
import { ShortcutHelp } from './ShortcutHelp'
import { click, modal, mount, required } from '../../../tests/helpers/reactDom'

vi.mock('@/common/i18n', () => ({
  /**
   * Supply a deterministic translator for the rendered fixture.
   * @returns Translation fixture with a stable translation function.
   */
  useTranslation: () => ({
    /**
     * Expose translation keys and fixture substitutions for assertions.
     * @param key - Translation key used by the component.
     * @param params - Interpolation parameters from the label under test.
     * @returns Deterministic text derived from the translation key.
     * @param params.version - Version value substituted into the product help message.
     */
    t: (key: string, params?: { version: string }) =>
      params
        ? `${key}: ${params.version}`
        : key.endsWith('.body')
          ? `${key}\nStep two\nStep three`
          : key,
  }),
}))

beforeEach(() => {
  const value: unknown = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'focus')?.value
  if (typeof value !== 'function') throw new Error('HTMLElement.prototype.focus must be callable')
  const nativeFocus = value
  // jsdom has no layout: native closed-dialog descendants cannot receive focus.
  // Preserve that constraint while React commits autoFocus before the effect opens it.
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
    this: HTMLElement,
    options?: FocusOptions,
  ) {
    if (!this.closest('dialog:not([open])')) nativeFocus.call(this, options)
  })
})

afterEach(() => vi.restoreAllMocks())

const helpPages = ['guide', 'about', 'shortcuts'] as const
/**
 * Build the requested product help dialog with a shared close handler.
 * @param page - Product help destination.
 * @param onClose - Dialog dismissal callback.
 * @returns Dialog element for the selected help destination.
 */
const helpDialog = (page: (typeof helpPages)[number], onClose: () => void) =>
  page === 'shortcuts' ? (
    <ShortcutHelp commands={[]} onClose={onClose} />
  ) : (
    <ProductHelpDialog page={page} onClose={onClose} />
  )

it('contains all eight guide sections with associated headings and bodies', () => {
  const html = renderToStaticMarkup(<ProductHelpDialog page="guide" onClose={vi.fn()} />)
  expect(html.match(/<section /g)).toHaveLength(8)
  expect(html.match(/<ol>/g)).toHaveLength(8)
  expect(html.match(/<li>/g)).toHaveLength(24)
  for (const section of [
    'start',
    'library',
    'connect',
    'organize',
    'calculate',
    'analyze',
    'build',
    'save',
  ]) {
    expect(html).toContain(`aria-labelledby="guide-${section}-title"`)
    expect(html).toContain(`guide.${section}.title`)
    expect(html).toContain(`guide.${section}.body`)
  }
  expect(html).not.toContain('about.version')
})

it('shows the actual package version and verified external project link', () => {
  const html = renderToStaticMarkup(<ProductHelpDialog page="about" onClose={vi.fn()} />)
  expect(html).toContain('<h3>OmniFlow</h3>')
  expect(html).toContain(`about.version: ${version}`)
  expect(html).toContain('href="https://github.com/Sakura-Ex/OmniFlow"')
  expect(html).toContain('target="_blank" rel="noopener noreferrer"')
  expect(html).not.toContain('<section')
})

it.each(helpPages)(
  '%s opens through the dialog shim, dispatches cancel and closes on real unmount',
  page => {
    const onClose = vi.fn()
    const view = mount(helpDialog(page, onClose))
    const dialog = required<HTMLDialogElement>('dialog')
    expect(modal.show).toHaveBeenCalledExactlyOnceWith(dialog)
    expect(dialog.open).toBe(true)
    const cancel = new Event('cancel', { cancelable: true })
    void act(() => dialog.dispatchEvent(cancel))
    expect(cancel.defaultPrevented).toBe(true)
    expect(onClose).toHaveBeenCalledOnce()
    expect(modal.close).not.toHaveBeenCalled()
    view.unmount()
    expect(modal.close).toHaveBeenCalledExactlyOnceWith(dialog)
    expect(dialog.open).toBe(false)
  },
)

it.each(helpPages)('%s dismisses through the rendered close button', page => {
  const onClose = vi.fn()
  mount(helpDialog(page, onClose))
  click(required<HTMLButtonElement>('dialog button'))
  expect(onClose).toHaveBeenCalledOnce()
})

it.each(helpPages)('%s uses updated owner callbacks and allows a declined close to retry', page => {
  const first = vi.fn()
  const next = vi.fn()
  const view = mount(helpDialog(page, first))
  const dialog = required<HTMLDialogElement>('dialog')
  /** Dispatch the native cancel event on the mounted dialog. */
  const cancel = () => {
    const event = new Event('cancel', { cancelable: true })
    void act(() => dialog.dispatchEvent(event))
    expect(event.defaultPrevented).toBe(true)
  }
  cancel()
  expect(first).toHaveBeenCalledOnce()
  expect(dialog.open).toBe(true)
  view.render(helpDialog(page, next))
  cancel()
  click(required<HTMLButtonElement>('dialog button'))
  expect(first).toHaveBeenCalledOnce()
  expect(next).toHaveBeenCalledTimes(2)
  expect(modal.show).toHaveBeenCalledOnce()
  expect(modal.close).not.toHaveBeenCalled()
  view.unmount()
  expect(modal.close).toHaveBeenCalledExactlyOnceWith(dialog)
  expect(next).toHaveBeenCalledTimes(2)
})

it.each(helpPages)('%s restores the connected focus origin on cleanup', page => {
  const origin = document.body.appendChild(document.createElement('button'))
  origin.focus()
  const focus = vi.spyOn(origin, 'focus')
  const view = mount(helpDialog(page, vi.fn()))
  const closeButton = required<HTMLButtonElement>('dialog button')
  closeButton.focus()
  expect(document.activeElement).toBe(closeButton)
  focus.mockClear()
  view.unmount()
  expect(document.activeElement).toBe(origin)
  expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
})
