import { createCommandRegistry } from '../commands/registry'
import { createShellCommands } from '../commands/shellCommands'
import { dispatchCommand, type Command } from '../commands/command'
import { createViewCommands } from '../commands/viewCommands'
import { createAddCommands } from '../commands/addCommands'
import { createArrangeCommands } from '../commands/arrangeCommands'
import { createSelectCommands } from '../commands/selectCommands'
import { createCanvasMutationCommands } from '../commands/canvasMutationCommands'
import { createClipboardCommands } from '../commands/clipboardCommands'
import { createHistoryCommands } from '../commands/historyCommands'
import { createFileCommands } from '../commands/fileCommands'
import { createEditorGuard } from '../workspace/editorGuard'
import { afterEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MenuBar, type MenuBarProps } from './MenuBar'
import { ShortcutHelp } from './ShortcutHelp'

vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  /**
   * Model a React ref in the hook fixture.
   * @param current - Initial value for the ref.
   * @returns Ref containing the fixture's current value.
   */
  useRef: (current: unknown) => ({ current }),
}))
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

afterEach(() => vi.unstubAllGlobals())

it.each([
  ['Win32', 'Ctrl'],
  ['MacIntel', '⌘'],
])('uses consistent shortcut labels on %s', (platform, modifier) => {
  vi.stubGlobal('navigator', { platform })
  const menu = productionCommands(0, undefined, { openMenu: 'edit' })
  const help = renderToStaticMarkup(
    <ShortcutHelp commands={menu.registry.helpCommands} onClose={vi.fn()} />,
  ).replace(/\s*\+\s*/g, '+')
  for (const [action, chord] of [
    ['undo', `${modifier}+Z`],
    ['copy', `${modifier}+C`],
    ['cut', `${modifier}+X`],
    ['paste', `${modifier}+V`],
    ['duplicate', `${modifier}+D`],
  ] as const) {
    const command = fixtureValue(
      menu.controls.find(
        control => control.type === 'button' && text(control).startsWith(`action.${action}`),
      ),
    )
    expect(text(command)).toBe(`action.${action}${chord}`)
    expect(help).toContain(`<kbd>${chord}</kbd>`)
  }
  const select = productionCommands(0, undefined, { openMenu: 'select' })
  expect(
    select.controls.some(
      control => control.type === 'button' && text(control) === `action.selectAll${modifier}+A`,
    ),
  ).toBe(true)
  expect(help).toContain(`<kbd>${modifier}+A</kbd>`)
  expect(help).toContain(`<kbd>${modifier}+Shift+Z / ${modifier}+Y</kbd>`)
  expect(help).toContain('<kbd>Delete / Backspace</kbd>')
  expect(help).toContain('<kbd>Escape</kbd>')
  for (const label of ['action.deleteDel / ⌫', 'action.clearSelectionEsc']) {
    expect([...menu.controls, ...select.controls].some(control => text(control) === label)).toBe(
      true,
    )
  }
})

it.each([
  ['Win32', 'Ctrl'],
  ['MacIntel', '⌘'],
])('labels both redo alternatives with a modifier on %s', (platform, modifier) => {
  vi.stubGlobal('navigator', { platform })
  const menu = productionCommands(0, undefined, { openMenu: 'edit' })
  const redo = fixtureValue(
    menu.controls.find(
      control => control.type === 'button' && text(control).startsWith('action.redo'),
    ),
  )
  expect(text(redo)).toBe(`action.redo${modifier}+Shift+Z / ${modifier}+Y`)
})

it('renders Help from the current bound command rather than static shortcut metadata', () => {
  vi.stubGlobal('navigator', { platform: 'Win32' })
  const menu = productionCommands(0)
  const command: Command = fixtureValue(menu.registry.helpCommands[0])
  command.labelKey = 'action.copy'
  command.keys = [{ key: 'K', primary: true }]
  command.enabled = false
  const html = renderToStaticMarkup(<ShortcutHelp commands={[command]} onClose={vi.fn()} />)
  expect(html).toContain('<dt>action.copy</dt>')
  expect(html).toContain('<kbd>Ctrl+K</kbd>')
  expect(html).toContain('aria-disabled="true"')
  expect(html).not.toContain('action.undo')
})

/** Menu interaction state exposed by the actual rendered buttons. */
type ControlProps = {
  children?: ReactNode
  /** Expose the click handler on the test control. */
  onClick?: () => void
  disabled?: boolean
  role?: string
}
/** Inspect the production commands without requiring native focus and menu behavior.
 * @param node - Rendered menu tree.
 * @returns Flattened controls.
 */
function elements(node: ReactNode): ReactElement<ControlProps>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<ControlProps>(node)) return []
  return [node, ...elements(node.props.children)]
}
/** Read command labels through the menu's icon/label/hint wrappers.
 * @param node - A rendered menu command.
 * @returns Its text content.
 */
function text(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(text).join('')
  if (isValidElement<ControlProps>(node)) return text(node.props.children)
  return typeof node === 'string' ? node : ''
}

it('closes the menu before dispatching the primary calculation command', () => {
  const calls: string[] = []
  const { controls } = productionCommands(0, undefined, {
    /**
     * Record whether the fixture requested menu opening or dismissal.
     * @param value - Value passed by the owner under test.
     * @returns Number of menu transitions recorded so far.
     */
    setOpenMenu: value => calls.push(value === null ? 'close' : 'open'),
    shell: createShellCommands({
      objects: false,
      properties: false,
      /** Provide the settings action in the test command registry. */
      openSettings: () => {},
      /**
       * Provide the calculation callback required by the test harness.
       * @returns Promise for the mocked calculation.
       */
      calculate: () => {
        calls.push('calculate')
        return Promise.resolve()
      },
      isCalculating: false,
    }),
  })
  fixtureValue(
    controls.find(
      control => control.type === 'button' && text(control) === 'calculation.calculate',
    ),
  ).props.onClick?.()
  expect(calls).toEqual(['close', 'calculate'])
})
/** Supply all existing shell capabilities while isolating production-layout commands.
 * @param selectedNodeCount - Number of selected nodes shown by the application.
 * @param onProductionLayout - Shared application handler, or an unavailable capability.
 * @param overrides - Additional capabilities and the menu under inspection.
 * @returns Actual ordinary/grouped production buttons and menu-dispatch evidence.
 */
function productionCommands(
  selectedNodeCount: number,
  onProductionLayout?: Parameters<typeof createArrangeCommands>[0]['onProductionLayout'],
  overrides: Partial<MenuBarProps> & Partial<Parameters<typeof createCommandRegistry>[0]> = {},
) {
  /** Provide a command fixture that completes asynchronously without side effects. */
  const noop = vi.fn(),
    asyncNoop = async () => {}
  /**
   * Run the supplied mutation immediately in the test.
   * @param action - Action issued by the component through the injected callback.
   * @returns {void}
   */
  const handleMenuAction = vi.fn((action: () => void) => action())
  const props: Parameters<typeof createCommandRegistry>[0] & Omit<MenuBarProps, 'registry'> = {
    menuRef: { current: null },
    openMenu: 'arrange',
    setOpenMenu: noop,
    handleMenuAction,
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
      canUndo: true,
      canRedo: true,
    }),
    clipboard: createClipboardCommands({
      nodes: [],
      request: createEditorGuard().request,
      handleCopy: asyncNoop,
      handleCut: asyncNoop,
      handlePaste: asyncNoop,
      handleDuplicate: noop,
    }),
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
    arrange: createArrangeCommands({
      nodes: Array.from({ length: selectedNodeCount }, (_, index) => ({
        id: String(index),
        type: 'sourceNode',
        position: { x: 0, y: 0 },
        selected: true,
        data: { ports: [] },
      })),
      groups: [],
      onProductionLayout,
    }),
    ...overrides,
  }
  const registry = createCommandRegistry(props)
  const controls = elements(MenuBar({ ...props, registry }))
  const buttons = [
    'action.arrangeLeftToRight',
    'action.arrangeTopToBottom',
    'action.arrangeGroupsLeftToRight',
    'action.arrangeGroupsTopToBottom',
  ].map(key => controls.find(control => control.type === 'button' && text(control).startsWith(key)))
  return { buttons, handleMenuAction, controls, registry }
}

it('dispatches ordinary and grouped directions through the same application menu handler', () => {
  const onProductionLayout = vi.fn(),
    menu = productionCommands(2, onProductionLayout)
  for (const button of menu.buttons) {
    if (!button) throw new Error('Missing arrangement button')
    expect(button.props.disabled).toBeFalsy()
    fixtureValue(button.props.onClick)()
  }
  expect(onProductionLayout.mock.calls).toEqual([
    ['horizontal'],
    ['vertical'],
    ['horizontal', true],
    ['vertical', true],
  ])
  expect(menu.handleMenuAction).toHaveBeenCalledTimes(4)
})

it.each([0, 1])('disables all production layout commands with %s selected nodes', count => {
  const onProductionLayout = vi.fn(),
    menu = productionCommands(count, onProductionLayout)
  expect(menu.buttons.every(button => button?.props.disabled && !button.props.onClick)).toBe(true)
  expect(onProductionLayout).not.toHaveBeenCalled()
})

it('keeps all production layout commands unavailable when no application handler exists', () => {
  const menu = productionCommands(3)
  expect(menu.buttons.every(button => button?.props.disabled && !button.props.onClick)).toBe(true)
})

it('opens recovery snapshots immediately after scenarios in the File menu', () => {
  const onOpenRecovery = vi.fn()
  const menu = productionCommands(0, undefined, {
    openMenu: 'file',
    file: createFileCommands({
      request: createEditorGuard().request,
      openRecovery: onOpenRecovery,
    }),
  })
  const commands = menu.controls.filter(
    control => control.type === 'button' && control.props.role === 'menuitem',
  )
  const index = commands.findIndex(control => text(control).startsWith('recovery.title'))
  expect(index).toBeGreaterThan(0)
  expect(text(fixtureValue(commands[index - 1]))).toContain('scenario.title')
  const recoveryCommand = fixtureValue(commands[index])
  fixtureValue(recoveryCommand.props.onClick)()
  expect(onOpenRecovery).toHaveBeenCalledOnce()
  expect(menu.handleMenuAction).toHaveBeenCalledOnce()
})

it('keeps every View row visibly unavailable without its owning capability', () => {
  const viewCommands = createViewCommands({
    nodes: [
      {
        id: 'a',
        type: 'sourceNode',
        position: { x: 0, y: 0 },
        selected: true,
        data: { ports: [] },
      },
    ],
    edges: [],
    canReturn: true,
    showResults: true,
    showEdgeLabels: true,
    nodeDisplayMode: 'standard',
  })
  const menu = productionCommands(0, undefined, { openMenu: 'view', view: viewCommands })
  const items = menu.controls.filter(
    control =>
      control.type === 'button' &&
      ['menuitem', 'menuitemcheckbox', 'menuitemradio'].includes(control.props.role ?? '') &&
      text(control).endsWith('common.unavailable'),
  )
  expect(items).toHaveLength(12)
  expect(items.every(item => item.props.disabled && !item.props.onClick)).toBe(true)
  const { nodeDisplay, ...actions } = viewCommands
  for (const command of [...Object.values(actions), ...nodeDisplay])
    expect(dispatchCommand(command)).toBeUndefined()
})

it('shares View context availability between the real menu and command dispatch', () => {
  const run = vi.fn()
  const viewCommands = createViewCommands({
    nodes: [],
    edges: [],
    canReturn: false,
    showResults: true,
    showEdgeLabels: true,
    nodeDisplayMode: 'compact',
    onFitView: run,
    onFocusSelection: run,
    onReturnView: run,
    onParameterScan: run,
  })
  const menu = productionCommands(0, undefined, { openMenu: 'view', view: viewCommands })
  for (const command of [
    viewCommands.fitView,
    viewCommands.focusSelection,
    viewCommands.returnView,
    viewCommands.parameterScan,
  ]) {
    const item = menu.controls.find(
      control => control.type === 'button' && text(control) === command.labelKey,
    )
    expect(item?.props.disabled).toBe(true)
    expect(item?.props.onClick).toBeUndefined()
    void dispatchCommand(command)
  }
  expect(run).not.toHaveBeenCalled()
})
