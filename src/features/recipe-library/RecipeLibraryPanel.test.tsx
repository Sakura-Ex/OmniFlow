import { beforeEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import examplePackage from '../../../fixtures/recipes/basic-library.json?raw'
import { RecipeLibraryPanel } from './RecipeLibraryPanel'
import { LibraryBackupControls } from './LibraryBackupControls'
import { commitRecipeImport, previewRecipeImport, readRecipeLibrary, type InspectedRecipeLibrarySnapshot } from './library'
import { parseRecipePackage } from './recipePackage'

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as (() => void | (() => void))[], cleanups: [] as (() => void)[] }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.slots)) hooks.slots[index] = initial; return [hooks.slots[index], (value: unknown) => { hooks.slots[index] = typeof value === 'function' ? value(hooks.slots[index]) : value }] },
  useRef: (current: unknown) => { const index = hooks.cursor++; if (!(index in hooks.slots)) hooks.slots[index] = { current }; return hooks.slots[index] },
  useMemo: (factory: () => unknown) => factory(),
  useEffect: (effect: () => void | (() => void)) => { const index = hooks.cursor++; if (!(index in hooks.slots)) { hooks.slots[index] = true; hooks.effects.push(effect) } },
}))
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ locale: 'en', t: (key: string, values?: Record<string, unknown>) => key + (values ? JSON.stringify(values) : '') }) }))
vi.mock('./library', async original => ({ ...await original<typeof import('./library')>(), readRecipeLibrary: vi.fn(), commitRecipeImport: vi.fn() }))

/** Public controls exercised without mounting unrelated child components. */
type Props = { children?: ReactNode; role?: string; disabled?: boolean; onClick?: () => void; onChange?: (event: { target: { value: string } }) => void; onBusyChange?: (busy: boolean) => void }
/** Collect the panel's event-bearing JSX descendants.
 * @param node - Rendered panel tree.
 * @returns Elements including native controls and child contracts.
 */
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Props>(node)) return []
  return [node, ...elements(node.props.children)]
}
const onInstantiate = vi.fn()
const render = () => {
  hooks.cursor = 0
  const result = elements(RecipeLibraryPanel({ onInstantiate, getPosition: () => ({ x: 0, y: 0 }) }))
  hooks.effects.splice(0).forEach(effect => { const cleanup = effect(); if (cleanup) hooks.cleanups.push(cleanup) })
  return result
}
const button = (name: string) => render().find(item => item.type === 'button' && item.props.children === name)!
const messages = (role: string) => render().filter(item => item.props.role === role).map(item => String(item.props.children))
const settle = async () => { for (let index = 0; index < 30; index++) await Promise.resolve() }
/** A controlled database read used to change completion ordering.
 * @returns Promise and completion functions.
 */
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (reason: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
const empty = (): InspectedRecipeLibrarySnapshot => ({ entries: [], heads: [], issues: [], storage: { entryIds: [], sourceKeys: [] } })
const populated = (): InspectedRecipeLibrarySnapshot => {
  const preview = previewRecipeImport(parseRecipePackage(examplePackage).package!, [], empty())
  const entries = preview.rows.map(row => row.candidate)
  const heads = preview.rows.map(row => ({ key: JSON.stringify([row.candidate.sourceId, row.recipeId]), entryId: row.candidate.id }))
  return { entries, heads, issues: [], storage: { entryIds: entries.map(entry => entry.id), sourceKeys: heads.map(head => head.key) } }
}
const preview = async () => {
  render(); await settle()
  render().find(item => item.type === 'textarea')!.props.onChange!({ target: { value: examplePackage } })
  button('library.previewImport').props.onClick!(); await settle()
}
beforeEach(() => {
  hooks.slots = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups = []
  vi.mocked(readRecipeLibrary).mockReset().mockResolvedValue(empty())
  vi.mocked(commitRecipeImport).mockReset().mockResolvedValue(['saved'])
})

it.each(['resolve', 'reject'] as const)('ignores the late initial read after refresh: %s', async outcome => {
  const initial = deferred<InspectedRecipeLibrarySnapshot>()
  vi.mocked(readRecipeLibrary).mockReturnValueOnce(initial.promise).mockResolvedValueOnce(populated())
  render(); button('library.reload').props.onClick!(); await settle()
  const names = () => render().filter(item => item.type === 'strong').map(item => item.props.children)
  expect(names()).toHaveLength(2)
  if (outcome === 'resolve') initial.resolve(empty())
  else initial.reject(new Error('old read failed'))
  await settle()
  expect(names()).toHaveLength(2)
  expect(messages('alert')).toEqual([])
})

it('acknowledges restored history before a failed catalog refresh', async () => {
  const catalog = populated()
  catalog.entries.push({ ...structuredClone(catalog.entries[0]), id: 'previous', createdAt: '2026-10-01T00:00:00.000Z' })
  vi.mocked(readRecipeLibrary).mockResolvedValue(catalog)
  render(); await settle()
  button('library.previewHistory').props.onClick!(); await settle()
  vi.mocked(readRecipeLibrary).mockRejectedValueOnce(new Error('refresh unavailable'))
  button('library.restoreHistory').props.onClick!(); await settle()
  expect(commitRecipeImport).toHaveBeenCalledOnce()
  expect(messages('status')[0]).toContain('library.historyRestored')
  expect(messages('alert')[0]).toContain('library.refreshFailed')
  expect(button('library.restoreHistory')).toBeUndefined()
})

it('acknowledges a committed import even when catalog refresh fails and removes the consumed preview', async () => {
  await preview()
  vi.mocked(readRecipeLibrary).mockRejectedValueOnce(new Error('refresh unavailable'))
  const save = button('library.save')
  save.props.onClick!(); save.props.onClick!(); await settle()
  expect(commitRecipeImport).toHaveBeenCalledOnce()
  expect(messages('status')).toContain('library.saved{"count":1}')
  expect(messages('alert')[0]).toContain('library.refreshFailed')
  expect(messages('alert')[0]).toContain('refresh unavailable')
  expect(button('library.save')).toBeUndefined()
})

it('retains a failed import preview for an explicit retry', async () => {
  await preview()
  vi.mocked(commitRecipeImport).mockRejectedValueOnce(new Error('write failed'))
  button('library.save').props.onClick!(); await settle()
  expect(messages('alert')).toEqual(['write failed'])
  expect(button('library.save')).toBeDefined()
  expect(messages('status')).toEqual([])
})

it('ignores late action results after the panel is unmounted', async () => {
  await preview()
  const saved = deferred<string[]>()
  vi.mocked(commitRecipeImport).mockReturnValueOnce(saved.promise)
  button('library.save').props.onClick!()
  hooks.cleanups.forEach(cleanup => cleanup())
  const calls = vi.mocked(readRecipeLibrary).mock.calls.length
  saved.resolve(['saved']); await settle()
  expect(readRecipeLibrary).toHaveBeenCalledTimes(calls)
  expect(hooks.slots).not.toContain('library.saved{"count":1}')
})

it('blocks parent operations immediately while backup controls are busy', async () => {
  render(); await settle()
  const reload = button('library.reload')
  render().find(item => item.type === LibraryBackupControls)!.props.onBusyChange!(true)
  reload.props.onClick!(); await settle()
  expect(readRecipeLibrary).toHaveBeenCalledOnce()
  expect(render().find(item => item.type === 'fieldset')!.props.disabled).toBe(true)
  render().find(item => item.type === LibraryBackupControls)!.props.onBusyChange!(false)
  reload.props.onClick!(); await settle()
  expect(readRecipeLibrary).toHaveBeenCalledTimes(2)
})
