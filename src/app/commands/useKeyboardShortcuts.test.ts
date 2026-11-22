import type { Command } from './command'
import type { ShortcutKey } from '@/common/utils/keyboardShortcut'
// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { mount } from '../../../tests/helpers/reactDom'
import { useKeyboardShortcuts } from './useKeyboardShortcuts'
import { createHistoryCommands } from './historyCommands'
import { createClipboardCommands } from './clipboardCommands'
import { createSelectCommands } from './selectCommands'
import { createEditorGuard } from '../workspace/editorGuard'
import { canvasShortcuts } from './shortcutMetadata'

/** Hook props shared by the real React harness. */
type Params = {
  isEditing: boolean
  selectCommands: ReturnType<typeof createSelectCommands>
  clipboardCommands: ReturnType<typeof createClipboardCommands>
  historyCommands: ReturnType<typeof createHistoryCommands>
  deleteCommand: Command & { keys: readonly ShortcutKey[] }
}

/** Create independently observable canvas actions.
 * @returns Fresh action spies.
 */
function callbacks() {
  return {
    undo: vi.fn(),
    redo: vi.fn(),
    handleSelectAll: vi.fn(),
    handleClearSelection: vi.fn(),
    /**
     * Record dispatch of the asynchronous copy command.
     * @returns A fulfilled promise with no value.
     */
    handleCopy: vi.fn(async () => {}),
    /**
     * Record dispatch of the asynchronous cut command.
     * @returns A fulfilled promise with no value.
     */
    handleCut: vi.fn(async () => {}),
    /**
     * Record dispatch of the asynchronous paste command.
     * @returns A fulfilled promise with no value.
     */
    handlePaste: vi.fn(async () => {}),
    handleDuplicate: vi.fn(),
    onDelete: vi.fn(),
  }
}

/**
 * Mount the production hook through React.
 * @param props - Current shortcut callbacks and editing state.
 * @returns No rendered UI.
 */
function Harness(
  props: Omit<
    Params,
    'selectCommands' | 'historyCommands' | 'deleteCommand' | 'clipboardCommands'
  > &
    ReturnType<typeof callbacks> & { canUndo?: boolean; canRedo?: boolean } & Partial<
      Pick<Params, 'selectCommands' | 'deleteCommand' | 'clipboardCommands'>
    >,
) {
  const bindings = {
    ...props,
    selectCommands:
      props.selectCommands ??
      createSelectCommands({
        nodes: [
          {
            id: 'selected',
            type: 'recipeNode',
            position: { x: 0, y: 0 },
            data: {},
            selected: true,
          },
        ],
        edges: [],
        request: createEditorGuard().request,
        ...props,
        /** Stub the fixture's invert-selection action. */
        handleInvertSelection: () => {},
        /** Stub the fixture's network trace action. */
        onTraceSelection: () => {},
        includeGlobalBus: false,
        /** Stub the fixture's global bus trace setting. */
        onToggleGlobalBus: () => {},
      }),
    clipboardCommands:
      props.clipboardCommands ??
      createClipboardCommands({
        nodes: [
          {
            id: 'selected',
            type: 'recipeNode',
            position: { x: 0, y: 0 },
            data: {},
            selected: true,
          },
        ],
        request: createEditorGuard().request,
        ...props,
      }),
    deleteCommand: props.deleteCommand ?? {
      ...canvasShortcuts.delete,
      id: 'edit.delete',
      icon: 'trash',
      run: props.onDelete,
    },
    historyCommands: createHistoryCommands({
      request: createEditorGuard().request,
      ...props,
      canUndo: props.canUndo ?? true,
      canRedo: props.canRedo ?? true,
    }),
  }
  useKeyboardShortcuts({
    isEditing: props.isEditing,
    commands: [
      bindings.selectCommands.selectAll,
      bindings.selectCommands.clearSelection,
      ...Object.values(bindings.clipboardCommands),
      bindings.historyCommands.undo,
      bindings.historyCommands.redo,
      bindings.deleteCommand,
    ],
  })
  return null
}

/**
 * Register shortcuts in an actual mounted React root.
 * @param isEditing - Initial editing guard.
 * @returns Actions and root lifecycle controls.
 */
function register(isEditing = false) {
  const actions = callbacks()
  const root = mount(createElement(Harness, { ...actions, isEditing }))
  return { actions, ...root }
}

/**
 * Bubble a cancelable native event from its real DOM target to window.
 * @param key - Keyboard key.
 * @param target - Native event target.
 * @param modifiers - Modifier state.
 * @returns Dispatched event for default-prevention assertions.
 */
function press(
  key: string,
  target: EventTarget = document.body,
  modifiers: KeyboardEventInit = {},
) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers })
  target.dispatchEvent(event)
  return event
}

afterEach(() => vi.restoreAllMocks())

it('leaves dialog keys available without modifying the underlying canvas', () => {
  const { actions } = register()
  const dialog = document.body.appendChild(document.createElement('dialog'))
  dialog.open = true
  const button = dialog.appendChild(document.createElement('button'))
  const summary = dialog.appendChild(document.createElement('summary'))
  for (const target of [button, summary]) {
    for (const [key, ctrlKey] of [
      ['Delete', false],
      ['z', true],
      ['Escape', false],
      ['a', true],
    ] as const) {
      expect(press(key, target, { ctrlKey }).defaultPrevented).toBe(false)
    }
  }
  for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled()
})

it('blocks canvas actions while a modal is open even when the event target is outside it', () => {
  const { actions } = register()
  const dialog = document.body.appendChild(document.createElement('dialog'))
  dialog.showModal()
  // jsdom has no browser top layer. Substitute only the :modal lookup;
  // event propagation, element identity and hook lifecycle remain real.
  vi.spyOn(document, 'querySelector').mockImplementation(selector => {
    if (selector === 'dialog:modal') return dialog.open ? dialog : null
    return document.querySelectorAll(selector).item(0)
  })
  expect(press('Delete').defaultPrevented).toBe(false)
  expect(press('z', window, { ctrlKey: true }).defaultPrevented).toBe(false)
  expect(actions.onDelete).not.toHaveBeenCalled()
  expect(actions.undo).not.toHaveBeenCalled()
  dialog.close()
  expect(press('Delete').defaultPrevented).toBe(true)
  expect(press('z', window, { ctrlKey: true }).defaultPrevented).toBe(true)
  expect(actions.onDelete).toHaveBeenCalledOnce()
  expect(actions.undo).toHaveBeenCalledOnce()
})

it('preserves native input editing, prevented events and the explicit editing guard', () => {
  const { actions, render } = register()
  const editable = document.createElement('div')
  editable.contentEditable = 'true'
  // jsdom does not compute this browser property from contenteditable.
  Object.defineProperty(editable, 'isContentEditable', { value: true })
  for (const target of [
    document.createElement('input'),
    document.createElement('textarea'),
    document.createElement('select'),
    editable,
  ]) {
    document.body.appendChild(target)
    expect(press('Delete', target).defaultPrevented).toBe(false)
    expect(press('z', target, { ctrlKey: true }).defaultPrevented).toBe(false)
    expect(press('a', target, { ctrlKey: true }).defaultPrevented).toBe(false)
    expect(press('Escape', target).defaultPrevented).toBe(false)
  }
  const prevented = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })
  prevented.preventDefault()
  document.body.dispatchEvent(prevented)
  const preventedSelect = new KeyboardEvent('keydown', {
    key: 'a',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  })
  preventedSelect.preventDefault()
  document.body.dispatchEvent(preventedSelect)
  for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled()
  render(createElement(Harness, { ...actions, isEditing: true }))
  expect(press('Delete').defaultPrevented).toBe(false)
  expect(press('a', document.body, { ctrlKey: true }).defaultPrevented).toBe(false)
  expect(press('Escape').defaultPrevented).toBe(false)
  expect(actions.handleSelectAll).not.toHaveBeenCalled()
  expect(actions.handleClearSelection).not.toHaveBeenCalled()
  expect(actions.onDelete).not.toHaveBeenCalled()
  render(createElement(Harness, { ...actions, isEditing: false }))
  expect(press('Delete').defaultPrevented).toBe(true)
  expect(actions.onDelete).toHaveBeenCalledOnce()
})

it.each(['ctrlKey', 'metaKey'] as const)('dispatches advertised shortcuts with %s', modifier => {
  const { actions } = register()
  for (const [key, action, shiftKey] of [
    ['a', 'handleSelectAll', false],
    ['c', 'handleCopy', false],
    ['x', 'handleCut', false],
    ['v', 'handlePaste', false],
    ['d', 'handleDuplicate', false],
    ['z', 'undo', false],
    ['Z', 'redo', true],
    ['y', 'redo', false],
  ] as const) {
    const before = actions[action].mock.calls.length
    expect(press(key, document.body, { [modifier]: true, shiftKey }).defaultPrevented).toBe(true)
    expect(actions[action]).toHaveBeenCalledTimes(before + 1)
  }
})

it('uses replacement callbacks after rerender and removes the listener on unmount', () => {
  const { actions: original, render, unmount } = register()
  const replacement = callbacks()
  press('Delete')
  press('c', document.body, { ctrlKey: true })
  expect(original.onDelete).toHaveBeenCalledOnce()
  render(createElement(Harness, { ...replacement, isEditing: false }))
  press('Delete')
  press('z', document.body, { ctrlKey: true })
  press('c', document.body, { ctrlKey: true })
  expect(original.onDelete).toHaveBeenCalledOnce()
  expect(original.handleCopy).toHaveBeenCalledOnce()
  expect(original.undo).not.toHaveBeenCalled()
  expect(replacement.onDelete).toHaveBeenCalledOnce()
  expect(replacement.undo).toHaveBeenCalledOnce()
  expect(replacement.handleCopy).toHaveBeenCalledOnce()
  unmount()
  expect(press('Delete').defaultPrevented).toBe(false)
  expect(press('z', document.body, { ctrlKey: true }).defaultPrevented).toBe(false)
  expect(press('c', document.body, { ctrlKey: true }).defaultPrevented).toBe(false)
  expect(replacement.onDelete).toHaveBeenCalledOnce()
  expect(replacement.undo).toHaveBeenCalledOnce()
  expect(replacement.handleCopy).toHaveBeenCalledOnce()
})

it('stops consuming keyboard events after unmount', () => {
  const { actions, unmount } = register()
  expect(press('Delete').defaultPrevented).toBe(true)
  expect(actions.onDelete).toHaveBeenCalledOnce()
  unmount()
  expect(press('Delete').defaultPrevented).toBe(false)
  expect(press('z', document.body, { ctrlKey: true }).defaultPrevented).toBe(false)
  expect(actions.onDelete).toHaveBeenCalledOnce()
  expect(actions.undo).not.toHaveBeenCalled()
})

it('uses the supplied keys instead of interpreting labels or retaining old copy keys', () => {
  const { actions, render } = register()
  render(
    createElement(Harness, {
      ...actions,
      isEditing: false,
      clipboardCommands: {
        ...createClipboardCommands({
          nodes: [],
          request: createEditorGuard().request,
          ...actions,
        }),
        copy: {
          ...canvasShortcuts.copy,
          id: 'edit.copy',
          icon: 'copy',
          enabled: true,
          keys: [{ key: 'K', primary: true }],
          run: actions.handleCopy,
        },
      },
    }),
  )
  expect(press('c', document.body, { ctrlKey: true }).defaultPrevented).toBe(false)
  expect(actions.handleCopy).not.toHaveBeenCalled()
  expect(press('k', document.body, { metaKey: true }).defaultPrevented).toBe(true)
  expect(actions.handleCopy).toHaveBeenCalledOnce()
})

it('retains plain-key consumption and the existing permissive modifier combinations', () => {
  const { actions } = register()
  expect(press('Escape').defaultPrevented).toBe(false)
  expect(actions.handleClearSelection).toHaveBeenCalledOnce()
  for (const key of ['Delete', 'Backspace'])
    expect(press(key, document.body, { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true)
  expect(actions.onDelete).toHaveBeenCalledTimes(2)
  expect(press('c').defaultPrevented).toBe(false)
  expect(
    press('C', document.body, { metaKey: true, shiftKey: true, altKey: true }).defaultPrevented,
  ).toBe(true)
  expect(actions.handleCopy).toHaveBeenCalledOnce()
})

it('consumes unavailable history keys without running their actions or browser history', () => {
  const actions = callbacks()
  mount(createElement(Harness, { ...actions, isEditing: false, canUndo: false, canRedo: false }))
  expect(press('z', document.body, { ctrlKey: true }).defaultPrevented).toBe(true)
  expect(press('Z', document.body, { metaKey: true, shiftKey: true }).defaultPrevented).toBe(true)
  expect(press('y', document.body, { ctrlKey: true, altKey: true }).defaultPrevented).toBe(true)
  expect(actions.undo).not.toHaveBeenCalled()
  expect(actions.redo).not.toHaveBeenCalled()
})

it('takes Delete keys and availability from the current bound command', () => {
  const { actions, render } = register()
  const deleteCommand: Params['deleteCommand'] = {
    ...canvasShortcuts.delete,
    id: 'edit.delete',
    icon: 'trash',
    keys: [{ key: 'F8' }],
    enabled: false,
    run: actions.onDelete,
  }
  render(createElement(Harness, { ...actions, isEditing: false, deleteCommand }))
  expect(press('Delete').defaultPrevented).toBe(false)
  expect(press('F8').defaultPrevented).toBe(true)
  expect(actions.onDelete).not.toHaveBeenCalled()
  render(
    createElement(Harness, {
      ...actions,
      isEditing: false,
      deleteCommand: { ...deleteCommand, enabled: true },
    }),
  )
  expect(press('F8').defaultPrevented).toBe(true)
  expect(actions.onDelete).toHaveBeenCalledOnce()
})

it('takes selection keys and availability from the current bindings while leaving Escape unconsumed', () => {
  const { actions, render } = register()
  const commands = createSelectCommands({
    nodes: [],
    edges: [],
    request: createEditorGuard().request,
    ...actions,
    /** Stub the fixture's invert-selection action. */
    handleInvertSelection: () => {},
    /** Stub the fixture's network trace action. */
    onTraceSelection: () => {},
    includeGlobalBus: false,
    /** Stub the fixture's global bus trace setting. */
    onToggleGlobalBus: () => {},
  })
  const selectCommands: Params['selectCommands'] = {
    ...commands,
    selectAll: { ...commands.selectAll, keys: [{ key: 'K', primary: true }] },
    clearSelection: { ...commands.clearSelection, keys: [{ key: 'F7' }] },
  }
  render(createElement(Harness, { ...actions, isEditing: false, selectCommands }))
  expect(press('a', document.body, { ctrlKey: true }).defaultPrevented).toBe(false)
  expect(press('k', document.body, { ctrlKey: true }).defaultPrevented).toBe(true)
  expect(press('F7').defaultPrevented).toBe(false)
  expect(actions.handleSelectAll).not.toHaveBeenCalled()
  expect(actions.handleClearSelection).not.toHaveBeenCalled()
  render(
    createElement(Harness, {
      ...actions,
      isEditing: false,
      selectCommands: {
        ...selectCommands,
        selectAll: { ...selectCommands.selectAll, enabled: true },
        clearSelection: { ...selectCommands.clearSelection, enabled: true },
      },
    }),
  )
  press('k', document.body, { metaKey: true })
  expect(press('F7').defaultPrevented).toBe(false)
  expect(actions.handleSelectAll).toHaveBeenCalledOnce()
  expect(actions.handleClearSelection).toHaveBeenCalledOnce()
})
