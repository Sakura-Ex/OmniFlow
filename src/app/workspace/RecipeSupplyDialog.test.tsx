import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import type { RecipeLibraryEntry } from '@/common/types/recipeLibrary'
import { createBlankDocument } from '@/features/file-io/createBlankDocument'
import { readRecipeLibrary } from '@/features/recipe-library/library'
import { getRecipeSupplyTarget, previewRecipeSupply, connectRecipeSupply } from '@/features/recipe-library/recipeSupply'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { RecipeSupplyDialog } from './RecipeSupplyDialog'

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, updates: 0, effects: [] as (() => void | (() => void))[], cleanups: [] as (() => void)[], dialog: { showModal: vi.fn(), close: vi.fn() } }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? initial() : initial; return [hooks.slots[index], (value: unknown) => { hooks.updates++; hooks.slots[index] = typeof value === 'function' ? value(hooks.slots[index]) : value }] },
  useRef: (current: unknown) => { const index = hooks.cursor++; if (!(index in hooks.slots)) hooks.slots[index] = { current }; return hooks.slots[index] },
  useMemo: (calculate: () => unknown) => calculate(),
  useEffect: (effect: () => void | (() => void)) => { const index = hooks.cursor++; if (!(index in hooks.slots)) { hooks.slots[index] = true; hooks.effects.push(effect) } },
}))
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/features/recipe-library/library', async original => ({ ...await original<typeof import('@/features/recipe-library/library')>(), readRecipeLibrary: vi.fn(), currentLibraryEntries: (snapshot: { entries: RecipeLibraryEntry[] }) => snapshot.entries }))
vi.mock('@/features/recipe-library/recipeSupply', () => ({ getRecipeSupplyTarget: vi.fn(), previewRecipeSupply: vi.fn(), connectRecipeSupply: vi.fn() }))
vi.mock('@/features/canvas/canvas.store', async original => {
  const module = await original<typeof import('@/features/canvas/canvas.store')>()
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

/** Handler-bearing dialog controls; nested shared widgets are inspected by their public props. */
type Props = { children?: ReactNode; onClick?: () => void; onChange?: (value: unknown) => void; onCancel?: (event: { preventDefault: () => void }) => void; value?: string; checked?: boolean; disabled?: boolean; role?: string; 'aria-label'?: string; options?: readonly { value: string }[] }
/** Flatten visible controls without emulating browser dialog mechanics.
 * @param node - Rendered supply modal.
 * @returns Control elements and public widget props.
 */
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Props>(node)) return []
  return [node, ...elements(node.props.children)]
}
const address = { nodeId: 'target', portId: 'in' }, getPosition = () => ({ x: 100, y: 200 })
const onClose = vi.fn(), onInstantiate = vi.fn()
/** A connected trigger whose focus is restored on modal cleanup. */
class FocusTarget { isConnected = true; focus = vi.fn() }
const render = () => {
  hooks.cursor = 0
  const controls = elements(RecipeSupplyDialog({ address, getPosition, onClose, onInstantiate }))
  ;(hooks.slots[0] as { current: unknown }).current = hooks.dialog
  hooks.effects.splice(0).forEach(effect => { const cleanup = effect(); if (cleanup) hooks.cleanups.push(cleanup) })
  return controls
}
const button = (key: string) => render().find(control => control.type === 'button' && control.props.children === key)!
const settle = async () => { for (let index = 0; index < 12; index++) await Promise.resolve() }
const choose = () => render().find(control => control.props['aria-label'] === 'supply.candidate')!.props.onChange!('entry')
/** A valid positive-output template, evaluated by the real producer catalog.
 * @param category - Exact output category, used to distinguish equal resource IDs.
 * @returns Immutable-shape library entry.
 */
function entry(category = 'item'): RecipeLibraryEntry {
  return { id: category === 'item' ? 'entry' : 'other', sourceId: 'source', recipeId: category, name: 'Supplier', tags: [], contentKey: category, createdAt: '2026-01-01T00:00:00.000Z', environment: createBlankDocument().environment, registry: createBlankDocument().registry,
    recipe: { recipe_id: category, machine_name: 'Supplier', system: 'custom', recipe_type_id: 'custom_generic', recipe_type_parameters: {}, duration_seconds: 1, inputs: [], outputs: [{ category, id: 'dust', portId: 'out', amount: 1 }], metadata: {} } }
}
/** Prepare a valid detached single-node plan for UI choice and lifetime tests.
 * @param outputs - Matching output identities returned by the domain.
 * @returns Preview with explicit edges, units and global-bus effects.
 */
function preview(outputs = ['out']): ReturnType<typeof previewRecipeSupply> {
  const source = entry()
  return { outputs: outputs.map(portId => ({ portId, resourceId: 'item:dust' })), plan: { id: 'plan', baseline: 'baseline', libraryReferences: [{ key: 'source:item', entryId: 'entry' }],
    nodes: [{ id: 'new', type: 'recipeNode', position: getPosition(), data: { ...source.recipe, outputs: outputs.map(portId => ({ category: 'item', id: 'dust', portId, amount: 1 })) } }], edges: [], environment: source.environment, registry: source.registry,
    globalResources: ['energy:power'], addedUnits: ['extra-unit'], adoptedTicks: [{ source: 40, target: 20 }] } }
}
beforeEach(() => {
  hooks.slots = []; hooks.cursor = 0; hooks.updates = 0; hooks.effects = []; hooks.cleanups = []
  vi.clearAllMocks()
  vi.stubGlobal('HTMLElement', FocusTarget)
  vi.stubGlobal('document', { activeElement: new FocusTarget() })
  vi.mocked(readRecipeLibrary).mockReset().mockResolvedValue({ entries: [entry(), entry('fluid')], heads: [] })
  vi.mocked(getRecipeSupplyTarget).mockReset().mockReturnValue({ nodeId: 'target', portId: 'in', direction: 'input', resourceId: 'item:dust', port: { category: 'item', id: 'dust', portId: 'in', amount: 1 } })
  vi.mocked(previewRecipeSupply).mockReset().mockReturnValue(preview())
  vi.mocked(connectRecipeSupply).mockReset().mockImplementation(plan => ({ ...plan, edges: [{ id: 'edge', source: 'new', sourceHandle: 'out', target: 'target', targetHandle: 'in' }] }))
  onInstantiate.mockReset().mockResolvedValue(undefined)
})
afterEach(() => { hooks.cleanups.splice(0).forEach(cleanup => cleanup()); vi.unstubAllGlobals() })

it('filters exact resource candidates, previews without writes and delegates one connected plan on explicit apply', async () => {
  const before = useCanvasStore.getState()
  render(); await settle()
  const candidate = render().find(control => control.props['aria-label'] === 'supply.candidate')!
  expect(candidate.props.options!.map(option => option.value)).toEqual(['', 'entry'])
  choose(); button('library.previewNodes').props.onClick!(); await settle()
  expect(previewRecipeSupply).toHaveBeenCalledWith(expect.objectContaining({ id: 'entry' }), address, getPosition(), false)
  expect(render().some(control => control.props.children === 'library.globalBus')).toBe(true)
  expect(render().some(control => control.props.children === 'library.addedUnits')).toBe(true)
  expect(render().some(control => control.props.children === 'library.tickChange')).toBe(true)
  expect(useCanvasStore.getState()).toBe(before)
  expect(onInstantiate).not.toHaveBeenCalled()
  expect(button('supply.addConnect').props.disabled).toBe(false)
  button('supply.addConnect').props.onClick!(); await settle()
  expect(connectRecipeSupply).toHaveBeenCalledWith(expect.objectContaining({ edges: [] }), address, 'out')
  expect(onInstantiate).toHaveBeenCalledOnce()
  expect(onInstantiate.mock.calls[0][0].edges).toHaveLength(1)
  expect(onClose).toHaveBeenCalledOnce()
})

it('requires a choice for multiple matching output ports and blocks empty output previews', async () => {
  vi.mocked(previewRecipeSupply).mockReturnValue(preview(['first', 'second']))
  render(); await settle(); choose(); button('library.previewNodes').props.onClick!(); await settle()
  expect(button('supply.addConnect').props.disabled).toBe(true)
  render().find(control => control.props['aria-label'] === 'supply.output')!.props.onChange!({ target: { value: 'second' } })
  expect(button('supply.addConnect').props.disabled).toBe(false)
  vi.mocked(previewRecipeSupply).mockReturnValue(preview([]))
  button('library.previewNodes').props.onClick!(); await settle()
  expect(button('supply.addConnect').props.disabled).toBe(true)
  expect(onInstantiate).not.toHaveBeenCalled()
})

it('keeps rejected target/library previews open and requires re-preview after explicit TPS adoption', async () => {
  render(); await settle(); choose()
  vi.mocked(previewRecipeSupply).mockImplementationOnce(() => { throw new Error('TPS differs') })
  button('library.previewNodes').props.onClick!(); await settle()
  expect(render().some(control => control.props.role === 'alert' && control.props.children === 'TPS differs')).toBe(true)
  render().find(control => control.type === 'input')!.props.onChange!({ target: { checked: true } })
  button('library.previewNodes').props.onClick!(); await settle()
  expect(previewRecipeSupply).toHaveBeenLastCalledWith(expect.anything(), address, getPosition(), true)
  vi.mocked(connectRecipeSupply).mockImplementationOnce(() => { throw new Error('Target changed') })
  button('supply.addConnect').props.onClick!(); await settle()
  expect(onInstantiate).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
  expect(render().some(control => control.props.children === 'Target changed')).toBe(true)
  onInstantiate.mockRejectedValueOnce(new Error('Library head changed'))
  button('supply.addConnect').props.onClick!(); await settle()
  expect(render().some(control => control.props.children === 'Library head changed')).toBe(true)
  expect(onClose).not.toHaveBeenCalled()
})

it('ignores delayed initial library reads after dismissal and closes on Escape', async () => {
  let finish!: (value: { entries: RecipeLibraryEntry[]; heads: [] }) => void
  vi.mocked(readRecipeLibrary).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const controls = render()
  const trigger = document.activeElement as unknown as FocusTarget
  controls.find(control => control.type === 'dialog')!.props.onCancel!({ preventDefault: vi.fn() })
  expect(onClose).toHaveBeenCalledOnce()
  hooks.cleanups.splice(0).forEach(cleanup => cleanup())
  const updates = hooks.updates
  finish({ entries: [entry()], heads: [] }); await settle()
  expect(hooks.updates).toBe(updates)
  expect(hooks.dialog.close).toHaveBeenCalled()
  expect(trigger.focus).toHaveBeenCalledOnce()
})

it('formats g, kg and native-rate ports using the preview environment without exposing generated identities', async () => {
  const planned = preview()
  planned.plan.nodes[0].id = 'generated-node-id-that-should-not-be-visible'
  planned.plan.nodes[0].data.outputs = [
    { category: 'item', id: 'dust', amount: 2, time_base: 'rate_per_sec', portId: 'out', unit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }] },
    { category: 'item', id: 'dust', amount: 3, time_base: 'rate_per_sec', portId: 'grams', unit: [{ baseUnitId: 'g', exponent: 1 }] },
    { category: 'energy', id: 'power', amount: 15, time_base: 'rate_per_sec', portId: 'power', unit: [{ baseUnitId: 'W', exponent: 1 }] },
  ]
  vi.mocked(previewRecipeSupply).mockReturnValue(planned)
  render(); await settle(); choose(); button('library.previewNodes').props.onClick!(); await settle()
  const rows = render().filter(control => control.type === 'li').map(control => JSON.stringify(control.props.children)).join('\n')
  expect(rows).toContain('2 kg/s'); expect(rows).toContain('3 g/s'); expect(rows).toContain('15 W')
  expect(rows).not.toContain('W/s')
  expect(render().some(control => control.props.children === planned.plan.nodes[0].id)).toBe(false)
})

it('prevents duplicate generation and ignores its delayed completion after unmount', async () => {
  render(); await settle(); choose()
  let finish!: (value: { entries: RecipeLibraryEntry[]; heads: [] }) => void
  vi.mocked(readRecipeLibrary).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const generate = button('library.previewNodes').props.onClick!
  generate(); generate()
  expect(readRecipeLibrary).toHaveBeenCalledTimes(2)
  hooks.cleanups.splice(0).forEach(cleanup => cleanup())
  const updates = hooks.updates
  finish({ entries: [entry()], heads: [] }); await settle()
  expect(hooks.updates).toBe(updates)
  expect(previewRecipeSupply).not.toHaveBeenCalled()
})
