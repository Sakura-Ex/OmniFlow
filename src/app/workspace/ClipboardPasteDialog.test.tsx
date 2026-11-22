// @vitest-environment jsdom
import { act, StrictMode, useLayoutEffect, useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  mount,
  click,
  button,
  change,
  eventually,
  required,
  modal,
} from '../../../tests/helpers/reactDom'
import { fixtureValue } from '../../../fixtures/assertions'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useUndoRedo } from '@/features/canvas/hooks/useUndoRedo'
import { useClipboard, type ClipboardPasteReview } from '@/features/file-io/hooks/useClipboard'
import { planClipboardPaste } from '@/features/file-io/clipboardPastePlan'
import { captureDocument } from '@/features/file-io/captureDocument'
import { createBlankDocument } from '@/features/file-io/createBlankDocument'
import { encodeCanvasDocument } from '@/features/file-io/canvasDocument'
import { setLocale } from '@/common/i18n'
import { runAuthorizedDocumentOperation } from '../document/authorizedDocumentOperation'
import { ClipboardPasteDialog } from './ClipboardPasteDialog'
import { DraftLeaveDialog } from './DraftLeaveDialog'
import { useEditorGuard } from './useEditorGuard'

const initial = {
  canvas: useCanvasStore.getState(),
  recipes: useRecipeStore.getState(),
  settings: useSettingsStore.getState(),
  registry: useGlobalResourceTable.getState(),
}
let commands: ReturnType<typeof useClipboard>,
  guard: ReturnType<typeof useEditorGuard>,
  completion: Promise<void>
let identity: object,
  failWrite = false
let commitDraft: (action: () => void) => void
const readText = vi.fn<() => Promise<string>>()
const writeText = vi.fn<(text: string) => Promise<void>>()

/** Build a real compact clipboard input with a shared derived-unit meaning.
 * @returns Independent source inputs.
 */
function sourceDocument() {
  const source = structuredClone(createBlankDocument())
  source.environment.definitions = [
    ...source.environment.definitions,
    { id: 'cargo', symbol: 'cargo', scale: 2 },
    { id: 'bundle', symbol: 'bundle', derived: [{ baseUnitId: 'cargo', exponent: 1 }] },
  ]
  source.ui.nodes = [
    {
      id: 'incoming',
      type: 'sourceNode',
      position: { x: 0, y: 0 },
      data: {
        mode: 'limit',
        ports: [
          {
            portId: 'p',
            category: 'item',
            id: 'ore',
            amount: 7,
            time_base: 'rate_per_tick',
            unit: [{ baseUnitId: 'bundle', exponent: 1 }],
          },
        ],
      },
    },
  ]
  return source
}

/** Mount the actual hook, guard, native dialogs and rollback-capable history together.
 * @returns Command controls and current modal views.
 */
function Harness() {
  const canvas = useCanvasStore(),
    currentGuard = useEditorGuard()
  const nodesRef = useRef(canvas.nodes),
    edgesRef = useRef(canvas.edges)
  useLayoutEffect(() => {
    nodesRef.current = canvas.nodes
    edgesRef.current = canvas.edges
  })
  const history = useUndoRedo({ setNodes: canvas.setNodes, setEdges: canvas.setEdges })
  const clipboard = useClipboard({
    nodesRef,
    edgesRef,
    setNodes: canvas.setNodes,
    setEdges: canvas.setEdges,
    /**
     * Run a synchronous edit through the test commit binding.
     * @param action - Synchronous edit or selection action.
     * @returns {void}
     */
    commitEdit: action =>
      history.commitEdit(() => {
        action()
        if (failWrite) throw new Error('insertion failed')
      }),
    /**
     * Delete the current graph selection through fixture history.
     * @returns {void}
     */
    onDeleteSelected: () => history.commitEdit(() => useCanvasStore.getState().deleteSelected()),
    /**
     * Expose the current mocked document identity.
     * @returns Current identity token.
     */
    getDocumentIdentity: () => identity,
    requestDocumentEdit: currentGuard.request,
    /**
     * Run the operation through the test document guard.
     * @param operation - Operation submitted by the fixture.
     * @returns Promise for the committed or cancelled outcome.
     */
    runDocumentOperation: operation =>
      runAuthorizedDocumentOperation(currentGuard.request, {
        ...operation,
        signal: operation.signal
          ? AbortSignal.any([operation.signal, currentGuard.getSignal()])
          : currentGuard.getSignal(),
      }),
  })
  useLayoutEffect(() => {
    commands = clipboard
    guard = currentGuard
    commitDraft = history.commitEdit
  })
  return (
    <>
      <button
        onClick={() => {
          completion = clipboard.handlePaste()
        }}
      >
        Paste command
      </button>
      <button onClick={clipboard.handleDuplicate}>Duplicate</button>
      <button disabled={!history.canUndo} onClick={history.undo}>
        Undo
      </button>
      <button disabled={!history.canRedo} onClick={history.redo}>
        Redo
      </button>
      {clipboard.pasteReview && <ClipboardPasteDialog {...clipboard.pasteReview} />}
      {currentGuard.asking && (
        <DraftLeaveDialog
          saving={currentGuard.saving}
          onSave={currentGuard.save}
          onDiscard={currentGuard.discard}
          onCancel={currentGuard.cancel}
        />
      )}
      {clipboard.pasteNotice && (
        <div role="status">
          {clipboard.pasteNotice.addedUnits.join(',')} /{' '}
          {clipboard.pasteNotice.addedPrefixes.join(',')}
          <button onClick={clipboard.dismissPasteNotice}>Dismiss notice</button>
        </div>
      )}
    </>
  )
}

beforeEach(() => {
  identity = {}
  failWrite = false
  setLocale('en')
  const source = sourceDocument()
  useRecipeStore.setState({ recipes: {} })
  useSettingsStore.getState().setEnvironment({
    ...source.environment,
    definitions: source.environment.definitions.map(item =>
      item.id === 'cargo' ? { ...item, scale: 5 } : item,
    ),
  })
  useGlobalResourceTable.getState().restore(source.registry)
  useCanvasStore.getState().resetCanvas()
  useCanvasStore
    .getState()
    .setNodes([{ ...fixtureValue(source.ui.nodes[0]), id: 'existing', selected: true }])
  readText.mockReset().mockResolvedValue(JSON.stringify(encodeCanvasDocument(source)))
  writeText.mockReset().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { readText, writeText } })
  vi.stubGlobal('alert', vi.fn())
})
afterEach(() => {
  act(() => {
    useRecipeStore.setState(initial.recipes, true)
    useSettingsStore.setState(initial.settings, true)
    useGlobalResourceTable.setState(initial.registry, true)
    useCanvasStore.setState(initial.canvas, true)
  })
  setLocale('zh-CN')
  vi.restoreAllMocks()
})

/** Build presentation props with the real planner and current document owners.
 * @returns A pending conflict without replacing clipboard lifecycle logic.
 */
function reviewProps(): ClipboardPasteReview {
  const { categories, overrides, entries } = useGlobalResourceTable.getState()
  return {
    plan: planClipboardPaste(encodeCanvasDocument(sourceDocument()), {
      environment: useSettingsStore.getState().units,
      registry: { categories, overrides, entries },
    }),
    choices: {},
    error: '',
    changed: false,
    onChange: vi.fn(),
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
  }
}

it('focuses the first footer button with preventScroll after opening', () => {
  const focus = vi.spyOn(HTMLElement.prototype, 'focus')
  const view = mount(<ClipboardPasteDialog {...reviewProps()} />)
  const dialog = required<HTMLDialogElement>('dialog')
  const cancel = button('Cancel paste')
  expect(dialog.open).toBe(true)
  expect(modal.show).toHaveBeenCalledExactlyOnceWith(dialog)
  expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
  expect(focus.mock.contexts[0]).toBe(cancel)
  expect(fixtureValue(modal.show.mock.invocationCallOrder[0])).toBeLessThan(
    fixtureValue(focus.mock.invocationCallOrder[0]),
  )
  expect(document.activeElement).toBe(cancel)
  view.unmount()
})

it('retains the current choice control and another editor caret across review prop updates', () => {
  const review = reviewProps()
  /**
   * Build a paste dialog beside a draft input used in focus assertions.
   * @param props - Paste review properties supplied by the test.
   * @returns Fixture fragment with the paste dialog and draft input.
   */
  const render = (props: ClipboardPasteReview) => (
    <>
      <input aria-label="Current draft" defaultValue="retained draft" />
      <ClipboardPasteDialog {...props} />
    </>
  )
  const view = mount(render(review))
  const dialog = required('dialog')
  const select = required<HTMLSelectElement>('dialog select')
  const refocus = vi.spyOn(button('Cancel paste'), 'focus')
  act(() => select.focus())
  const updated = {
    ...review,
    choices: { units: { cargo: 'current' as const } },
    onChange: vi.fn(),
    onCancel: vi.fn(),
    onConfirm: vi.fn(),
  }
  view.render(render(updated))
  expect(required('dialog select')).toBe(select)
  expect(select.value).toBe('current')
  expect(document.activeElement).toBe(select)
  const input = required<HTMLInputElement>('input')
  act(() => {
    input.focus()
    input.setSelectionRange(2, 6)
  })
  view.render(render({ ...updated, changed: true, onCancel: vi.fn() }))
  expect(required('dialog')).toBe(dialog)
  expect(required('input')).toBe(input)
  expect(document.activeElement).toBe(input)
  expect(input.value).toBe('retained draft')
  expect([input.selectionStart, input.selectionEnd]).toEqual([2, 6])
  expect(refocus).not.toHaveBeenCalled()
  expect(modal.show).toHaveBeenCalledOnce()
  expect(modal.close).not.toHaveBeenCalled()
  view.unmount()
})

it('routes repeated native cancel and the footer to the current owner without closing itself', () => {
  const review = reviewProps()
  const view = mount(<ClipboardPasteDialog {...review} />)
  const onCancel = vi.fn()
  view.render(<ClipboardPasteDialog {...review} onCancel={onCancel} />)
  const dialog = required<HTMLDialogElement>('dialog')
  for (let attempt = 0; attempt < 2; attempt++) {
    const event = new Event('cancel', { cancelable: true })
    void act(() => dialog.dispatchEvent(event))
    expect(event.defaultPrevented).toBe(true)
    expect(dialog.open).toBe(true)
  }
  click(button('Cancel paste'))
  expect(onCancel).toHaveBeenCalledTimes(3)
  expect(review.onCancel).not.toHaveBeenCalled()
  expect(review.onConfirm).not.toHaveBeenCalled()
  expect(modal.show).toHaveBeenCalledOnce()
  expect(modal.close).not.toHaveBeenCalled()
  view.unmount()
  expect(onCancel).toHaveBeenCalledTimes(3)
  expect(modal.close).toHaveBeenCalledExactlyOnceWith(dialog)
})

it.each([false, true])(
  'cleans up without owner actions and restores only a connected origin (%s)',
  removed => {
    const origin = document.body.appendChild(document.createElement('button'))
    origin.focus()
    const review = reviewProps()
    const view = mount(<ClipboardPasteDialog {...review} />)
    const dialog = required<HTMLDialogElement>('dialog')
    const focus = vi.spyOn(origin, 'focus')
    if (removed) origin.remove()
    view.unmount()
    expect(dialog.open).toBe(false)
    expect(modal.close).toHaveBeenCalledExactlyOnceWith(dialog)
    expect(review.onCancel).not.toHaveBeenCalled()
    expect(review.onConfirm).not.toHaveBeenCalled()
    expect(review.onChange).not.toHaveBeenCalled()
    if (removed) expect(focus).not.toHaveBeenCalled()
    else {
      expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
      expect(document.activeElement).toBe(origin)
    }
  },
)

/** Open the actual native modal after the external read completes. */
async function openReview() {
  click(button('Paste command'))
  await eventually(() => expect(document.querySelector('#clipboard-paste-title')).not.toBeNull())
}
/** Choose one definition through React's real change event.
 * @param id - Shared identity shown in the legend.
 * @param value - Author decision.
 */
function choose(id: string, value: string) {
  const field = Array.from(document.querySelectorAll('fieldset')).find(item =>
    item.querySelector('legend')?.textContent?.endsWith(`· ${id}`),
  )
  if (!field) throw new Error(`Missing conflict ${id}`)
  const select = field.querySelector('select')
  if (!select) throw new Error('Missing choice')
  change(select, value)
}
/** Confirm and await the entire authorized transaction. */
async function confirmPaste() {
  click(button('Paste'))
  await act(async () => {
    await completion
  })
}

it.each(['current', 'source', 'rename'] as const)(
  'applies %s through the real dialog as one complete undo/redo edit',
  async choice => {
    mount(<Harness />)
    const before = captureDocument()
    await openReview()
    expect(button('Paste').disabled).toBe(true)
    expect(captureDocument()).toEqual(before)
    choose('cargo', choice)
    if (choice === 'source') expect(document.body.textContent).toContain('including existing nodes')
    if (choice === 'rename') expect(document.body.textContent).toContain('bundle:clipboard')
    await confirmPaste()
    const after = captureDocument(),
      units = useSettingsStore.getState().units
    expect(after.ui.nodes).toHaveLength(2)
    expect(units.definitions.find(item => item.id === 'cargo')?.scale).toBe(
      choice === 'source' ? 2 : 5,
    )
    const inserted = fixtureValue(after.ui.nodes.find(node => node.id !== 'existing'))
    expect(inserted.type).toBe('sourceNode')
    if (inserted.type === 'sourceNode')
      expect(inserted.data.ports[0]).toMatchObject({ amount: 7, time_base: 'rate_per_tick' })
    click(button('Undo'))
    expect(captureDocument()).toEqual(before)
    expect(button('Undo').disabled).toBe(true)
    click(button('Redo'))
    expect(captureDocument()).toEqual(after)
    expect(alert).not.toHaveBeenCalled()
  },
)

it('resolves a prefix collision with derived-unit isolation and actual added IDs', async () => {
  const source = sourceDocument()
  source.environment.definitions = source.environment.definitions.map(item =>
    item.id === 'bundle'
      ? { ...item, derived: [{ baseUnitId: 'cargo', prefixId: 'k', exponent: 1 }] }
      : item,
  )
  useSettingsStore.getState().setEnvironment({
    ...source.environment,
    prefixes: source.environment.prefixes.map(item =>
      item.id === 'k' ? { ...item, scale: 2048 } : item,
    ),
  })
  readText.mockResolvedValue(JSON.stringify(encodeCanvasDocument(source)))
  mount(<Harness />)
  await openReview()
  choose('k', 'rename')
  await confirmPaste()
  expect(commands.pasteNotice).toEqual({
    addedUnits: ['bundle:clipboard'],
    addedPrefixes: ['k:clipboard'],
  })
})

it('requires target TPS acceptance while keeping numeric input and target TPS', async () => {
  const source = sourceDocument()
  useSettingsStore.getState().setEnvironment({ ...source.environment, ticksPerSecond: 40 })
  mount(<Harness />)
  await openReview()
  expect(document.querySelector('select')).toBeNull()
  expect(button('Paste').disabled).toBe(true)
  click(required<HTMLInputElement>('dialog input[type="checkbox"]'))
  await confirmPaste()
  expect(useSettingsStore.getState().units.ticksPerSecond).toBe(40)
  const node = fixtureValue(useCanvasStore.getState().nodes.find(item => item.id !== 'existing'))
  if (node.type !== 'sourceNode') throw new Error('Expected source')
  expect(node.data.ports?.[0]).toMatchObject({ amount: 7, time_base: 'rate_per_tick' })
  expect(alert).not.toHaveBeenCalled()
})

it('auto-adds missing closure without a modal and allows dismissing the nonblocking notice', async () => {
  useSettingsStore.getState().setEnvironment(createBlankDocument().environment)
  mount(<Harness />)
  click(button('Paste command'))
  await act(async () => {
    await completion
  })
  expect(modal.show).not.toHaveBeenCalled()
  expect(commands.pasteNotice?.addedUnits).toEqual(['cargo', 'bundle'])
  click(button('Dismiss notice'))
  expect(commands.pasteNotice).toBeNull()
  click(button('Undo'))
  expect(useSettingsStore.getState().units.definitions.some(item => item.id === 'cargo')).toBe(
    false,
  )
})

it('pastes silently with equal dependencies despite unrelated source differences', async () => {
  const source = sourceDocument()
  useSettingsStore.getState().setEnvironment(source.environment)
  source.environment.definitions = [
    ...source.environment.definitions,
    { id: 'unused', symbol: 'unused' },
  ]
  source.registry.entries['item:unused'] = { fullId: 'item:unused', displayName: 'Unused' }
  readText.mockResolvedValue(JSON.stringify(encodeCanvasDocument(source)))
  mount(<Harness />)
  click(button('Paste command'))
  await act(async () => {
    await completion
  })
  expect(modal.show).not.toHaveBeenCalled()
  expect(commands.pasteNotice).toBeNull()
  expect(useGlobalResourceTable.getState().entries['item:unused']).toBeUndefined()
})

it('refreshes only relevant decisions and retains unrelated registry edits, moves, selection and calculation display', async () => {
  mount(<Harness />)
  await openReview()
  choose('cargo', 'rename')
  act(() => {
    useGlobalResourceTable.getState().ensureEntry('item:new')
    useCanvasStore
      .getState()
      .setNodes(
        useCanvasStore
          .getState()
          .nodes.map(node => ({ ...node, selected: false, position: { x: 90, y: 80 } })),
      )
    useCanvasStore.setState({ calculationMessage: 'display changed' })
  })
  expect(required<HTMLSelectElement>('dialog select').value).toBe('rename')
  expect(document.body.textContent).not.toContain('Relevant unit settings changed')
  act(() =>
    useSettingsStore.getState().setEnvironment({
      ...useSettingsStore.getState().units,
      definitions: useSettingsStore
        .getState()
        .units.definitions.map(item => (item.id === 'cargo' ? { ...item, scale: 6 } : item)),
    }),
  )
  expect(required<HTMLSelectElement>('dialog select').value).toBe('')
  expect(document.body.textContent).toContain('Relevant unit settings changed')
  choose('cargo', 'rename')
  await confirmPaste()
  expect(useGlobalResourceTable.getState().entries['item:new']).toBeDefined()
  expect(useCanvasStore.getState().nodes.find(node => node.id === 'existing')?.position).toEqual({
    x: 90,
    y: 80,
  })
})

it.each(['button', 'escape', 'replacement', 'unmount', 'reset'] as const)(
  'settles %s cancellation without mutation, history or an error',
  async mode => {
    const view = mount(
        <StrictMode>
          <Harness />
        </StrictMode>,
      ),
      before = captureDocument()
    const trigger = button('Paste command')
    act(() => trigger.focus())
    await openReview()
    act(() => {
      if (mode === 'button') button('Cancel paste').click()
      if (mode === 'escape')
        required('dialog').dispatchEvent(new Event('cancel', { cancelable: true }))
      if (mode === 'replacement') {
        identity = {}
        view.render(
          <StrictMode>
            <Harness />
          </StrictMode>,
        )
      }
      if (mode === 'unmount') view.unmount()
      if (mode === 'reset') guard.reset()
    })
    await act(async () => {
      await completion
    })
    expect(captureDocument()).toEqual(before)
    expect(alert).not.toHaveBeenCalled()
    if (mode !== 'unmount') expect(button('Undo').disabled).toBe(true)
    if (mode === 'button' || mode === 'escape') expect(document.activeElement).toBe(trigger)
  },
)

it('supersedes an older review and retains its first successful paste offset', async () => {
  mount(<Harness />)
  await openReview()
  const old = completion
  click(button('Paste command'))
  await act(async () => {
    await old
  })
  await eventually(() => expect(document.querySelector('dialog select')).not.toBeNull())
  choose('cargo', 'current')
  await confirmPaste()
  expect(useCanvasStore.getState().nodes).toHaveLength(2)
  expect(useCanvasStore.getState().nodes[1]?.position).toEqual({ x: 30, y: 30 })
})

it('reenters draft authorization after confirmation and refreshes meaning after the draft saves', async () => {
  mount(<Harness />)
  await openReview()
  choose('cargo', 'current')
  const draft = {
    dirty: true,
    /** Clear the fixture draft before the guard runs the pending action. */
    discard: () => {
      draft.dirty = false
    },
    /**
     * Exercise the configured draft-save outcome in the guard.
     * @returns Whether the fixture accepts the draft save.
     */
    save: () => {
      draft.dirty = false
      commitDraft(() => useSettingsStore.getState().setTps(40))
      return true
    },
  }
  act(() => guard.register(draft))
  click(button('Paste'))
  await eventually(() => expect(guard.asking).toBe(true))
  expect(useCanvasStore.getState().nodes).toHaveLength(1)
  await act(async () => {
    await guard.save()
  })
  await eventually(() =>
    expect(document.querySelector('dialog input[type="checkbox"]')).not.toBeNull(),
  )
  click(required<HTMLInputElement>('dialog input[type="checkbox"]'))
  click(button('Cancel paste'))
  await act(async () => {
    await completion
  })
  expect(useSettingsStore.getState().units.ticksPerSecond).toBe(40)
  expect(useCanvasStore.getState().nodes).toHaveLength(1)
  expect(button('Undo').disabled).toBe(false)
  expect(alert).not.toHaveBeenCalled()
  click(button('Undo'))
  expect(useSettingsStore.getState().units.ticksPerSecond).toBe(20)
  expect(button('Undo').disabled).toBe(true)
})

it.each(['cancel', 'invalid', 'throw', 'busy'] as const)(
  'settles draft %s without opening the paste review or writing',
  async mode => {
    mount(<Harness />)
    const before = captureDocument()
    act(() => {
      guard.register({
        dirty: true,
        /** Provide a discard callback for a draft with no cleanup effects. */
        discard: () => {},
        /**
         * Exercise the configured draft-save outcome in the guard.
         * @returns Whether the fixture accepts the draft save.
         */
        save: () => {
          if (mode === 'throw') throw new Error('invalid save')
          return false
        },
      })
      if (mode === 'busy') guard.request(() => {})
    })
    click(button('Paste command'))
    await eventually(() => expect(guard.asking).toBe(true))
    await act(async () => {
      if (mode === 'cancel') guard.cancel()
      else if (mode !== 'busy') await guard.save()
      await completion
    })
    expect(document.querySelector('#clipboard-paste-title')).toBeNull()
    expect(captureDocument()).toEqual(before)
    expect(alert).not.toHaveBeenCalled()
    if (mode === 'busy') act(() => guard.cancel())
  },
)

it('rolls back environment, registry, graph, groups and network together on a late write failure', async () => {
  const source = sourceDocument()
  source.registry.entries['item:ore'] = { fullId: 'item:ore', displayName: 'Incoming ore' }
  source.ui.groups = [{ id: 'group', name: 'Incoming group', nodeIds: ['incoming'] }]
  readText.mockResolvedValue(JSON.stringify(encodeCanvasDocument(source)))
  mount(<Harness />)
  const before = captureDocument()
  await openReview()
  choose('cargo', 'rename')
  failWrite = true
  await confirmPaste()
  expect(captureDocument()).toEqual(before)
  expect(button('Undo').disabled).toBe(true)
  expect(commands.pasteNotice).toBeNull()
  expect(alert).toHaveBeenCalledWith('insertion failed')
  failWrite = false
  await openReview()
  choose('cargo', 'rename')
  await confirmPaste()
  expect(useCanvasStore.getState().nodes[1]?.position).toEqual({ x: 30, y: 30 })
})

it('duplicates in the same environment silently and retains the ordinary copy fallback', async () => {
  mount(<Harness />)
  const before = captureDocument()
  click(button('Duplicate'))
  expect(useCanvasStore.getState().nodes).toHaveLength(2)
  expect(modal.show).not.toHaveBeenCalled()
  click(button('Undo'))
  expect(captureDocument()).toEqual(before)
  await act(async () => {
    await commands.handleCopy()
  })
  readText.mockRejectedValue(new Error('denied'))
  click(button('Paste command'))
  await act(async () => {
    await completion
  })
  expect(useCanvasStore.getState().nodes).toHaveLength(2)
  expect(modal.show).not.toHaveBeenCalled()
})

it.each(['en', 'zh-CN'] as const)(
  'compares meaningful definition fields in %s without exposing DTO JSON',
  async locale => {
    const source = sourceDocument()
    source.environment.definitions = source.environment.definitions.map(item =>
      item.id === 'bundle'
        ? {
            ...item,
            symbol: 'rate',
            nativeRate: true,
            derived: [
              { baseUnitId: 'g', prefixId: 'k', exponent: 2 },
              { baseUnitId: 's', exponent: -1 },
            ],
          }
        : item,
    )
    readText.mockResolvedValue(JSON.stringify(encodeCanvasDocument(source)))
    setLocale(locale)
    mount(<Harness />)
    await openReview()
    const text = required('dialog').textContent
    for (const label of locale === 'en'
      ? ['Symbol', 'Multiplier', 'Derived expression', 'Offset', 'Includes time denominator']
      : ['符号', '倍率', '派生表达式', '偏移', '内含时间分母'])
      expect(text).toContain(label)
    expect(text).toContain('kg^2 · s^-1')
    expect(text).not.toContain('"baseUnitId"')
    expect(text).not.toContain('"nativeRate"')
    act(() => commands.pasteReview?.onCancel())
    await act(async () => {
      await completion
    })
  },
)

it('refreshes automatic rename identities when the target claims a suggested ID', async () => {
  mount(<Harness />)
  await openReview()
  choose('cargo', 'rename')
  act(() =>
    useSettingsStore.getState().setEnvironment({
      ...useSettingsStore.getState().units,
      definitions: [
        ...useSettingsStore.getState().units.definitions,
        { id: 'cargo:clipboard', symbol: 'taken' },
      ],
    }),
  )
  expect(required<HTMLSelectElement>('dialog select').value).toBe('rename')
  expect(document.body.textContent).toContain('cargo:clipboard:2')
  expect(document.body.textContent).toContain('Relevant unit settings changed')
  await confirmPaste()
  expect(
    useSettingsStore.getState().units.definitions.find(item => item.id === 'cargo:clipboard')
      ?.symbol,
  ).toBe('taken')
  expect(commands.pasteNotice?.addedUnits).toContain('cargo:clipboard:2')
})

it('reuses confirmed choices after an unrelated draft save and commits without reopening the review', async () => {
  mount(<Harness />)
  await openReview()
  choose('cargo', 'current')
  const draft = {
    dirty: true,
    /** Clear the fixture draft before the guard runs the pending action. */
    discard: () => {
      draft.dirty = false
    },
    /**
     * Exercise the configured draft-save outcome in the guard.
     * @returns Whether the fixture accepts the draft save.
     */
    save: () => {
      draft.dirty = false
      commitDraft(() =>
        useCanvasStore
          .getState()
          .setNodes(
            useCanvasStore.getState().nodes.map(node => ({ ...node, position: { x: 50, y: 40 } })),
          ),
      )
      return true
    },
  }
  act(() => guard.register(draft))
  click(button('Paste'))
  await eventually(() => expect(guard.asking).toBe(true))
  await act(async () => {
    await guard.save()
    await completion
  })
  expect(document.querySelector('dialog')).toBeNull()
  expect(useCanvasStore.getState().nodes).toHaveLength(2)
  expect(modal.show).toHaveBeenCalledTimes(2)
  click(button('Undo'))
  expect(useCanvasStore.getState().nodes[0]?.position).toEqual({ x: 50, y: 40 })
  click(button('Undo'))
  expect(useCanvasStore.getState().nodes[0]?.position).toEqual({ x: 0, y: 0 })
})
