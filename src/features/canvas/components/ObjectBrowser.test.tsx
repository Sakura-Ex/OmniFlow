// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, type ComponentProps } from 'react'
import {
  button,
  change,
  click,
  eventually,
  mount,
  required,
} from '../../../../tests/helpers/reactDom'
import { useCanvasStore } from '../canvas.store'
import { deriveBrowserObjects } from '../objectBrowser'
import { ObjectBrowser } from './ObjectBrowser'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'

vi.mock('../objectBrowser', { spy: true })

vi.mock('@/common/i18n', () => ({
  /**
   * Expose stable translation keys and interpolation values.
   * @returns A translation stub with predictable labels.
   */
  useTranslation: () => ({
    /**
     * Include interpolation values in visible test labels.
     * @param key - Translation key included as the first part of the label.
     * @param values - Optional interpolation data to append as JSON.
     * @returns A stable label string for control queries.
     */
    t: (key: string, values?: Record<string, unknown>) =>
      key + (values ? JSON.stringify(values) : ''),
  }),
}))

const onGroup = vi.fn<ComponentProps<typeof ObjectBrowser>['onGroup']>()
const onSelectMany = vi.fn<ComponentProps<typeof ObjectBrowser>['onSelectMany']>()
/**
 * Mount the browser with controlled grouping and navigation callbacks.
 * @returns The mounted view for queries and rerenders.
 */
const render = () =>
  mount(
    <ObjectBrowser
      onGroup={onGroup}
      onSelectMany={onSelectMany}
      onLocateMany={vi.fn()}
      onSelect={vi.fn()}
      onLocate={vi.fn()}
      onReturn={vi.fn()}
      canReturn={false}
    />,
  )
/**
 * Locate the group name field.
 * @returns The input that edits the group name.
 */
const groupName = () => required<HTMLInputElement>('[aria-label="workspace.groupName"]')
/**
 * Locate the resource filter.
 * @returns The input that filters graph objects by resource.
 */
const resourceControl = () => required<HTMLInputElement>('[aria-label="workspace.filterResource"]')
/**
 * Change a labeled filter using native control events.
 * @param label - Accessible name of the filter control.
 * @param value - Value to enter or select.
 * @returns {void} Dispatches the control's native change events.
 */
const filter = (label: string, value: string) =>
  change(required<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`), value)
/**
 * Read identities from the currently visible selectable buttons.
 * @returns Object IDs in the current display order.
 */
const visibleIds = () =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')).map(
    control => control.title.split('\n')[1],
  )

/** Find a real portal option by its complete displayed resource identity.
 * @param label - Complete displayed resource identity.
 * @returns Matching portal option.
 */
function resourceOption(label: string) {
  const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
    element => element.textContent === label,
  )
  if (!option) throw new Error(`Resource option not found: ${label}`)
  return option
}

/** Select an exact candidate through the real Combobox event handlers.
 * @param id - Exact resource ID to select.
 */
function resourceFilter(id: string) {
  click(resourceControl())
  click(resourceOption(`Same resource name · ${id}`))
}

/** Resolve the captured application success callback after the submit has committed. */
async function applyGroup() {
  const onApplied = onGroup.mock.calls[0]?.[1]
  if (!onApplied) throw new Error('Expected a group success callback')
  await act(async () => {
    await Promise.resolve()
    onApplied()
  })
}

const initial = {
  canvas: useCanvasStore.getState(),
  recipes: useRecipeStore.getState(),
  registry: useGlobalResourceTable.getState(),
}
beforeEach(() => {
  onGroup.mockReset()
  onSelectMany.mockReset()
  useCanvasStore.getState().resetCanvas()
  useCanvasStore.getState().setNodes([
    {
      id: 'a',
      type: 'sourceNode',
      selected: true,
      position: { x: 0, y: 0 },
      data: { ports: [] },
    },
  ])
  useCanvasStore.getState().setGroups([{ id: 'group', name: 'Original', nodeIds: ['a'] }])
})
afterEach(() => {
  act(() => {
    useCanvasStore.setState(initial.canvas, true)
    useRecipeStore.setState(initial.recipes, true)
    useGlobalResourceTable.setState(initial.registry, true)
  })
})

it('reuses object rows for position-only batches and updates for selection and payload changes', () => {
  vi.mocked(deriveBrowserObjects).mockClear()
  render()
  const canvas = useCanvasStore.getState()
  const row = required<HTMLButtonElement>('button[aria-pressed]')
  for (let x = 1; x <= 30; x++) {
    act(() => canvas.applyNodeChanges([{ id: 'a', type: 'position', position: { x, y: 0 } }]))
  }
  expect(useCanvasStore.getState().nodes[0]?.position.x).toBe(30)
  expect(deriveBrowserObjects).toHaveBeenCalledOnce()
  expect(required('button[aria-pressed]')).toBe(row)
  expect(row.getAttribute('aria-pressed')).toBe('true')

  act(() => canvas.applyNodeChanges([{ id: 'a', type: 'select', selected: false }]))
  expect(row.getAttribute('aria-pressed')).toBe('false')
  act(() =>
    canvas.setNodes(
      useCanvasStore
        .getState()
        .nodes.map(node =>
          node.type === 'sourceNode'
            ? { ...node, data: { ...node.data, label: 'Updated source' } }
            : node,
        ),
    ),
  )
  expect(row.textContent).toContain('Updated source')
})

it('retains an inline create name until the guarded command actually succeeds', async () => {
  render()
  click(required<HTMLElement>('summary'))
  await eventually(() => expect(required<HTMLDetailsElement>('details').open).toBe(true))
  change(groupName(), 'New area')
  const before = useCanvasStore.getState()
  click(button('workspace.createGroup'))
  expect(onGroup).toHaveBeenCalledExactlyOnceWith(
    { kind: 'create', name: 'New area' },
    expect.any(Function),
  )
  expect(groupName().value).toBe('New area')
  expect(useCanvasStore.getState()).toBe(before)
  await applyGroup()
  expect(groupName().value).toBe('')
})

it('preserves the explicit rename target until command success and separately supports UI cancellation', async () => {
  render()
  const before = useCanvasStore.getState()
  click(button('workspace.renameGroup'))
  expect(required<HTMLDetailsElement>('details').open).toBe(true)
  // jsdom verifies React focus mechanics, not browser layout or top-layer behavior.
  expect(document.activeElement).toBe(groupName())
  expect(groupName().value).toBe('Original')
  change(groupName(), 'Edited name')
  click(button('workspace.saveGroupName'))
  expect(onGroup).toHaveBeenCalledExactlyOnceWith(
    { kind: 'rename', groupId: 'group', name: 'Edited name' },
    expect.any(Function),
  )
  // A guarded command that has not succeeded must retain the draft and its target.
  expect(groupName().value).toBe('Edited name')
  expect(button('workspace.cancelGroupName')).toBeDefined()
  await applyGroup()
  expect(groupName().value).toBe('')
  expect(document.body.textContent).not.toContain('workspace.cancelGroupName')
  click(button('workspace.renameGroup'))
  change(groupName(), 'Abandoned name')
  click(button('workspace.cancelGroupName'))
  expect(groupName().value).toBe('')
  expect(document.body.textContent).not.toContain('workspace.cancelGroupName')
  expect(button('workspace.createGroup').disabled).toBe(true)
  expect(onGroup).toHaveBeenCalledTimes(1)
  expect(useCanvasStore.getState()).toBe(before)
})

it('routes move, remove and ungroup controls through application commands without writing the store', () => {
  render()
  click(required<HTMLElement>('summary'))
  const before = useCanvasStore.getState()
  const move = required<HTMLSelectElement>('[aria-label="workspace.moveToGroup"]')
  change(move, JSON.stringify('group'))
  change(move, 'null')
  click(button('workspace.ungroup'))
  expect(onGroup.mock.calls.map(([action]) => action)).toEqual([
    { kind: 'move', target: 'group' },
    { kind: 'move', target: null },
    { kind: 'ungroup', groupId: 'group' },
  ])
  expect(useCanvasStore.getState()).toBe(before)
})

/** Seed equal resource names with different exact IDs and accepted machine evidence.
 * @returns Current canvas owner for explicit external state transitions.
 */
function seedFilterObjects() {
  const canvas = useCanvasStore.getState()
  canvas.resetCanvas()
  useRecipeStore.setState({ recipes: {} })
  for (const { id, category } of [
    { id: 'a', category: 'item' },
    { id: 'b', category: 'fluid' },
  ])
    canvas.addRecipeNode(
      id,
      {
        recipe_type_id: 'custom_generic',
        recipe_type_parameters: {},
        recipe_id: id,
        machine_name: `Machine ${id}`,
        system: 'custom',
        mode: 'auto',
        duration_seconds: 1,
        inputs: [{ id: 'ore', category, amount: 1, portId: 'in' }],
        outputs: [],
        metadata: {},
      },
      { id, type: 'recipeNode', selected: id === 'b', position: { x: 0, y: 0 }, data: {} },
    )
  canvas.addNode({
    id: 's',
    type: 'sourceNode',
    selected: true,
    position: { x: 0, y: 0 },
    data: { ports: [{ id: 'power', category: 'energy', amount: 1, portId: 's' }] },
  })
  canvas.setGroups([
    { id: 'group', name: 'Shared area', nodeIds: ['a', 'b'] },
    { id: 'empty', name: 'Empty area', nodeIds: [] },
  ])
  useGlobalResourceTable.getState().setEntry('item:ore', { displayName: 'Same resource name' })
  useGlobalResourceTable.getState().setEntry('fluid:ore', { displayName: 'Same resource name' })
  useCanvasStore.setState({
    calculationStatus: 'success',
    lastCalculationResult: {
      status: 'success',
      node_results: { a: { operating_equivalent: 1 }, b: { operating_equivalent: 0 } },
    },
  })
  return canvas
}

it('offers searchable exact resources from the full document and distinguishes equal registered names', () => {
  seedFilterObjects()
  render()
  click(resourceControl())
  expect(resourceOption('Same resource name · item:ore')).toBeDefined()
  expect(resourceOption('Same resource name · fluid:ore')).toBeDefined()
  change(resourceControl(), 'item:ore')
  expect(
    Array.from(document.querySelectorAll('[role="option"]')).map(option => option.textContent),
  ).toEqual(['Same resource name · item:ore'])
  click(resourceOption('Same resource name · item:ore'))
  expect(visibleIds()).toEqual(['a'])
  click(resourceControl())
  expect(resourceOption('Same resource name · fluid:ore')).toBeDefined()
  expect(
    Array.from(document.querySelectorAll('button[aria-expanded] span')).map(
      header => header.textContent,
    ),
  ).not.toContain('Empty area')
})

it('combines group-name search with resource and machine-state filters without mutating selection or history', () => {
  seedFilterObjects()
  render()
  const canvas = useCanvasStore.getState(),
    recipes = useRecipeStore.getState()
  filter('workspace.searchObjects', 'Shared area')
  resourceFilter('item:ore')
  filter('workspace.filterOperation', 'running')
  expect(visibleIds()).toEqual(['a'])
  filter('workspace.filterOperation', 'idle')
  expect(visibleIds()).toEqual([])
  expect(
    Array.from(document.querySelectorAll('button[aria-expanded] span')).map(
      header => header.textContent,
    ),
  ).not.toContain('Shared area')
  expect(useCanvasStore.getState()).toBe(canvas)
  expect(useRecipeStore.getState()).toBe(recipes)
  expect(onGroup).not.toHaveBeenCalled()
  expect(onSelectMany).not.toHaveBeenCalled()
})

it('uses only current accepted evidence and explains unknown states for stale results', () => {
  seedFilterObjects()
  render()
  filter('workspace.filterOperation', 'running')
  expect(visibleIds()).toEqual(['a'])
  act(() => useCanvasStore.setState({ calculationStatus: 'stale' }))
  expect(visibleIds()).toEqual([])
  expect(document.body.textContent).toContain('workspace.operationEvidenceHint')
  filter('workspace.filterOperation', 'unknown')
  expect(visibleIds()).toEqual(['a', 'b'])
})

it('keeps a vanished selected resource explicit until clearing all filters, while retaining sort', () => {
  const canvas = seedFilterObjects()
  render()
  resourceFilter('item:ore')
  act(() => canvas.setNodes(useCanvasStore.getState().nodes.filter(node => node.id !== 'a')))
  expect(resourceControl().value).toBe('Same resource name · item:ore')
  expect(required('[role="status"]').textContent).toBe('workspace.missingFilterResource')
  click(resourceControl())
  expect(resourceOption('Same resource name · item:ore').getAttribute('aria-selected')).toBe('true')
  expect(resourceOption('Same resource name · item:ore').getAttribute('aria-disabled')).toBe('true')
  filter('workspace.filterObjects', 'recipeNode')
  filter('workspace.filterOperation', 'idle')
  filter('workspace.searchObjects', 'unmatched')
  filter('workspace.sortObjects', 'name')
  click(button('workspace.clearFilters'))
  expect(resourceControl().value).toBe('workspace.allResources')
  expect(required<HTMLSelectElement>('[aria-label="workspace.sortObjects"]').value).toBe('name')
  expect(required<HTMLSelectElement>('[aria-label="workspace.filterOperation"]').value).toBe('all')
  expect(required<HTMLSelectElement>('[aria-label="workspace.filterObjects"]').value).toBe('all')
  expect(required<HTMLInputElement>('[aria-label="workspace.searchObjects"]').value).toBe('')
  expect(document.body.textContent).not.toContain('workspace.missingFilterResource')
  expect(visibleIds()).toEqual(['b', 's'])
})

it('selects only matching rows explicitly while whole-group selection keeps every group member', () => {
  seedFilterObjects()
  render()
  resourceFilter('item:ore')
  const before = useCanvasStore.getState()
  click(button('workspace.selectMatches{"count":1}'))
  expect(onSelectMany).toHaveBeenLastCalledWith(['a'])
  click(required<HTMLButtonElement>('[aria-label=\'workspace.selectGroup{"count":2}\']'))
  expect(onSelectMany).toHaveBeenLastCalledWith(['a', 'b'])
  expect(useCanvasStore.getState()).toBe(before)
  expect(document.body.textContent).toContain('workspace.groupSummary{"count":2,"issues":0}')
})
