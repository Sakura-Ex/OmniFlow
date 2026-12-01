// @vitest-environment jsdom
import { act, type ComponentProps, useLayoutEffect, useRef, useState } from 'react'
import type { ReactFlowInstance } from 'reactflow'
import { afterEach, beforeEach, expect, expectTypeOf, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import {
  button,
  change,
  click,
  eventually,
  key,
  modal,
  mount,
  required,
} from '../../../tests/helpers/reactDom'
import { setLocale, t, type UiTranslationKey } from '@/common/i18n'
import type { RecipeNodeData } from '@/common/types/recipe'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { RecipeEditorSurface } from '@/features/recipe/components/RecipeEditorSurface'
import { DraftLeaveDialog } from './DraftLeaveDialog'
import { WorkspaceProperties } from './WorkspaceProperties'
import { useEditorGuard } from './useEditorGuard'
import { useWorkspace } from './useWorkspace'
import { useWorkspacePreferences } from './workspacePreferences'

const data: RecipeNodeData = {
  recipe_id: 'surface-test',
  machine_name: 'Original machine',
  system: 'vanilla',
  metadata: {},
  recipe_type_id: 'custom_generic',
  duration_seconds: 1,
  base_duration_seconds: 1,
  inputs: [],
  outputs: [],
  base_inputs: [{ id: 'ore', category: 'item', amount: 2, _uid: 'ore' }],
  base_outputs: [{ id: 'ingot', category: 'item', amount: 1, _uid: 'ingot' }],
  active_modifiers: [],
}
const recipe = { id: 'recipe', data, sessionId: 1 }
const initialCanvas = useCanvasStore.getState()
const initialRecipes = useRecipeStore.getState()
const initialPanels = useWorkspacePreferences.getState()
let guard: ReturnType<typeof useEditorGuard>
const activate = vi.fn()
const save = vi.fn<ComponentProps<typeof RecipeEditorSurface>['onSave']>()

beforeEach(() => {
  setLocale('en')
  activate.mockReset()
  save.mockReset().mockReturnValue({ ok: true })
  useRecipeStore.setState({ recipes: {} })
  useCanvasStore.setState({
    nodes: [{ id: recipe.id, type: 'recipeNode', data, position: { x: 0, y: 0 } }],
    edges: [],
  })
  useWorkspacePreferences.setState({ objects: true, properties: false })
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
})
afterEach(() => {
  vi.restoreAllMocks()
  act(() => {
    useCanvasStore.setState(initialCanvas, true)
    useRecipeStore.setState(initialRecipes, true)
    useWorkspacePreferences.setState(initialPanels, true)
  })
  setLocale('zh-CN')
})

/** Compose the actual presentation and navigation owners around the real RHF editor.
 * @returns Workspace properties and their guarded leave dialog.
 */
function Harness() {
  const current = useEditorGuard()
  const nodes = useCanvasStore(state => state.nodes)
  const edges = useCanvasStore(state => state.edges)
  const flow = useRef<ReactFlowInstance | null>(null)
  const [editing, setEditing] = useState(false)
  const workspace = useWorkspace({
    nodes,
    edges,
    flow,
    request: current.request,
    /**
     * Forward the activation and mark the recipe editor active when selected.
     * @param id - Identifier of the targeted fixture record or node.
     * @param section - Workspace editor section requested by the action.
     */
    activate: (id, section) => {
      activate(id, section)
      setEditing(id === recipe.id && section === 'recipe')
    },
  })
  useLayoutEffect(() => {
    guard = current
  })
  return (
    <>
      <button data-open onClick={() => workspace.openProperties(recipe.id, 'recipe', 'window')}>
        Open recipe
      </button>
      <WorkspaceProperties
        workspace={workspace}
        nodes={nodes}
        edges={edges}
        recipe={editing ? recipe : null}
        endpoint={null}
        onSaveRecipe={save}
        onSaveEndpoint={() => {}}
        registerDraft={current.register}
        error={null}
        getDocumentIdentity={() => recipe}
        requestEdit={current.request}
      />
      {current.asking && (
        <DraftLeaveDialog
          saving={current.saving}
          onSave={current.save}
          onDiscard={current.discard}
          onCancel={current.cancel}
        />
      )}
    </>
  )
}

/** Locate a real input through its visible setting label.
 * @param label - Translation key of the owning label.
 * @returns The mounted input.
 */
function field(label: UiTranslationKey): HTMLInputElement {
  const found = Array.from(document.querySelectorAll('label'))
    .find(item => item.querySelector('span')?.textContent === t(label))
    ?.querySelector('input')
  if (!found) throw new Error(`Missing field: ${label}`)
  return found
}
/**
 * Find the floating recipe editor dialog.
 * @returns Active floating editor dialog.
 */
const surface = () => required<HTMLDialogElement>('dialog[role]')
/**
 * Find the native dialog asking whether to leave a dirty draft.
 * @returns Draft leave confirmation dialog.
 */
const leave = () => required<HTMLDialogElement>('dialog[aria-labelledby="workspace-leave-title"]')
/**
 * Open the floating recipe editor through its accessible launcher.
 * @returns {void}
 */
const float = () => click(required(`button[aria-label="${t('workspace.openRecipeWindow')}"]`))
/** Dispatch native cancel separately from keydown; jsdom has no Escape default action.
 * @param dialog - Dialog receiving the cancellable event.
 */
function cancel(dialog: HTMLDialogElement) {
  const event = new Event('cancel', { cancelable: true })
  act(() => {
    dialog.dispatchEvent(event)
  })
  expect(event.defaultPrevented).toBe(true)
}
/** Open through the real workspace owner and wait for its initial focus RAF.
 * @returns Mounted workspace and its external opening trigger.
 */
async function openEditor() {
  const view = mount(<Harness />)
  const trigger = required<HTMLButtonElement>('[data-open]')
  act(() => trigger.focus())
  click(trigger)
  const initial = required('input:not([disabled]):not([type="hidden"]):not([role="combobox"])')
  await eventually(() => expect(document.activeElement).toBe(initial))
  act(() => field('canvas.machine_name').focus())
  return { ...view, trigger }
}

it('opens the captured edit session even when the live recipe has advanced', async () => {
  useRecipeStore.setState({ recipes: { [recipe.id]: { ...data, machine_name: 'Later revision' } } })
  const view = await openEditor()
  expect(field('canvas.machine_name').value).toBe(data.machine_name)
  expect(guard.hasDraft()).toBe(false)
  view.unmount()
})

it('accepts only synchronous save statuses or undefined from node editors', () => {
  expectTypeOf<ComponentProps<typeof WorkspaceProperties>['onSaveRecipe']>().returns.toEqualTypeOf<
    { ok: boolean } | undefined
  >()
  expectTypeOf<
    ComponentProps<typeof WorkspaceProperties>['onSaveEndpoint']
  >().returns.toEqualTypeOf<{ ok: boolean } | undefined>()
})

it('retains the dialog, editor, RHF fields, caret and draft through float/dock transitions', async () => {
  const { unmount, trigger } = await openEditor()
  const dialog = surface()
  const editor = required('[data-recipe-layout]')
  const name = field('canvas.machine_name')
  const duration = field('canvas.base_duration_s')
  const amounts = Array.from(
    dialog.querySelectorAll<HTMLInputElement>('[data-column="amount"] input'),
  )
  expect(amounts).toHaveLength(2)
  change(name, 'Draft machine')
  change(duration, '3')
  change(fixtureValue(amounts[0]), '4')
  change(fixtureValue(amounts[1]), '5')
  act(() => {
    name.focus()
    name.setSelectionRange(2, 6)
  })
  const originFocus = vi.spyOn(trigger, 'focus')
  for (const dock of [() => cancel(dialog), () => click(button(t('workspace.returnToSidebar')))]) {
    key(name, 'Escape')
    expect(dialog.open).toBe(true)
    expect(guard.asking).toBe(false)
    dock()
    expect(dialog.open).toBe(false)
    expect(dialog.getAttribute('role')).toBe('region')
    expect(dialog.hasAttribute('aria-modal')).toBe(false)
    expect(dialog.getAttribute('aria-label')).toBe(t('editor.editRecipe'))
    expect(required('dialog > header').hasAttribute('hidden')).toBe(true)
    expect(editor.getAttribute('data-recipe-layout')).toBe('sidebar')
    float()
    expect(surface()).toBe(dialog)
    expect(required('[data-recipe-layout]')).toBe(editor)
    expect(field('canvas.machine_name')).toBe(name)
    expect(field('canvas.base_duration_s')).toBe(duration)
    Array.from(dialog.querySelectorAll('[data-column="amount"] input')).forEach((input, index) => {
      expect(input).toBe(amounts[index])
    })
    expect([name.value, duration.value, ...amounts.map(item => item.value)]).toEqual([
      'Draft machine',
      '3',
      '4',
      '5',
    ])
    expect([name.selectionStart, name.selectionEnd]).toEqual([2, 6])
    expect(dialog.open).toBe(true)
    expect(dialog.getAttribute('role')).toBe('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.querySelector('h2')?.id).toBe(dialog.getAttribute('aria-labelledby'))
    expect(required('dialog > header').hasAttribute('hidden')).toBe(false)
    expect(editor.getAttribute('data-recipe-layout')).toBe('window')
    expect(guard.hasDraft()).toBe(true)
  }
  expect(document.querySelector('form')).toBeNull()
  expect(activate).toHaveBeenCalledExactlyOnceWith(recipe.id, 'recipe')
  expect(save).not.toHaveBeenCalled()
  expect(modal.show).toHaveBeenCalledTimes(3)
  expect(modal.close).toHaveBeenCalledTimes(2)
  unmount()
  expect(modal.close).toHaveBeenCalledTimes(3)
  expect(modal.close).toHaveBeenLastCalledWith(dialog)
  expect(originFocus).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
  expect(activate).toHaveBeenCalledOnce()
})

it('uses current dock and save callbacks without reopening or replacing inputs', async () => {
  const dock = vi.fn()
  const nextDock = vi.fn()
  const close = vi.fn()
  const nextSave = vi.fn()
  const outerKey = vi.fn()
  /**
   * Build the floating editor inside a keyboard-event test wrapper.
   * @param onDock - Callback used to assert editor docking.
   * @param onSave - Callback passed to the floating editor.
   * @returns React fixture for keyboard handling around the floating editor.
   */
  const render = (onDock: () => void, onSave: typeof nextSave) => (
    <div onKeyDown={outerKey}>
      <RecipeEditorSurface node={recipe} floating onDock={onDock} onClose={close} onSave={onSave} />
    </div>
  )
  const view = mount(render(dock, vi.fn()))
  const dialog = surface()
  const name = field('canvas.machine_name')
  change(name, 'Latest draft')
  act(() => {
    name.focus()
    name.setSelectionRange(1, 4)
  })
  const focus = vi.spyOn(name, 'focus')
  view.render(render(nextDock, nextSave))
  expect(field('canvas.machine_name')).toBe(name)
  expect([name.selectionStart, name.selectionEnd]).toEqual([1, 4])
  expect(focus).not.toHaveBeenCalled()
  cancel(dialog)
  click(button(t('workspace.returnToSidebar')))
  key(name, 'Escape')
  expect(nextDock).toHaveBeenCalledTimes(2)
  expect(dock).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  expect(outerKey).not.toHaveBeenCalled()
  expect(modal.show).toHaveBeenCalledOnce()
  click(button(t('editor.saveRecipe')))
  await eventually(() =>
    expect(nextSave).toHaveBeenCalledExactlyOnceWith(
      recipe.id,
      expect.objectContaining({ machine_name: 'Latest draft' }),
    ),
  )
})

it.each([
  { outcome: 'success', result: { ok: true } },
  { outcome: 'no status', result: undefined },
])('uses the saved baseline for later discard after $outcome', async ({ result }) => {
  save.mockReturnValue(result)
  await openEditor()
  const dialog = surface()
  const name = field('canvas.machine_name')
  change(name, 'Before docking')
  cancel(dialog)
  float()
  change(name, 'Committed after transition')
  change(field('canvas.base_duration_s'), '7')
  const amount = required<HTMLInputElement>('[data-column="amount"] input')
  change(amount, '9')
  const continued = vi.fn()
  act(() => {
    guard.request(continued)
  })
  click(button(t('workspace.saveContinue')))
  await eventually(() => expect(continued).toHaveBeenCalledOnce())
  expect(save).toHaveBeenCalledExactlyOnceWith(
    recipe.id,
    expect.objectContaining({
      machine_name: 'Committed after transition',
      base_duration_seconds: 7,
      base_inputs: [expect.objectContaining({ id: 'ore', amount: 9 })],
    }),
  )
  expect(guard.hasDraft()).toBe(false)
  expect(surface()).toBe(dialog)
  change(name, 'Discard this later edit')
  change(field('canvas.base_duration_s'), '11')
  change(amount, '13')
  act(() => {
    guard.request(continued)
  })
  click(button(t('workspace.discard')))
  expect(continued).toHaveBeenCalledTimes(2)
  expect(field('canvas.machine_name')).toBe(name)
  expect(name.value).toBe('Committed after transition')
  expect(field('canvas.base_duration_s').value).toBe('7')
  expect(required<HTMLInputElement>('[data-column="amount"] input').value).toBe('9')
  expect(guard.hasDraft()).toBe(false)
  expect(save).toHaveBeenCalledOnce()
})

it.each(['save', 'discard'] as const)(
  'keeps close guarded through cancellation, failed save and %s retry',
  async outcome => {
    const { trigger } = await openEditor()
    const dialog = surface()
    const name = field('canvas.machine_name')
    change(name, 'Retained dirty recipe')
    click(required('dialog > header button[aria-label]'))
    expect(leave().open).toBe(true)
    expect(dialog.open).toBe(true)
    cancel(leave())
    await eventually(() => expect(document.activeElement).toBe(name))
    expect(surface()).toBe(dialog)
    expect(guard.hasDraft()).toBe(true)
    expect(save).not.toHaveBeenCalled()
    expect(activate).toHaveBeenCalledOnce()
    save.mockReturnValueOnce({ ok: false })
    click(button(t('editor.cancel')))
    click(button(t('workspace.saveContinue')))
    await eventually(() => expect(guard.failed).toBe(true))
    await eventually(() => expect(document.activeElement).toBe(name))
    expect(document.querySelector('#workspace-leave-title')).toBeNull()
    expect(surface()).toBe(dialog)
    expect(field('canvas.machine_name')).toBe(name)
    expect(name.value).toBe('Retained dirty recipe')
    expect(guard.hasDraft()).toBe(true)
    expect(activate).toHaveBeenCalledOnce()
    click(required('dialog > header button[aria-label]'))
    click(button(t(outcome === 'save' ? 'workspace.saveContinue' : 'workspace.discard')))
    await eventually(() => expect(document.querySelector('dialog')).toBeNull())
    await eventually(() => expect(document.activeElement).toBe(trigger))
    expect(activate).toHaveBeenLastCalledWith(null, 'boundaries')
    expect(activate).toHaveBeenCalledTimes(2)
    expect(required('[data-workspace-properties]').hasAttribute('hidden')).toBe(true)
    expect(guard.hasDraft()).toBe(false)
    expect(save).toHaveBeenCalledTimes(outcome === 'save' ? 2 : 1)
  },
)
