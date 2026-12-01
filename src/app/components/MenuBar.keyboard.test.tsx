import { createCommandRegistry } from '../commands/registry'
import { createShellCommands } from '../commands/shellCommands'
import { createViewCommands } from '../commands/viewCommands'
// @vitest-environment jsdom
import { createAddCommands } from '../commands/addCommands'
import { createArrangeCommands } from '../commands/arrangeCommands'
import { createSelectCommands } from '../commands/selectCommands'
import { createCanvasMutationCommands } from '../commands/canvasMutationCommands'
import { createClipboardCommands } from '../commands/clipboardCommands'
import { createHistoryCommands } from '../commands/historyCommands'
import { createFileCommands } from '../commands/fileCommands'
import { createEditorGuard } from '../workspace/editorGuard'
import { act, useLayoutEffect, StrictMode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { click, key, mount, required } from '../../../tests/helpers/reactDom'
import { MenuBar, type MenuBarProps } from './MenuBar'
import { useMenuController } from './useMenuController'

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

let frames: FrameRequestCallback[]
beforeEach(() => {
  frames = []
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback))
})
afterEach(() => vi.restoreAllMocks())

/** Commit controlled menu state before delivering the scheduled item focus. */
function flushFrames() {
  act(() => {
    for (const callback of frames.splice(0)) callback(0)
  })
}

/** Exercise real refs and state while supplying the shell's required commands.
 * @param props - Initial open menu and optional command capabilities.
 * @param props.initial - Menu open on the first render.
 * @param props.overrides - Command availability and selection context.
 * @param props.observe - Observe committed bindings for lifecycle assertions.
 * @returns The controlled menu under test.
 */
function MenuHarness(props: {
  initial?: string | null
  overrides?: Partial<MenuBarProps> & Partial<Parameters<typeof createCommandRegistry>[0]>
  /**
   * Expose recovery observation on the writer mock.
   * @param menus - Menu values supplied to the fixture.
   */
  observe?: (menus: ReturnType<typeof useMenuController>) => void
}) {
  const { initial = null, overrides = {} } = props
  const menus = useMenuController(initial)
  useLayoutEffect(() => props.observe?.(menus))
  /** Provide a command fixture that completes asynchronously without side effects. */
  const noop = vi.fn(),
    asyncNoop = async () => {}
  const bindings = {
    file: createFileCommands({
      request: createEditorGuard().request,
      save: noop,
      openLocalDocuments: noop,
      exportJson: noop,
      importJson: noop,
    }),
    history: createHistoryCommands({
      request: createEditorGuard().request,
      undo: noop,
      redo: noop,
      canUndo: false,
      canRedo: false,
    }),
    clipboard: createClipboardCommands({
      nodes: [],
      request: createEditorGuard().request,
      handleCopy: asyncNoop,
      handleCut: asyncNoop,
      handlePaste: asyncNoop,
      handleDuplicate: noop,
    }),
    arrange: createArrangeCommands({ nodes: [], groups: [] }),
    select: createSelectCommands({
      nodes: [],
      edges: [],
      request: createEditorGuard().request,
      handleSelectAll: noop,
      handleClearSelection: noop,
      handleInvertSelection: noop,
      onTraceSelection: noop,
      includeGlobalBus: false,
      onToggleGlobalBus: noop,
    }),
    mutations: createCanvasMutationCommands({
      nodes: [],
      edges: [],
      request: createEditorGuard().request,
      handleDeleteSelected: noop,
      handleDeleteSelectedNodes: noop,
      handleDeleteSelectedEdges: noop,
      handleAutoFillSelected: noop,
      handleClear: noop,
      /**
       * Approve replacement in the document fixture.
       * @returns Confirmation that replacement can proceed.
       */
      confirmReplace: () => true,
      invalidateDocumentIdentity: noop,
      resetGuard: noop,
      resetWorkspace: noop,
    }),
    add: createAddCommands({
      handleAddFurnace: noop,
      handleAddSource: noop,
      handleAddTarget: noop,
      handleAddSplitter: noop,
      handleAddCustomRecipe: noop,
    }),
    view: createViewCommands({
      nodes: [],
      edges: [],
      canReturn: false,
      showResults: true,
      showEdgeLabels: true,
      nodeDisplayMode: 'compact',
    }),
    shell: createShellCommands({
      objects: false,
      properties: false,
      openSettings: noop,
      calculate: asyncNoop,
      isCalculating: false,
    }),
    ...overrides,
  }
  return (
    <MenuBar
      registry={createCommandRegistry(bindings)}
      handleMenuAction={menus.handleMenuAction}
      {...overrides}
      menuRef={menus.menuRef}
      openMenu={menus.openMenu}
      setOpenMenu={menus.setOpenMenu}
    />
  )
}

/**
 * Find the menu trigger by identifier.
 * @param id - Identifier to resolve in the test fixture.
 * @returns Button that opens the requested menu.
 */
const trigger = (id: string) => required<HTMLButtonElement>(`#canvas-menu-trigger-${id}`)
/**
 * Find the menu panel by identifier.
 * @param id - Identifier to resolve in the test fixture.
 * @returns Panel for the requested menu.
 */
const menu = (id: string) => required<HTMLDivElement>(`#canvas-menu-${id}`)

it.each([
  ['file', 'ArrowLeft', 'help'],
  ['help', 'ArrowRight', 'file'],
  ['arrange', 'Home', 'file'],
  ['arrange', 'End', 'help'],
])('keeps the selected trigger and open menu aligned: %s %s -> %s', (from, pressed, to) => {
  mount(<MenuHarness initial={from} />)
  act(() => trigger(from).focus())
  key(trigger(from), pressed)
  expect(document.activeElement).toBe(trigger(to))
  expect(trigger(to).getAttribute('aria-expanded')).toBe('true')
  expect(menu(to)).toBeTruthy()
  expect(document.querySelector(`#canvas-menu-${from}`)).toBeNull()
})

it.each([
  ['file', 'ArrowLeft', 'help', 'action.shortcuts'],
  ['help', 'ArrowRight', 'file', 'action.open'],
  ['file', 'ArrowRight', 'edit', 'action.paste'],
])(
  'switches from menu items to the same focused destination: %s %s -> %s',
  (from, pressed, to, first) => {
    mount(
      <MenuHarness
        initial={from}
        overrides={{
          shell: createShellCommands({
            objects: false,
            properties: false,
            openSettings: vi.fn(),
            /**
             * Provide the calculation callback required by the test harness.
             * @returns Promise for the mocked calculation.
             */
            calculate: async () => {},
            isCalculating: false,
            openShortcuts: vi.fn(),
          }),
        }}
      />,
    )
    const origin = required<HTMLButtonElement>(`#canvas-menu-${from} button:not(:disabled)`)
    act(() => origin.focus())
    key(origin, pressed)
    expect(document.activeElement).toBe(trigger(to))
    expect(trigger(to).getAttribute('aria-expanded')).toBe('true')
    flushFrames()
    expect(document.activeElement).toBe(required(`#canvas-menu-${to} button:not(:disabled)`))
    expect(document.activeElement?.textContent).toContain(first)
  },
)

it('keeps Settings a direct destination when moving from an open menu', () => {
  mount(
    <MenuHarness
      initial="layout"
      overrides={{
        shell: createShellCommands({
          objects: false,
          properties: false,
          openSettings: vi.fn(),
          /**
           * Provide the calculation callback required by the test harness.
           * @returns Promise for the mocked calculation.
           */
          calculate: async () => {},
          isCalculating: false,
          toggleObjects: vi.fn(),
        }),
      }}
    />,
  )
  const origin = required<HTMLButtonElement>('#canvas-menu-layout button:not(:disabled)')
  act(() => origin.focus())
  key(origin, 'ArrowRight')
  flushFrames()
  expect(document.activeElement).toBe(trigger('settings'))
  expect(document.querySelector('[role="menu"]')).toBeNull()
})

it('selects and wraps only enabled items, including first and last entry focus', () => {
  mount(<MenuHarness />)
  act(() => trigger('file').focus())
  key(trigger('file'), 'ArrowDown')
  flushFrames()
  const first = required<HTMLButtonElement>('#canvas-menu-file button:not(:disabled)')
  const enabled = menu('file').querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
  const last = fixtureValue(enabled[enabled.length - 1])
  expect(first.textContent).toContain('action.open')
  expect(last.textContent).toContain('action.export')
  expect(document.activeElement).toBe(first)
  key(first, 'ArrowUp')
  expect(document.activeElement).toBe(last)
  key(last, 'ArrowDown')
  expect(document.activeElement).toBe(first)
  key(trigger('file'), 'ArrowUp')
  flushFrames()
  expect(document.activeElement).toBe(last)
})

it('leaves focus on the trigger with no enabled items and still allows horizontal navigation', () => {
  mount(<MenuHarness />)
  act(() => trigger('help').focus())
  key(trigger('help'), 'ArrowDown')
  flushFrames()
  expect(menu('help').querySelectorAll('button:not(:disabled)')).toHaveLength(0)
  expect(document.activeElement).toBe(trigger('help'))
  for (const pressed of ['ArrowDown', 'ArrowUp', 'Home', 'End']) key(menu('help'), pressed)
  expect(document.activeElement).toBe(trigger('help'))
  key(menu('help'), 'ArrowRight')
  flushFrames()
  expect(document.activeElement?.textContent).toContain('action.open')
  expect(trigger('file').getAttribute('aria-expanded')).toBe('true')
})

it('runs the current command while its menu and trigger focus remain available, then closes', () => {
  const first = vi.fn(),
    next = vi.fn()
  /**
   * Build the file menu fixture with a custom command implementation.
   * @param run - Command implementation for the menu fixture.
   * @returns Menu harness element with the supplied file command.
   */
  const render = (run: () => void) => (
    <MenuHarness
      initial="file"
      overrides={{ file: createFileCommands({ request: createEditorGuard().request, save: run }) }}
    />
  )
  const root = mount(render(first))
  root.render(
    render(() => {
      expect(menu('file')).toBeTruthy()
      expect(document.activeElement).toBe(trigger('file'))
      next()
    }),
  )
  click(required<HTMLButtonElement>('#canvas-menu-file button[role="menuitem"]:not(:disabled)'))
  expect(first).not.toHaveBeenCalled()
  expect(next).toHaveBeenCalledOnce()
  expect(document.querySelector('[role="menu"]')).toBeNull()
})

it('retains stable bindings and leaves a synchronously failed action open for retry', () => {
  let menus!: ReturnType<typeof useMenuController>
  const root = mount(
    <MenuHarness
      initial="file"
      observe={value => {
        menus = value
      }}
    />,
  )
  const original = menus
  root.render(
    <MenuHarness
      initial="help"
      observe={value => {
        menus = value
      }}
    />,
  )
  expect(menus.menuRef).toBe(original.menuRef)
  expect(menus.setOpenMenu).toBe(original.setOpenMenu)
  expect(menus.closeMenus).toBe(original.closeMenus)
  expect(menus.handleMenuAction).toBe(original.handleMenuAction)
  expect(menus.menuRef.current?.contains(menu('file'))).toBe(true)
  act(() => {
    expect(() =>
      original.handleMenuAction(() => {
        throw new Error('sync failure')
      }),
    ).toThrow('sync failure')
  })
  expect(menu('file')).toBeTruthy()
  click(trigger('help'))
  act(() => original.closeMenus())
  expect(document.querySelector('[role="menu"]')).toBeNull()
  click(trigger('file'))
  act(() => original.handleMenuAction(() => {}))
  expect(document.querySelector('[role="menu"]')).toBeNull()
})

it('returns Escape focus to the current trigger and allows Tab to close before reopening', () => {
  mount(<MenuHarness initial="file" />)
  const item = required<HTMLButtonElement>('#canvas-menu-file button:not(:disabled)')
  act(() => item.focus())
  key(item, 'Escape')
  expect(document.activeElement).toBe(trigger('file'))
  expect(document.querySelector('[role="menu"]')).toBeNull()
  click(trigger('file'))
  key(menu('file'), 'Tab')
  expect(document.querySelector('[role="menu"]')).toBeNull()
  click(trigger('help'))
  expect(menu('help')).toBeTruthy()
})

it('preserves owned portal containment and releases every capture listener on StrictMode cleanup', () => {
  const add = vi.spyOn(document, 'addEventListener')
  const remove = vi.spyOn(document, 'removeEventListener')
  const root = mount(
    <StrictMode>
      <MenuHarness initial="file" />
    </StrictMode>,
  )
  const owner = document.createElement('div')
  owner.id = 'menu-owned-combobox'
  menu('file').append(owner)
  const portal = document.body.appendChild(document.createElement('div'))
  portal.dataset.comboboxOwner = owner.id
  void act(() => portal.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))
  expect(menu('file')).toBeTruthy()
  void act(() => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))
  expect(document.querySelector('[role="menu"]')).toBeNull()
  click(trigger('help'))
  root.unmount()
  const captures = add.mock.calls.filter(call => call[0] === 'mousedown' && call[2] === true)
  expect(captures.length).toBeGreaterThan(0)
  for (const call of captures) expect(remove).toHaveBeenCalledWith('mousedown', call[1], true)
})
