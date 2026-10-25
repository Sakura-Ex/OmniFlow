import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useKeyboardShortcuts as registerKeyboardShortcuts } from './useKeyboardShortcuts'

const lifecycle = vi.hoisted(() => ({ cleanups: [] as (() => void)[] }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useEffect: (effect: () => (() => void)) => { lifecycle.cleanups.push(effect()) },
}))

/** Minimal element ancestry used by keyboard event tests. */
class ElementStub {
  inDialog = false
  isContentEditable = false
  /** Resolve the open dialog ancestor represented by this test element.
   * @param selector - Requested ancestor selector.
   * @returns The matching ancestor or null.
   */
  closest(selector: string) { return selector === 'dialog[open]' && this.inDialog ? this : null }
}
/** Input identity for native text editing. */
class InputStub extends ElementStub {}
/** Multiline input identity for native text editing. */
class TextAreaStub extends ElementStub {}
/** Selection identity for native keyboard interaction. */
class SelectStub extends ElementStub {}
const events = new Map<string, (event: unknown) => void>()
let modalOpen = false

beforeEach(() => {
  modalOpen = false
  events.clear()
  vi.stubGlobal('Element', ElementStub)
  vi.stubGlobal('HTMLElement', ElementStub)
  vi.stubGlobal('HTMLInputElement', InputStub)
  vi.stubGlobal('HTMLTextAreaElement', TextAreaStub)
  vi.stubGlobal('HTMLSelectElement', SelectStub)
  vi.stubGlobal('document', { querySelector: (selector: string) => selector === 'dialog:modal' && modalOpen ? {} : null })
  vi.stubGlobal('window', {
    addEventListener: (name: string, listener: (event: unknown) => void) => events.set(name, listener),
    removeEventListener: (name: string) => events.delete(name),
  })
})
afterEach(() => {
  lifecycle.cleanups.splice(0).forEach(cleanup => cleanup())
  vi.unstubAllGlobals()
})

/** Register the hook listener with observable canvas actions.
 * @param isEditing - Explicit editor guard.
 * @returns Canvas action spies.
 */
function mount(isEditing = false) {
  const callbacks = {
    takeSnapshot: vi.fn(), undo: vi.fn(), redo: vi.fn(), handleSelectAll: vi.fn(),
    handleClearSelection: vi.fn(), handleCopy: vi.fn(async () => {}), handleCut: vi.fn(async () => {}),
    handlePaste: vi.fn(async () => {}), handleDuplicate: vi.fn(), onDelete: vi.fn(),
  }
  registerKeyboardShortcuts({ ...callbacks, isEditing })
  return callbacks
}

/** Dispatch a keyboard event to the registered window listener.
 * @param key - Key name.
 * @param target - Focused event target.
 * @param ctrlKey - Whether Control is held.
 * @returns Event containing its default-prevention spy.
 */
function press(key: string, target: unknown = new ElementStub(), ctrlKey = false) {
  const event = { key, target, ctrlKey, preventDefault: vi.fn() }
  events.get('keydown')!(event)
  return event
}

it('leaves dialog keys available without modifying the underlying canvas', () => {
  const callbacks = mount()
  const buttonOrSummary = new ElementStub()
  buttonOrSummary.inDialog = true
  for (const [key, ctrl] of [['Delete', false], ['z', true], ['Escape', false]] as const) {
    expect(press(key, buttonOrSummary, ctrl).preventDefault).not.toHaveBeenCalled()
  }
  for (const callback of Object.values(callbacks)) expect(callback).not.toHaveBeenCalled()
})

it('blocks canvas actions while a modal is open even when the event target is outside it', () => {
  const callbacks = mount()
  modalOpen = true
  press('Delete')
  press('z', null, true)
  expect(callbacks.onDelete).not.toHaveBeenCalled()
  expect(callbacks.undo).not.toHaveBeenCalled()
  modalOpen = false
  expect(press('Delete').preventDefault).toHaveBeenCalledOnce()
  expect(press('z', undefined, true).preventDefault).toHaveBeenCalledOnce()
  expect(callbacks.onDelete).toHaveBeenCalledOnce()
  expect(callbacks.undo).toHaveBeenCalledOnce()
})

it('preserves input editing and the explicit editing guard', () => {
  const callbacks = mount()
  const editable = new ElementStub()
  editable.isContentEditable = true
  for (const target of [new InputStub(), new TextAreaStub(), new SelectStub(), editable]) {
    press('Delete', target)
    press('z', target, true)
  }
  expect(callbacks.onDelete).not.toHaveBeenCalled()
  expect(callbacks.undo).not.toHaveBeenCalled()
  const guarded = mount(true)
  press('Delete')
  expect(guarded.onDelete).not.toHaveBeenCalled()
})
