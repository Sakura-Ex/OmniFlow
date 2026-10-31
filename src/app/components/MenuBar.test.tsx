import { createAddCommands } from '../commands/addCommands'
import { createArrangeCommands } from '../commands/arrangeCommands'
import { createSelectCommands } from '../commands/selectCommands'
import { createCanvasMutationCommands } from '../commands/canvasMutationCommands'
import { createClipboardCommands } from '../commands/clipboardCommands'
import { createHistoryCommands } from '../commands/historyCommands'
import { createFileCommands } from '../commands/fileCommands'
import { createEditorGuard } from '../workspace/editorGuard'
import { afterEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MenuBar, type MenuBarProps } from './MenuBar'
import { ShortcutHelp } from './ShortcutHelp'

vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  useRef: (current: unknown) => ({ current }),
}))
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/features/settings/nodeDisplay.store', async original => {
  const module = await original<typeof import('@/features/settings/nodeDisplay.store')>()
  return {
    ...module,
    useNodeDisplayStore: Object.assign(
      (select: (state: ReturnType<typeof module.useNodeDisplayStore.getState>) => unknown) =>
        select(module.useNodeDisplayStore.getState()),
      module.useNodeDisplayStore,
    ),
  }
})

afterEach(() => vi.unstubAllGlobals())

it.each([
  ['Win32', 'Ctrl'],
  ['MacIntel', '⌘'],
])('uses consistent shortcut labels on %s', (platform, modifier) => {
  vi.stubGlobal('navigator', { platform })
  const menu = productionCommands(0, undefined, { openMenu: 'edit' })
  const help = renderToStaticMarkup(<ShortcutHelp onClose={vi.fn()} />).replace(/\s*\+\s*/g, '+')
  for (const [action, chord] of [
    ['undo', `${modifier}+Z`],
    ['copy', `${modifier}+C`],
    ['cut', `${modifier}+X`],
    ['paste', `${modifier}+V`],
    ['duplicate', `${modifier}+D`],
  ]) {
    const command = menu.controls.find(
      control => control.type === 'button' && text(control).startsWith(`action.${action}`),
    )!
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
  const redo = menu.controls.find(
    control => control.type === 'button' && text(control).startsWith('action.redo'),
  )!
  expect(text(redo)).toBe(`action.redo${modifier}+Shift+Z / ${modifier}+Y`)
})

/** Menu interaction state exposed by the actual rendered buttons. */
type ControlProps = {
  children?: ReactNode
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
/** Supply all existing shell capabilities while isolating production-layout commands.
 * @param selectedNodeCount - Number of selected nodes shown by the application.
 * @param onProductionLayout - Shared application handler, or an unavailable capability.
 * @param overrides - Additional capabilities and the menu under inspection.
 * @returns Actual ordinary/grouped production buttons and menu-dispatch evidence.
 */
function productionCommands(
  selectedNodeCount: number,
  onProductionLayout?: Parameters<typeof createArrangeCommands>[0]['onProductionLayout'],
  overrides: Partial<MenuBarProps> = {},
) {
  const noop = vi.fn(),
    asyncNoop = async () => {}
  const handleMenuAction = vi.fn((action: () => void) => action())
  const props: MenuBarProps = {
    menuRef: { current: null },
    openMenu: 'arrange',
    setOpenMenu: noop,
    handleMenuAction,
    fileCommands: createFileCommands({
      request: createEditorGuard().request,
      save: noop,
      openLocalDocuments: noop,
      exportJson: noop,
      importJson: noop,
    }),
    historyCommands: createHistoryCommands({
      request: createEditorGuard().request,
      undo: noop,
      redo: noop,
      canUndo: true,
      canRedo: true,
    }),
    clipboardCommands: createClipboardCommands({
      nodes: [],
      request: createEditorGuard().request,
      handleCopy: asyncNoop,
      handleCut: asyncNoop,
      handlePaste: asyncNoop,
      handleDuplicate: noop,
    }),
    selectCommands: createSelectCommands({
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
    canvasMutationCommands: createCanvasMutationCommands({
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
    addCommands: createAddCommands({
      handleAddFurnace: noop,
      handleAddSource: noop,
      handleAddTarget: noop,
      handleAddSplitter: noop,
      handleAddCustomRecipe: noop,
    }),
    handleFitView: noop,
    handleCalculate: asyncNoop,
    onOpenSettings: noop,
    arrangeCommands: createArrangeCommands({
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
  const controls = elements(MenuBar(props))
  const buttons = [
    'action.arrangeLeftToRight',
    'action.arrangeTopToBottom',
    'action.arrangeGroupsLeftToRight',
    'action.arrangeGroupsTopToBottom',
  ].map(key =>
    controls.find(control => control.type === 'button' && text(control).startsWith(key))!,
  )
  return { buttons, handleMenuAction, controls }
}

it('dispatches ordinary and grouped directions through the same application menu handler', () => {
  const onProductionLayout = vi.fn(),
    menu = productionCommands(2, onProductionLayout)
  expect(menu.buttons.every(button => button && !button.props.disabled)).toBe(true)
  menu.buttons.forEach(button => button.props.onClick!())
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
  expect(menu.buttons.every(button => button.props.disabled && !button.props.onClick)).toBe(true)
  expect(onProductionLayout).not.toHaveBeenCalled()
})

it('keeps all production layout commands unavailable when no application handler exists', () => {
  const menu = productionCommands(3)
  expect(menu.buttons.every(button => button.props.disabled && !button.props.onClick)).toBe(true)
})

it('opens recovery snapshots immediately after scenarios in the File menu', () => {
  const onOpenRecovery = vi.fn()
  const menu = productionCommands(0, undefined, {
    openMenu: 'file',
    fileCommands: createFileCommands({
      request: createEditorGuard().request,
      openRecovery: onOpenRecovery,
    }),
  })
  const commands = menu.controls.filter(
    control => control.type === 'button' && control.props.role === 'menuitem',
  )
  const index = commands.findIndex(control => text(control).startsWith('recovery.title'))
  expect(index).toBeGreaterThan(0)
  expect(text(commands[index - 1])).toContain('scenario.title')
  commands[index].props.onClick!()
  expect(onOpenRecovery).toHaveBeenCalledOnce()
  expect(menu.handleMenuAction).toHaveBeenCalledOnce()
})
