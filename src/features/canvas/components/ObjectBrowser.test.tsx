import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { useCanvasStore } from '../canvas.store'
import { ObjectBrowser } from './ObjectBrowser'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as (() => void)[], nameField: { focus: vi.fn() } }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.slots)) hooks.slots[index] = initial
    return [hooks.slots[index], (value: unknown) => { hooks.slots[index] = typeof value === 'function' ? value(hooks.slots[index]) : value }]
  },
  useMemo: (calculate: () => unknown) => calculate(),
  useRef: () => ({ current: hooks.nameField }),
  useEffect: (effect: () => void) => { hooks.effects.push(effect) },
}))
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => key + (values ? JSON.stringify(values) : '') }) }))
vi.mock('../canvas.store', async original => {
  const module = await original<typeof import('../canvas.store')>()
  return { ...module, useCanvasStore: Object.assign((select: (state: ReturnType<typeof module.useCanvasStore.getState>) => unknown) => select(module.useCanvasStore.getState()), module.useCanvasStore) }
})
vi.mock('@/features/recipe/recipe.store', async original => {
  const module = await original<typeof import('@/features/recipe/recipe.store')>()
  return { ...module, useRecipeStore: Object.assign((select: (state: ReturnType<typeof module.useRecipeStore.getState>) => unknown) => select(module.useRecipeStore.getState()), module.useRecipeStore) }
})
vi.mock('@/features/settings/settings.store', async original => {
  const module = await original<typeof import('@/features/settings/settings.store')>()
  return { ...module, useSettingsStore: Object.assign((select: (state: ReturnType<typeof module.useSettingsStore.getState>) => unknown) => select(module.useSettingsStore.getState()), module.useSettingsStore) }
})
vi.mock('@/features/resource-registry/registry.store', async original => {
  const module = await original<typeof import('@/features/resource-registry/registry.store')>()
  return { ...module, useGlobalResourceTable: Object.assign((select: (state: ReturnType<typeof module.useGlobalResourceTable.getState>) => unknown) => select(module.useGlobalResourceTable.getState()), module.useGlobalResourceTable) }
})

/** Public control handlers and visible values exercised by the inline-name contract. */
type ControlProps = { children?: ReactNode; onClick?: () => void; onChange?: (event: unknown) => void; onSubmit?: (event: { preventDefault: () => void }) => void; value?: string; title?: string; open?: boolean; disabled?: boolean; role?: string; 'aria-pressed'?: boolean; 'aria-label'?: string; options?: readonly { value: string; label: string; disabled?: boolean }[] }
/** Inspect handlers and form values without treating this as browser verification.
 * @param node - Rendered object-browser controls.
 * @returns Flattened React elements.
 */
function elements(node: ReactNode): ReactElement<ControlProps>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<ControlProps>(node)) return []
  return [node, ...elements(node.props.children)]
}
const onGroup = vi.fn()
const onSelectMany = vi.fn()
const render = () => {
  hooks.cursor = 0
  const controls = elements(ObjectBrowser({ onGroup, onSelectMany, onLocateMany: vi.fn(), onSelect: vi.fn(), onLocate: vi.fn(), onReturn: vi.fn(), canReturn: false }))
  hooks.effects.splice(0).forEach(effect => effect())
  return controls
}
const groupName = () => render().find(control => control.type === 'input' && control.props['aria-label'] === 'workspace.groupName')!
const submit = () => render().find(control => control.type === 'form')!.props.onSubmit!({ preventDefault: vi.fn() })
const initial = { canvas: useCanvasStore.getState(), recipes: useRecipeStore.getState(), registry: useGlobalResourceTable.getState() }
beforeEach(() => {
  hooks.slots = []; hooks.cursor = 0; hooks.effects = []; hooks.nameField.focus.mockReset(); onGroup.mockReset(); onSelectMany.mockReset()
  useCanvasStore.getState().resetCanvas()
  useCanvasStore.getState().setNodes([{ id: 'a', type: 'sourceNode', selected: true, position: { x: 0, y: 0 }, data: { ports: [] } }])
  useCanvasStore.getState().setGroups([{ id: 'group', name: 'Original', nodeIds: ['a'] }])
})
afterEach(() => { useCanvasStore.setState(initial.canvas, true); useRecipeStore.setState(initial.recipes, true); useGlobalResourceTable.setState(initial.registry, true) })

it('retains an inline create name until the guarded command actually succeeds', () => {
  groupName().props.onChange!({ target: { value: 'New area' } })
  const before = useCanvasStore.getState()
  submit()
  expect(onGroup).toHaveBeenCalledWith({ kind: 'create', name: 'New area' }, expect.any(Function))
  expect(groupName().props.value).toBe('New area')
  expect(useCanvasStore.getState()).toBe(before)
  onGroup.mock.calls[0][1]()
  expect(groupName().props.value).toBe('')
})

it('preserves the explicit rename target and its input on cancellation, clearing only on success', () => {
  render().find(control => control.type === 'button' && control.props.children === 'workspace.renameGroup')!.props.onClick!()
  expect(render().find(control => control.type === 'details')!.props.open).toBe(true)
  expect(hooks.nameField.focus).toHaveBeenCalled()
  groupName().props.onChange!({ target: { value: 'Edited name' } })
  submit()
  expect(onGroup.mock.calls[0][0]).toEqual({ kind: 'rename', groupId: 'group', name: 'Edited name' })
  expect(groupName().props.value).toBe('Edited name')
  expect(render().some(control => control.props.children === 'workspace.cancelGroupName')).toBe(true)
  onGroup.mock.calls[0][1]()
  expect(groupName().props.value).toBe('')
  expect(render().some(control => control.props.children === 'workspace.cancelGroupName')).toBe(false)
})

it('routes move, remove and ungroup controls through application commands without writing the store', () => {
  const before = useCanvasStore.getState()
  const move = render().find(control => control.type === 'select' && control.props['aria-label'] === 'workspace.moveToGroup')!
  move.props.onChange!({ target: { value: JSON.stringify('group') } })
  move.props.onChange!({ target: { value: 'null' } })
  render().find(control => control.type === 'button' && control.props.children === 'workspace.ungroup')!.props.onClick!()
  expect(onGroup.mock.calls.map(call => call[0])).toEqual([{ kind: 'move', target: 'group' }, { kind: 'move', target: null }, { kind: 'ungroup', groupId: 'group' }])
  expect(useCanvasStore.getState()).toBe(before)
})

/** Seed equal resource names with different exact IDs and accepted machine evidence.
 * @returns Current canvas owner for explicit external state transitions.
 */
function seedFilterObjects() {
  const canvas = useCanvasStore.getState()
  canvas.resetCanvas(); useRecipeStore.setState({ recipes: {} })
  for (const [id, category] of [['a', 'item'], ['b', 'fluid']]) canvas.addRecipeNode(id, { recipe_type_id: 'custom_generic', recipe_type_parameters: {}, recipe_id: id, machine_name: `Machine ${id}`, system: 'custom', mode: 'auto', duration_seconds: 1,
    inputs: [{ id: 'ore', category, amount: 1, portId: 'in' }], outputs: [], metadata: {} }, { id, type: 'recipeNode', selected: id === 'b', position: { x: 0, y: 0 }, data: {} })
  canvas.addNode({ id: 's', type: 'sourceNode', selected: true, position: { x: 0, y: 0 }, data: { ports: [{ id: 'power', category: 'energy', amount: 1, portId: 's' }] } })
  canvas.setGroups([{ id: 'group', name: 'Shared area', nodeIds: ['a', 'b'] }, { id: 'empty', name: 'Empty area', nodeIds: [] }])
  useGlobalResourceTable.getState().setEntry('item:ore', { displayName: 'Same resource name' })
  useGlobalResourceTable.getState().setEntry('fluid:ore', { displayName: 'Same resource name' })
  useCanvasStore.setState({ calculationStatus: 'success', lastCalculationResult: { status: 'success', node_results: { a: { operating_equivalent: 1 }, b: { operating_equivalent: 0 } } } })
  return canvas
}
const resourceControl = () => render().find(control => control.props['aria-label'] === 'workspace.filterResource')!
const resourceFilter = (value: string) => resourceControl().props.onChange!(value)
const filter = (label: string, value: string) => render().find(control => control.props['aria-label'] === label)!.props.onChange!({ target: { value } })
const visibleIds = () => render().filter(control => control.type === 'button' && control.props['aria-pressed'] !== undefined).map(control => control.props.title!.split('\n')[1])

it('offers searchable exact resources from the full document and distinguishes equal registered names', () => {
  seedFilterObjects()
  const options = resourceControl().props.options!
  expect(options.find(option => option.value === 'item:ore')!.label).toBe('Same resource name · item:ore')
  expect(options.find(option => option.value === 'fluid:ore')!.label).toBe('Same resource name · fluid:ore')
  resourceFilter('item:ore')
  expect(visibleIds()).toEqual(['a'])
  expect(resourceControl().props.options!.some(option => option.value === 'fluid:ore')).toBe(true)
  expect(render().some(control => control.type === 'span' && control.props.children === 'Empty area')).toBe(false)
})

it('combines group-name search with resource and machine-state filters without mutating selection or history', () => {
  seedFilterObjects()
  const canvas = useCanvasStore.getState(), recipes = useRecipeStore.getState()
  filter('workspace.searchObjects', 'Shared area')
  resourceFilter('item:ore')
  filter('workspace.filterOperation', 'running')
  expect(visibleIds()).toEqual(['a'])
  filter('workspace.filterOperation', 'idle')
  expect(visibleIds()).toEqual([])
  expect(render().some(control => control.type === 'span' && control.props.children === 'Shared area')).toBe(false)
  expect(useCanvasStore.getState()).toBe(canvas)
  expect(useRecipeStore.getState()).toBe(recipes)
  expect(onGroup).not.toHaveBeenCalled()
  expect(onSelectMany).not.toHaveBeenCalled()
})

it('uses only current accepted evidence and explains unknown states for stale results', () => {
  seedFilterObjects()
  filter('workspace.filterOperation', 'running')
  expect(visibleIds()).toEqual(['a'])
  useCanvasStore.setState({ calculationStatus: 'stale' })
  expect(visibleIds()).toEqual([])
  expect(render().some(control => control.props.children === 'workspace.operationEvidenceHint')).toBe(true)
  filter('workspace.filterOperation', 'unknown')
  expect(visibleIds()).toEqual(['a', 'b'])
})

it('keeps a vanished selected resource explicit until clearing all filters, while retaining sort', () => {
  const canvas = seedFilterObjects()
  resourceFilter('item:ore')
  canvas.setNodes(useCanvasStore.getState().nodes.filter(node => node.id !== 'a'))
  expect(resourceControl().props.value).toBe('item:ore')
  expect(render().some(control => control.props.role === 'status' && control.props.children === 'workspace.missingFilterResource')).toBe(true)
  filter('workspace.filterObjects', 'recipeNode')
  filter('workspace.filterOperation', 'idle')
  filter('workspace.searchObjects', 'unmatched')
  filter('workspace.sortObjects', 'name')
  render().find(control => control.type === 'button' && control.props.children === 'workspace.clearFilters')!.props.onClick!()
  expect(resourceControl().props.value).toBe('')
  expect(render().find(control => control.props['aria-label'] === 'workspace.sortObjects')!.props.value).toBe('name')
  expect(render().find(control => control.props['aria-label'] === 'workspace.filterOperation')!.props.value).toBe('all')
  expect(visibleIds()).toEqual(['b', 's'])
})

it('selects only matching rows explicitly while whole-group selection keeps every group member', () => {
  seedFilterObjects()
  resourceFilter('item:ore')
  const before = useCanvasStore.getState()
  render().find(control => control.type === 'button' && String(control.props.children).startsWith('workspace.selectMatches'))!.props.onClick!()
  expect(onSelectMany).toHaveBeenLastCalledWith(['a'])
  render().find(control => control.type === 'button' && control.props['aria-label']?.startsWith('workspace.selectGroup'))!.props.onClick!()
  expect(onSelectMany).toHaveBeenLastCalledWith(['a', 'b'])
  expect(useCanvasStore.getState()).toBe(before)
  expect(render().some(control => String(control.props.children).startsWith('workspace.groupSummary') && String(control.props.children).includes('"count":2'))).toBe(true)
})
