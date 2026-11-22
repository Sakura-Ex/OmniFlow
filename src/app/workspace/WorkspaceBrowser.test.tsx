// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, type ComponentProps } from 'react'
import {
  button,
  change,
  click,
  eventually,
  key,
  mount,
  required,
} from '../../../tests/helpers/reactDom'
import { fixtureValue } from '../../../fixtures/assertions'
import examplePackage from '../../../fixtures/recipes/basic-library.json?raw'
import { getLocale, setLocale, t } from '@/common/i18n'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { parseRecipePackage } from '@/features/recipe-library/recipePackage'
import {
  previewRecipeImport,
  readRecipeLibrary,
  type InspectedRecipeLibrarySnapshot,
} from '@/features/recipe-library/library'
import { WorkspaceBrowser } from './WorkspaceBrowser'
import styles from './Workspace.module.css'

// Real panes, stores, tabs, translations and instantiation; only library IO is replaced.
vi.mock('@/features/recipe-library/library', async original => ({
  ...(await original<typeof import('@/features/recipe-library/library')>()),
  readRecipeLibrary: vi.fn(),
}))

/** Exercise the same action signatures accepted by application composition. */
type Props = ComponentProps<typeof WorkspaceBrowser>
/** Create independently observable application capabilities for each parent render.
 * @returns Fresh callbacks for testing event-time parent updates.
 */
const actions = () => ({
  onClose: vi.fn<Props['onClose']>(),
  onSelect: vi.fn<Props['onSelect']>(),
  onLocate: vi.fn<Props['onLocate']>(),
  onReturn: vi.fn<Props['onReturn']>(),
  onGroup: vi.fn<Props['onGroup']>(),
  onSelectMany: vi.fn<Props['onSelectMany']>(),
  onLocateMany: vi.fn<Props['onLocateMany']>(),
  onInstantiate: vi.fn<Props['onInstantiate']>().mockResolvedValue(undefined),
  getPosition: vi.fn<Props['getPosition']>().mockReturnValue({ x: 40, y: 80 }),
})
const initial = useCanvasStore.getState()
const locale = getLocale()
/**
 * Find the workspace browser tab for the requested view.
 * @param value - Value chosen for this test case.
 * @returns Tab button for the given view.
 */
const tab = (value: string) => required<HTMLButtonElement>(`#workspace-browser-tab-${value}`)
/**
 * Find the workspace browser panel for the requested view.
 * @param value - Value chosen for this test case.
 * @returns Panel element for the given view.
 */
const panel = (value: string) => required<HTMLDivElement>(`#workspace-browser-panel-${value}`)
/**
 * Find the canvas object search field.
 * @returns Search input for canvas objects.
 */
const objectSearch = () =>
  required<HTMLInputElement>(`[aria-label="${t('workspace.searchObjects')}"]`)
/**
 * Find the recipe library search field.
 * @returns Search input for recipe library entries.
 */
const librarySearch = () =>
  required<HTMLInputElement>('#workspace-browser-panel-recipes input[type="search"]')
/**
 * Find the checkbox on a library recipe card.
 * @returns Selection checkbox in the recipe card.
 */
const recipeChoice = () => required<HTMLInputElement>('label:has(strong) input[type="checkbox"]')
/**
 * Find a button by its accessible label.
 * @param label - Visible or accessible label to match.
 * @returns Button with the requested accessible label.
 */
const labeled = (label: string) => required<HTMLButtonElement>(`button[aria-label="${label}"]`)
/**
 * Wait for the problem browser filter controls to become available.
 * @returns Promise that settles once the browser's controls are enabled.
 */
const idle = () =>
  eventually(() => expect(required<HTMLFieldSetElement>('section > fieldset').disabled).toBe(false))

beforeEach(() => {
  setLocale('en')
  const empty: InspectedRecipeLibrarySnapshot = {
    entries: [],
    heads: [],
    issues: [],
    storage: { entryIds: [], sourceKeys: [] },
  }
  const entries = previewRecipeImport(
    fixtureValue(parseRecipePackage(examplePackage).package),
    [],
    empty,
  ).rows.map(row => row.candidate)
  const heads = entries.map(entry => ({
    key: JSON.stringify([entry.sourceId, entry.recipeId]),
    entryId: entry.id,
  }))
  vi.mocked(readRecipeLibrary)
    .mockReset()
    .mockResolvedValue({
      ...empty,
      entries,
      heads,
      storage: {
        entryIds: entries.map(entry => entry.id),
        sourceKeys: heads.map(head => head.key),
      },
    })
  useCanvasStore.getState().resetCanvas()
  useCanvasStore.getState().setNodes([
    {
      id: 'source',
      type: 'sourceNode',
      position: { x: 0, y: 0 },
      selected: true,
      data: { ports: [] },
    },
  ])
  useCanvasStore.getState().setGroups([{ id: 'group', name: 'Area', nodeIds: ['source'] }])
})
afterEach(() => {
  act(() => {
    useCanvasStore.setState(initial, true)
    setLocale(locale)
  })
})

it('keeps the sidebar structure and manual tab activation with linked accessible panels', async () => {
  const props = { ...actions(), open: true, generation: 0, canReturn: false }
  const view = mount(<WorkspaceBrowser {...props} />)
  await eventually(() => expect(recipeChoice()).toBeDefined())
  const aside = required<HTMLElement>('aside')
  expect(view.host.children).toHaveLength(1)
  expect(view.host.firstElementChild).toBe(aside)
  expect(aside.className).toBe(styles.sidebar)
  expect(aside.getAttribute('aria-label')).toBe(t('workspace.objects'))
  expect(required('[role="tablist"]').getAttribute('aria-orientation')).toBe('horizontal')
  expect(aside.querySelectorAll('[role="tabpanel"]')).toHaveLength(2)
  for (const value of ['production', 'recipes']) {
    expect(panel(value).parentElement).toBe(aside)
    expect(panel(value).className).toBe(styles.browserBody)
    expect(tab(value).getAttribute('aria-controls')).toBe(panel(value).id)
    expect(panel(value).getAttribute('aria-labelledby')).toBe(tab(value).id)
  }
  act(() => tab('production').focus())
  for (const [from, pressed, target] of [
    ['production', 'ArrowRight', 'recipes'],
    ['recipes', 'ArrowLeft', 'production'],
    ['production', 'End', 'recipes'],
    ['recipes', 'Home', 'production'],
  ] as const) {
    key(tab(from), pressed)
    expect(document.activeElement).toBe(tab(target))
    expect(tab(target).tabIndex).toBe(0)
    expect(tab('production').getAttribute('aria-selected')).toBe('true')
    expect(panel('production').hidden).toBe(false)
    expect(panel('recipes').hidden).toBe(true)
  }
  click(tab('recipes'))
  expect(tab('recipes').getAttribute('aria-selected')).toBe('true')
  expect(panel('production').hidden).toBe(true)
  expect(panel('recipes').hidden).toBe(false)
})

it('retains tab and library state across hiding and generation changes, resetting only object filters', async () => {
  const props = { ...actions(), open: true, generation: 0, canReturn: false }
  const view = mount(<WorkspaceBrowser {...props} />)
  await eventually(() => expect(recipeChoice()).toBeDefined())
  const search = objectSearch()
  change(search, 'source')
  click(tab('recipes'))
  const library = librarySearch()
  change(library, '矿石')
  const choice = recipeChoice()
  click(choice)
  const text = required<HTMLTextAreaElement>('textarea[rows="7"]')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      text,
      'draft',
    )
    text.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const before = useCanvasStore.getState()
  view.render(<WorkspaceBrowser {...props} open={false} />)
  expect(required<HTMLElement>('aside').hidden).toBe(true)
  view.render(<WorkspaceBrowser {...props} />)
  expect(required<HTMLElement>('aside').hidden).toBe(false)
  expect(objectSearch()).toBe(search)
  expect(search.value).toBe('source')
  expect(panel('recipes').hidden).toBe(false)
  click(tab('production'))
  click(tab('recipes'))
  view.render(<WorkspaceBrowser {...props} generation={1} />)
  expect(objectSearch()).not.toBe(search)
  expect(objectSearch().value).toBe('')
  expect(panel('recipes').hidden).toBe(false)
  expect(librarySearch()).toBe(library)
  expect(library.value).toBe('矿石')
  expect(recipeChoice()).toBe(choice)
  expect(choice.checked).toBe(true)
  expect(required('textarea[rows="7"]')).toBe(text)
  expect(text.value).toBe('draft')
  expect(readRecipeLibrary).toHaveBeenCalledOnce()
  expect(useCanvasStore.getState()).toBe(before)
})

it('routes current application callbacks through real object controls and group completion', async () => {
  const old = actions()
  const props = { ...old, open: true, generation: 0, canReturn: false }
  const view = mount(<WorkspaceBrowser {...props} />)
  await eventually(() => expect(recipeChoice()).toBeDefined())
  expect(labeled(t('workspace.returnView')).disabled).toBe(true)
  const current = actions()
  view.render(<WorkspaceBrowser {...props} {...current} canReturn />)
  const before = useCanvasStore.getState()
  click(labeled(t('canvas.close')))
  click(required<HTMLButtonElement>('button[aria-pressed]'))
  click(labeled(t('workspace.locateObject', { name: t('workspace.sourceNode') })))
  click(labeled(t('workspace.returnView')))
  click(labeled(t('workspace.locateGroup')))
  click(button(t('workspace.selectMatches', { count: 1 })))
  click(labeled(t('workspace.selectGroup', { count: 1 })))
  expect(current.onClose).toHaveBeenCalledOnce()
  expect(current.onSelect).toHaveBeenCalledExactlyOnceWith('source')
  expect(current.onLocate).toHaveBeenCalledExactlyOnceWith('source')
  expect(current.onReturn).toHaveBeenCalledOnce()
  expect(current.onLocateMany).toHaveBeenCalledExactlyOnceWith(['source'])
  expect(current.onSelectMany.mock.calls).toEqual([[['source']], [['source']]])
  click(button(t('workspace.renameGroup')))
  const name = required<HTMLInputElement>(`[aria-label="${t('workspace.groupName')}"]`)
  await eventually(() => expect(document.activeElement).toBe(name))
  change(name, 'Updated area')
  click(button(t('workspace.saveGroupName')))
  expect(current.onGroup).toHaveBeenCalledExactlyOnceWith(
    { kind: 'rename', groupId: 'group', name: 'Updated area' },
    expect.any(Function),
  )
  expect(name.value).toBe('Updated area')
  act(() => fixtureValue(current.onGroup.mock.calls[0]?.[1])())
  expect(name.value).toBe('')
  expect(useCanvasStore.getState()).toBe(before)
  for (const action of Object.values(old)) expect(action).not.toHaveBeenCalled()
})

it('uses current viewport and insertion callbacks for a real reviewed library plan', async () => {
  const old = actions()
  const props = { ...old, open: true, generation: 0, canReturn: false }
  const view = mount(<WorkspaceBrowser {...props} />)
  await eventually(() => expect(recipeChoice()).toBeDefined())
  click(tab('recipes'))
  click(recipeChoice())
  const current = actions()
  current.getPosition.mockReturnValue({ x: 1000, y: 600 })
  view.render(<WorkspaceBrowser {...props} {...current} />)
  click(button(t('library.previewNodes')))
  await eventually(() => expect(button(t('library.addNodes'))).toBeDefined())
  await idle()
  const onInstantiate = vi.fn<Props['onInstantiate']>().mockResolvedValue(undefined)
  view.render(<WorkspaceBrowser {...props} {...current} onInstantiate={onInstantiate} />)
  const before = useCanvasStore.getState()
  click(button(t('library.addNodes')))
  await idle()
  const plan = fixtureValue(onInstantiate.mock.calls[0]?.[0])
  expect(plan.nodes).toHaveLength(1)
  expect(plan.nodes[0]?.position).toEqual({ x: 1000, y: 600 })
  expect(current.getPosition).toHaveBeenCalledOnce()
  expect(onInstantiate).toHaveBeenCalledOnce()
  expect(old.getPosition).not.toHaveBeenCalled()
  expect(old.onInstantiate).not.toHaveBeenCalled()
  expect(current.onInstantiate).not.toHaveBeenCalled()
  expect(useCanvasStore.getState()).toBe(before)
})
