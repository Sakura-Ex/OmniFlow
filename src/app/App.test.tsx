// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from '../App'
import { useWorkspacePreferences } from '@/app/workspace/workspacePreferences'
import { t, type UiTranslationKey } from '@/common/i18n'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { captureDocument } from '@/features/file-io/captureDocument'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import scenarioDocument from '../../fixtures/documents/scenario-applied.json?raw'
import { button, click, eventually, mount, required } from '../../tests/helpers/reactDom'

const originalCanvas = useCanvasStore.getState()
const originalRecipes = useRecipeStore.getState()
const originalRegistry = useGlobalResourceTable.getState()
const originalDisplay = useNodeDisplayStore.getState()
const originalSettings = useSettingsStore.getState()
const originalPanels = useWorkspacePreferences.getState()
const themeKey = 'omniflow.theme.v1'
const displayKey = 'omniflow.ui.nodeDisplayMode'
const panelsKey = 'omniflow.ui.workspace'
const originalTheme = document.documentElement.getAttribute('data-theme')
const originalPreferences = [themeKey, displayKey, panelsKey].map(
  key => [key, localStorage.getItem(key)] as const,
)
let app: ReturnType<typeof mount> | undefined

beforeEach(() => {
  // Isolate the solver transport while App still seeds its starter graph on mount.
  useCanvasStore.setState({ canvasId: 'app-test' })
  useWorkspacePreferences.setState({ objects: true, properties: false })
  useNodeDisplayStore.getState().restoreMode('compact')
  localStorage.setItem(themeKey, 'dark')
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    /** Stub event registration for the mock browser capability. */
    addEventListener: () => {},
    /** Stub event unregistration for the mock browser capability. */
    removeEventListener: () => {},
  }))
  // Supply the layout measurements React Flow needs to attach the real edges in jsdom.
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600)
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m22 = 1
    },
  )
  vi.stubGlobal(
    'ResizeObserver',
    class implements ResizeObserver {
      private readonly notify: ResizeObserverCallback

      /** Retain the renderer's observer callback.
       * @param notify - Renderer measurement callback.
       */
      constructor(notify: ResizeObserverCallback) {
        this.notify = notify
      }

      /** Report a measurement synchronously.
       * @param target - Observed canvas element.
       */
      observe(target: Element) {
        this.notify([{ target } as ResizeObserverEntry], this)
      }
      /** Synchronous delivery has no pending notifications. */
      unobserve() {}
      /** Synchronous delivery has no observer subscription. */
      disconnect() {}
    },
  )
})

afterEach(() => {
  app?.unmount()
  app = undefined
  useCanvasStore.setState(originalCanvas, true)
  useRecipeStore.setState(originalRecipes, true)
  useGlobalResourceTable.getState().restore(originalRegistry)
  useNodeDisplayStore.setState(originalDisplay, true)
  useSettingsStore.setState(originalSettings, true)
  useWorkspacePreferences.setState(originalPanels, true)
  for (const [key, value] of originalPreferences) {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  }
  if (originalTheme === null) document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', originalTheme)
  vi.restoreAllMocks()
})

/**
 * Open the specified canvas menu using its trigger.
 * @param menu - Menu identifier.
 * @returns {void}
 */
const openMenu = (menu: 'add' | 'edit' | 'file' | 'layout' | 'view') =>
  click(required(`#canvas-menu-trigger-${menu}`))
/**
 * Find the menu button with the given visible label.
 * @param label - Visible or accessible label to match.
 * @returns Button with matching visible text.
 */
const menuItem = (label: UiTranslationKey) => {
  const item = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[role="menu"] button[role^="menuitem"]'),
  ).find(candidate => candidate.textContent.startsWith(t(label)))
  if (!item) throw new Error(`Menu item not found for ${label}`)
  return item
}
/**
 * Open a menu and invoke the item with the given label.
 * @param menu - Menu identifier.
 * @param label - Visible or accessible label to match.
 */
const choose = (menu: Parameters<typeof openMenu>[0], label: UiTranslationKey) => {
  openMenu(menu)
  click(menuItem(label))
}
/**
 * Find the hidden JSON import input in the app shell.
 * @returns Hidden file input used by the JSON import command.
 */
const importInput = () =>
  required<HTMLInputElement>('.app-shell input[type="file"][accept="application/json"]')
/**
 * Install a synthetic JSON file on the input and dispatch its change event.
 * @param input - File input receiving the synthetic selection.
 * @param content - JSON text to put in the file.
 */
const loadFile = (input: HTMLInputElement, content: string) => {
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [new File([content], 'line.json', { type: 'application/json' })],
  })
  act(() => {
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
/**
 * Assert the expected rendered node and edge counts.
 * @param nodes - Expected number of rendered nodes.
 * @param edges - Expected rendered edge count.
 */
const graph = (nodes: number, edges: number) => {
  expect(document.querySelectorAll('.react-flow__node')).toHaveLength(nodes)
  expect(document.querySelectorAll('.react-flow__edge')).toHaveLength(edges)
}

it('mounts the starter graph with real source and recipe nodes and their edges', async () => {
  app = mount(<App />)
  await eventually(() => graph(8, 7))
  expect(required('[data-testid="rf__node-source-ore"]').textContent).toContain('iron_ore')
  expect(required('[data-testid="rf__node-node-2"]').textContent).toContain('粉碎机')
  expect(required('[data-testid="rf__edge-e-ore"] path').getAttribute('d')).toBeTruthy()
})

it('applies the View display mode to the mounted canvas and saves the preference', () => {
  app = mount(<App />)
  const node = required('[data-testid="rf__node-node-2"]')
  expect(node.querySelector('[data-display-mode="compact"]')).toBeTruthy()
  choose('view', 'nodeDisplay.detailed')
  expect(localStorage.getItem(displayKey)).toBe('detailed')
  expect(node.querySelector('[data-display-mode="detailed"]')).toBeTruthy()
  openMenu('view')
  expect(menuItem('nodeDisplay.detailed').getAttribute('aria-checked')).toBe('true')
  click(menuItem('nodeDisplay.compact'))
  expect(required('[data-testid="rf__node-node-2"]')).toBe(node)
  expect(node.querySelector('[data-display-mode="compact"]')).toBeTruthy()
})

it('toggles the actual sidebars from Layout and persists their visibility', () => {
  app = mount(<App />)
  const objects = required<HTMLElement>(`aside[aria-label="${t('workspace.objects')}"]`)
  const properties = required<HTMLElement>('[data-workspace-properties]')
  expect([objects.hidden, properties.hidden]).toEqual([false, true])
  choose('layout', 'action.leftSidebar')
  expect(objects.hidden).toBe(true)
  choose('layout', 'action.rightSidebar')
  expect(properties.hidden).toBe(false)
  openMenu('layout')
  expect(menuItem('action.leftSidebar').getAttribute('aria-checked')).toBe('false')
  expect(menuItem('action.rightSidebar').getAttribute('aria-checked')).toBe('true')
  expect(localStorage.getItem(panelsKey)).toBe(JSON.stringify({ objects: false, properties: true }))
  expect(required('[data-workspace-properties]')).toBe(properties)
})

it('opens Settings and changes the rendered theme while preserving the dialog and import input', async () => {
  app = mount(<App />)
  const input = importInput()
  const settingsTrigger = required<HTMLElement>('#canvas-menu-trigger-settings')
  click(settingsTrigger)
  await eventually(() =>
    expect(required<HTMLDialogElement>('#application-settings').open).toBe(true),
  )
  const settings = required<HTMLDialogElement>('#application-settings')
  expect(settingsTrigger.getAttribute('aria-controls')).toBe(settings.id)
  expect(settings.open).toBe(true)
  click(button(t('action.light')))
  expect(required('.app-shell').getAttribute('data-theme')).toBe('light')
  expect(document.documentElement.dataset.theme).toBe('light')
  expect(localStorage.getItem(themeKey)).toBe('light')
  expect(required('#application-settings')).toBe(settings)
  expect(settings.open).toBe(true)
  expect(importInput()).toBe(input)
  click(button(t('settings.back')))
  expect(document.querySelector('#application-settings')).toBeNull()
  expect(settings.open).toBe(false)
  expect(importInput()).toBe(input)
})

it('routes File Import through the same hidden input, reports invalid JSON, and allows retry', async () => {
  const alert = vi.spyOn(window, 'alert').mockImplementation(() => {})
  const originalError = console.error
  vi.spyOn(console, 'error').mockImplementation((message: unknown, ...details: unknown[]) => {
    if (message !== 'import canvas failed') originalError(message, ...details)
  })
  app = mount(<App />)
  const before = captureDocument()
  const input = importInput()
  const picker = vi.fn()
  input.addEventListener('click', picker)
  expect(input.style.display).toBe('none')
  choose('file', 'action.import')
  expect(picker).toHaveBeenCalledOnce()
  loadFile(input, '{invalid')
  await eventually(() =>
    expect(alert).toHaveBeenCalledExactlyOnceWith(
      t('canvas.import_failed_check_the_json_file_format'),
    ),
  )
  expect(captureDocument()).toEqual(before)
  expect(importInput()).toBe(input)
  choose('file', 'action.import')
  expect(picker).toHaveBeenCalledTimes(2)
  loadFile(input, scenarioDocument)
  await eventually(() => graph(4, 3))
  expect(required('[data-testid="rf__node-reservoir"]')).toBeTruthy()
  expect(importInput()).toBe(input)
  expect(alert).toHaveBeenCalledOnce()
})

it('clears both history directions and marks the imported replacement clean', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  app = mount(<App />)
  choose('add', 'action.source')
  choose('add', 'action.source')
  choose('edit', 'action.undo')
  await eventually(() => graph(9, 7))
  openMenu('edit')
  expect([menuItem('action.undo').disabled, menuItem('action.redo').disabled]).toEqual([
    false,
    false,
  ])
  expect(useCanvasStore.getState().isDirty).toBe(true)
  choose('file', 'action.import')
  loadFile(importInput(), scenarioDocument)
  await eventually(() => graph(4, 3))
  expect(confirm).toHaveBeenCalledExactlyOnceWith(t('shell.discardDocument'))
  openMenu('edit')
  expect([menuItem('action.undo').disabled, menuItem('action.redo').disabled]).toEqual([true, true])
  expect(useCanvasStore.getState().isDirty).toBe(false)
})
