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
import { act, useRef, useState } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { key, mount, required } from '../../../tests/helpers/reactDom'
import { MenuBar, type MenuBarProps } from './MenuBar'

vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

let frames: FrameRequestCallback[]
beforeEach(() => {
  frames = []
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback))
})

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
 * @returns The controlled menu under test.
 */
function MenuHarness(props: {
  initial?: string | null
  overrides?: Partial<MenuBarProps> & Partial<Parameters<typeof createCommandRegistry>[0]>
}) {
  const { initial = null, overrides = {} } = props
  const [openMenu, setOpenMenu] = useState(initial)
  const menuRef = useRef<HTMLDivElement>(null)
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
  // Temporary fixture adapter; removed with the MenuBar API switch in step 5.
  const legacy = {
    fileCommands: bindings.file,
    historyCommands: bindings.history,
    clipboardCommands: bindings.clipboard,
    selectCommands: bindings.select,
    canvasMutationCommands: bindings.mutations,
    addCommands: bindings.add,
    arrangeCommands: bindings.arrange,
    viewCommands: bindings.view,
    shellCommands: bindings.shell,
  }
  return (
    <MenuBar
      {...legacy}
      {...{ registry: createCommandRegistry(bindings) }}
      handleMenuAction={action => {
        action()
        setOpenMenu(null)
      }}
      {...overrides}
      menuRef={menuRef}
      openMenu={openMenu}
      setOpenMenu={setOpenMenu}
    />
  )
}

const trigger = (id: string) => required<HTMLButtonElement>(`#canvas-menu-trigger-${id}`)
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
  const last = enabled[enabled.length - 1]!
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
