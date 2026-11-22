// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { button, change, click, mount } from '../../../../tests/helpers/reactDom'
import { compilerFixture } from '../../../../fixtures/compiler/cases'
import { DocumentEditProvider } from '@/common/components/DocumentEditContext'
import { DraftStateContext } from '@/common/components/DraftStateContext'
import { EditorDraftContext, type EditorDraft } from '@/common/components/EditorDraftContext'
import { t } from '@/common/i18n'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { NetworkConfigurationEditor } from './NetworkConfigurationEditor'

const canvas = useCanvasStore.getState()
const recipes = useRecipeStore.getState()
const settings = useSettingsStore.getState()
/**
 * Commit synchronously when the test editor submits an action.
 * @param action - Editor mutation to apply.
 * @returns {void}
 */
const commit = vi.fn((action: () => void) => action())
const close = vi.fn()
const report = vi.fn<(id: string, dirty: boolean) => void>()
const register = vi.fn<(draft: EditorDraft | null) => void>()
let root: ReturnType<typeof mount> | undefined

beforeEach(() => {
  const input = compilerFixture()
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: input.recipes })
  useCanvasStore.setState({
    nodes: input.nodes,
    edges: input.edges,
    networkConfiguration: input.configuration!,
  })
  vi.clearAllMocks()
})
afterEach(() => {
  root?.unmount()
  root = undefined
  act(() => {
    useCanvasStore.setState(canvas, true)
    useRecipeStore.setState(recipes, true)
    useSettingsStore.setState(settings, true)
  })
})

/** Mount the actual editor with synchronous document commits and draft ownership.
 * @param host - Host mode whose Apply/close behavior is under test.
 */
function open(host: 'modal' | 'embedded' | 'sidebar' = 'sidebar') {
  root = mount(
    <DocumentEditProvider value={commit}>
      <DraftStateContext.Provider value={report}>
        <EditorDraftContext.Provider value={register}>
          <NetworkConfigurationEditor
            nodeId="r"
            onClose={close}
            embedded={host === 'embedded'}
            sidebar={host === 'sidebar'}
          />
        </EditorDraftContext.Provider>
      </DraftStateContext.Provider>
    </DocumentEditProvider>,
  )
}

/** Locate the machine field by its visible label rather than CSS structure.
 * @returns The real installed-count input.
 */
function installedInput(): HTMLInputElement {
  const label = Array.from(document.querySelectorAll('label')).find(
    item => item.textContent === t('canvas.planned_installation'),
  )
  const input = label?.querySelector('input')
  if (!input) throw new Error('Installed-count field missing')
  return input
}

it.each(['modal', 'embedded', 'sidebar'] as const)(
  'commits a real draft once and refreshes the %s baseline',
  host => {
    open(host)
    const before = useCanvasStore.getState().networkConfiguration
    change(installedInput(), '3')
    expect(useCanvasStore.getState().networkConfiguration).toBe(before)
    expect(register).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: true }))
    click(button(t('settings.apply')))
    expect(commit).toHaveBeenCalledTimes(1)
    expect(useCanvasStore.getState().networkConfiguration.machines.r?.installed).toBe(3)
    expect(useCanvasStore.getState().networkConfiguration.ports).toEqual(before.ports)
    expect(register).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: false }))
    expect(report).toHaveBeenLastCalledWith(expect.any(String), false)
    expect(close).toHaveBeenCalledTimes(host === 'modal' ? 1 : 0)
    if (host !== 'modal') {
      click(button(t('settings.apply')))
      expect(commit).toHaveBeenCalledTimes(1)
      change(installedInput(), '4')
      click(button(t('settings.apply')))
      expect(commit).toHaveBeenCalledTimes(2)
      expect(useCanvasStore.getState().networkConfiguration.machines.r?.installed).toBe(4)
      expect(document.querySelector('[role="alert"]')).toBeNull()
    }
  },
)

it('merges an authoritative concurrent edit when Apply precedes the next render', () => {
  open()
  change(installedInput(), '3')
  const apply = button(t('settings.apply'))
  const before = useCanvasStore.getState().networkConfiguration
  act(() => {
    useCanvasStore.getState().setNetworkConfiguration({
      ...before,
      machines: { ...before.machines, other: { installed: 7, operatingUpper: null } },
    })
    apply.click()
  })
  expect(commit).toHaveBeenCalledTimes(1)
  expect(useCanvasStore.getState().networkConfiguration.machines).toMatchObject({
    r: { installed: 3 },
    other: { installed: 7 },
  })
  expect(register).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: false }))
  expect(close).not.toHaveBeenCalled()
})

it('rejects a focused conflict before render and reloads a draft that can commit again', () => {
  open()
  change(installedInput(), '3')
  const apply = button(t('settings.apply'))
  const before = useCanvasStore.getState().networkConfiguration
  act(() => {
    useCanvasStore.getState().setNetworkConfiguration({
      ...before,
      machines: { ...before.machines, r: { installed: 7, operatingUpper: null } },
    })
    apply.click()
  })
  expect(commit).not.toHaveBeenCalled()
  expect(useCanvasStore.getState().networkConfiguration.machines.r?.installed).toBe(7)
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(t('workspace.conflict'))
  expect(register).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: true }))
  click(button(t('workspace.reload')))
  expect(register).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: false }))
  change(installedInput(), '8')
  click(button(t('settings.apply')))
  expect(commit).toHaveBeenCalledTimes(1)
  expect(useCanvasStore.getState().networkConfiguration.machines.r?.installed).toBe(8)
  expect(document.querySelector('[role="alert"]')).toBeNull()
})

it('resets without committing and unregisters draft ownership before restoring stores', () => {
  open('embedded')
  const before = useCanvasStore.getState().networkConfiguration
  change(installedInput(), '3')
  click(button(t('settings.reset')))
  expect(commit).not.toHaveBeenCalled()
  expect(useCanvasStore.getState().networkConfiguration).toBe(before)
  expect(register).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: false }))
  change(installedInput(), '4')
  root!.unmount()
  expect(register).toHaveBeenLastCalledWith(null)
  expect(report).toHaveBeenLastCalledWith(expect.any(String), false)
  const registrations = register.mock.calls.length
  act(() => useSettingsStore.getState().setTps(35))
  expect(register).toHaveBeenCalledTimes(registrations)
  expect(commit).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
})
