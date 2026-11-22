// @vitest-environment jsdom
import { act, useLayoutEffect, type ComponentProps } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DocumentEditProvider } from '@/common/components/DocumentEditContext'
import { getLocale, setLocale, t } from '@/common/i18n'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useUndoRedo } from '@/features/canvas/hooks/useUndoRedo'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { button, change, click, key, modal, mount, required } from '../../../tests/helpers/reactDom'
import { fixtureValue } from '../../../fixtures/assertions'
import { SettingsPage } from './SettingsPage'

const initial = {
  canvas: useCanvasStore.getState(),
  registry: useGlobalResourceTable.getState(),
  settings: useSettingsStore.getState(),
  locale: getLocale(),
}
let history: ReturnType<typeof useUndoRedo>

/** Supply the same document transaction owner as App, retaining all real editors.
 * @param props - Settings page controls supplied by its owner.
 * @returns The real page within the document transaction provider.
 */
function Page(props: ComponentProps<typeof SettingsPage>) {
  const { setNodes, setEdges } = useCanvasStore.getState()
  const currentHistory = useUndoRedo({ setNodes, setEdges })
  useLayoutEffect(() => {
    history = currentHistory
  })
  return (
    <DocumentEditProvider value={currentHistory.commitEdit}>
      <SettingsPage {...props} />
    </DocumentEditProvider>
  )
}

beforeEach(() => {
  setLocale('en')
  // Like the Help integration suite, keep jsdom from focusing closed-dialog
  // descendants during React's autoFocus commit, before showModal captures origin.
  const value: unknown = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'focus')?.value
  if (typeof value !== 'function') throw new Error('HTMLElement.prototype.focus must be callable')
  const focus = value
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
    this: HTMLElement,
    options?: FocusOptions,
  ) {
    if (!this.closest('dialog:not([open])')) focus.call(this, options)
  })
})

afterEach(() => {
  useCanvasStore.setState(initial.canvas, true)
  useGlobalResourceTable.setState(initial.registry, true)
  useSettingsStore.setState(initial.settings, true)
  setLocale(initial.locale)
  vi.restoreAllMocks()
})

/** Request native cancellation rather than synthesizing a keydown-only Escape. */
function cancel() {
  const event = new Event('cancel', { cancelable: true })
  void act(() => required('dialog').dispatchEvent(event))
  expect(event.defaultPrevented).toBe(true)
}

/** Observe the actual page's beforeunload subscription.
 * @returns Whether the current settings drafts prevent leaving.
 */
function unloadPrevented() {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

/** Edit the first real category display-name field.
 * @returns The edited registry input.
 */
function editRegistry() {
  click(button(t('settings.resources')))
  const input = required<HTMLInputElement>('input[type="text"]')
  change(input, 'Unapplied category name')
  return input
}

/** Find an embedded editor action without choosing another hidden editor's footer.
 * @param input - A control in the target editor.
 * @param text - The translated action label.
 * @returns The action belonging to that editor.
 */
function editorButton(input: HTMLElement, text: string) {
  const pane = input.closest('main > div')
  if (!pane) throw new Error('Expected an embedded settings pane')
  return fixtureValue(
    Array.from(pane.querySelectorAll('button')).find(item => item.textContent === text),
  )
}

const requests = {
  'native cancel': cancel,
  /**
   * Click the settings Back control.
   * @returns {void}
   */
  Back: () => click(button(t('settings.back'))),
}

it.each(['category', 'override'] as const)(
  'releases the draft guard after removing a new %s',
  kind => {
    const close = vi.fn()
    const view = mount(<Page theme="light" toggleTheme={vi.fn()} onClose={close} />)
    click(button(t('settings.resources')))
    if (kind === 'override') click(button(t('editor.overrides')))
    const addLabel = t(kind === 'category' ? 'editor.addCategory' : 'editor.addOverride')
    const placeholder = kind === 'category' ? 'ID' : t('editor.assetId')
    const selector = `input[placeholder="${placeholder}"]`
    const existing = new Set(document.querySelectorAll<HTMLInputElement>(selector))
    click(
      fixtureValue(
        Array.from(document.querySelectorAll('button')).find(
          el => el.textContent.trim() === addLabel,
        ),
      ),
    )
    const field = fixtureValue(
      Array.from(document.querySelectorAll<HTMLInputElement>(selector)).find(
        el => !existing.has(el),
      ),
    )
    act(() => field.focus())
    change(field, ' ')
    act(() => field.blur())
    expect(unloadPrevented()).toBe(true)
    const row = fixtureValue(field.parentElement ?? undefined)
    click(
      fixtureValue(
        Array.from(row.querySelectorAll('button')).find(
          el => el.textContent === t('editor.delete'),
        ),
      ),
    )
    expect(unloadPrevented()).toBe(false)
    click(button(t('settings.back')))
    expect(close).toHaveBeenCalledOnce()
    view.unmount()
  },
)

it('releases the guard when each override key returns to its stored value without a transaction', () => {
  const registry = useGlobalResourceTable.getState()
  registry.setOverride('energy:reserve', { unit_override: 'EU' })
  const original = useGlobalResourceTable.getState()
  const close = vi.fn()
  const view = mount(<Page theme="light" toggleTheme={vi.fn()} onClose={close} />)
  click(button(t('settings.resources')))
  click(button(t('editor.overrides')))
  const assets = Array.from(
    document.querySelectorAll<HTMLInputElement>(`input[placeholder="${t('editor.assetId')}"]`),
  )
  const energy = fixtureValue(assets.find(field => field.value === 'thermal_rf'))
  const stress = fixtureValue(assets.find(field => field.value === 'create_su'))
  act(() => stress.focus())
  change(stress, '')
  act(() => energy.focus())
  change(energy, 'reserve')
  key(energy, 'Enter')
  expect(required('[role="alert"]').textContent).toBe(t('editor.overrideExists'))
  change(energy, ' thermal_rf ')
  act(() => energy.blur())
  expect.soft(energy.value).toBe('thermal_rf')
  expect.soft(document.querySelector('[role="alert"]')).toBeNull()
  expect(stress.value).toBe('')
  expect(unloadPrevented()).toBe(true)
  change(stress, 'create_su')
  key(stress, 'Enter')
  expect(unloadPrevented()).toBe(false)
  expect(useGlobalResourceTable.getState()).toBe(original)
  expect(history.canUndo).toBe(false)
  click(button(t('settings.back')))
  expect(close).toHaveBeenCalledOnce()
  view.unmount()
})

it.each(Object.entries(requests))(
  'clean %s calls the current owner without confirmation',
  (_, request) => {
    const previous = vi.fn(),
      current = vi.fn()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const view = mount(<Page theme="light" toggleTheme={vi.fn()} onClose={previous} />)
    const dialog = required<HTMLDialogElement>('dialog')
    view.render(<Page theme="dark" toggleTheme={vi.fn()} onClose={current} />)
    request()
    expect(previous).not.toHaveBeenCalled()
    expect(current).toHaveBeenCalledOnce()
    expect(confirm).not.toHaveBeenCalled()
    expect(modal.show).toHaveBeenCalledExactlyOnceWith(dialog)
    expect(modal.close).not.toHaveBeenCalled()
    expect(dialog.open).toBe(true)
    view.unmount()
    expect(modal.close).toHaveBeenCalledExactlyOnceWith(dialog)
    expect(current).toHaveBeenCalledOnce()
  },
)

it.each(Object.entries(requests))(
  'dirty %s can be refused then retried with the current owner',
  (_, request) => {
    const previous = vi.fn(),
      current = vi.fn()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const view = mount(<Page theme="light" toggleTheme={vi.fn()} onClose={previous} />)
    const dialog = required<HTMLDialogElement>('dialog')
    const input = editRegistry()
    request()
    expect(confirm).toHaveBeenCalledExactlyOnceWith(t('shell.discardDraft'))
    expect(previous).not.toHaveBeenCalled()
    expect(dialog.open).toBe(true)
    expect(input.value).toBe('Unapplied category name')
    view.render(<Page theme="dark" toggleTheme={vi.fn()} onClose={current} />)
    confirm.mockReturnValue(true)
    request()
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(previous).not.toHaveBeenCalled()
    expect(current).toHaveBeenCalledOnce()
    expect(modal.show).toHaveBeenCalledExactlyOnceWith(dialog)
    expect(modal.close).not.toHaveBeenCalled()
    expect(unloadPrevented()).toBe(true)
    expect(history.canUndo).toBe(false)
    expect(useGlobalResourceTable.getState().categories).toBe(initial.registry.categories)
    view.unmount()
    expect(modal.close).toHaveBeenCalledExactlyOnceWith(dialog)
    expect(current).toHaveBeenCalledOnce()
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(unloadPrevented()).toBe(false)
  },
)

it('retains real inputs and drafts through every section and preference/callback update', () => {
  const onClose = vi.fn(),
    toggleTheme = vi.fn()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const view = mount(<Page theme="light" toggleTheme={toggleTheme} onClose={onClose} />)
  const dialog = required<HTMLDialogElement>('dialog')
  click(button(t('action.light')))
  expect(toggleTheme).not.toHaveBeenCalled()
  click(button(t('action.dark')))
  expect(toggleTheme).toHaveBeenCalledOnce()
  click(button(t('locale.zh-CN')))
  expect(getLocale()).toBe('zh-CN')
  expect(unloadPrevented()).toBe(false)
  click(button(t('settings.production')))
  const search = required<HTMLInputElement>('input[type="search"]')
  change(search, 'retained search')
  const registry = editRegistry()
  click(button(t('settings.units')))
  const tps = required<HTMLInputElement>(`input[aria-label="${t('canvas.ticksPerSecond')}"]`)
  change(tps, '0')
  click(button(t('settings.general')))
  const panes = Array.from(dialog.querySelectorAll('main > div'))
  expect(panes).toHaveLength(4)
  expect(panes.filter(pane => !pane.hasAttribute('hidden'))).toHaveLength(1)
  click(button(t('locale.en')))
  view.render(<Page theme="dark" toggleTheme={toggleTheme} onClose={vi.fn()} />)
  click(button(t('settings.production')))
  expect(required('input[type="search"]')).toBe(search)
  expect(search.value).toBe('retained search')
  click(button(t('settings.resources')))
  expect(required('input[type="text"]')).toBe(registry)
  expect(registry.value).toBe('Unapplied category name')
  registry.focus()
  registry.setSelectionRange(2, 7)
  view.render(<Page theme="light" toggleTheme={toggleTheme} onClose={onClose} />)
  expect(document.activeElement).toBe(registry)
  expect([registry.selectionStart, registry.selectionEnd]).toEqual([2, 7])
  click(button(t('settings.units')))
  expect(required(`input[aria-label="${t('canvas.ticksPerSecond')}"]`)).toBe(tps)
  expect(tps.value).toBe('0')
  expect(Array.from(dialog.querySelectorAll('main > div'))).toEqual(panes)
  expect(useSettingsStore.getState().tps).toBe(initial.settings.tps)
  expect(useGlobalResourceTable.getState().categories).toBe(initial.registry.categories)
  expect(useCanvasStore.getState().networkConfiguration).toBe(initial.canvas.networkConfiguration)
  expect(history.canUndo).toBe(false)
  cancel()
  expect(confirm).toHaveBeenCalledOnce()
  expect(onClose).not.toHaveBeenCalled()
  expect(modal.show).toHaveBeenCalledExactlyOnceWith(dialog)
  expect(modal.close).not.toHaveBeenCalled()
  view.unmount()
})

it('protects hidden dirty editors until each real reset or apply and removes unload protection', () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const onClose = vi.fn()
  const view = mount(<Page theme="light" toggleTheme={vi.fn()} onClose={onClose} />)
  expect(unloadPrevented()).toBe(false)
  click(button(t('settings.production')))
  const search = required<HTMLInputElement>('input[type="search"]')
  click(button(t('settings.optimization')))
  click(required<HTMLInputElement>('input[type="checkbox"]'))
  expect(unloadPrevented()).toBe(true)
  const registry = editRegistry()
  click(button(t('settings.units')))
  const tps = required<HTMLInputElement>(`input[aria-label="${t('canvas.ticksPerSecond')}"]`)
  change(tps, '0')
  click(button(t('settings.production')))
  click(editorButton(search, t('settings.reset')))
  expect(unloadPrevented()).toBe(true)
  click(button(t('settings.resources')))
  click(editorButton(registry, t('settings.reset')))
  expect(unloadPrevented()).toBe(true)
  click(button(t('settings.units')))
  key(tps, 'Escape')
  expect(tps.value).toBe(String(initial.settings.tps))
  expect(unloadPrevented()).toBe(false)
  editRegistry()
  click(editorButton(registry, t('editor.apply')))
  expect(unloadPrevented()).toBe(false)
  expect(history.canUndo).toBe(true)
  click(button(t('settings.back')))
  expect(confirm).not.toHaveBeenCalled()
  expect(onClose).toHaveBeenCalledOnce()
  view.unmount()
  expect(unloadPrevented()).toBe(false)
})

it.each([false, true])(
  'cleanup restores only a connected origin without owner actions (removed: %s)',
  removed => {
    const origin = document.body.appendChild(document.createElement('button'))
    origin.focus()
    const onClose = vi.fn()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const view = mount(<Page theme="light" toggleTheme={vi.fn()} onClose={onClose} />)
    const input = editRegistry()
    input.focus()
    const focus = vi.spyOn(origin, 'focus').mockClear()
    if (removed) origin.remove()
    view.unmount()
    expect(modal.close).toHaveBeenCalledOnce()
    if (removed) expect(focus).not.toHaveBeenCalled()
    else {
      expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
      expect(document.activeElement).toBe(origin)
    }
    expect(onClose).not.toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
    expect(unloadPrevented()).toBe(false)
    expect(useGlobalResourceTable.getState().categories).toBe(initial.registry.categories)
  },
)
