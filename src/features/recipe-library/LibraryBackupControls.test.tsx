import { beforeEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { readRecipeLibrary } from './library'
import { commitLibraryRestore } from './libraryBackup'
import { LibraryBackupControls } from './LibraryBackupControls'

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, updates: 0, effects: [] as (() => void | (() => void))[], cleanups: [] as (() => void)[] }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.slots)) hooks.slots[index] = initial; return [hooks.slots[index], (value: unknown) => { hooks.updates++; hooks.slots[index] = value }] },
  useRef: (current: unknown) => { const index = hooks.cursor++; if (!(index in hooks.slots)) hooks.slots[index] = { current }; return hooks.slots[index] },
  useEffect: (effect: () => void | (() => void)) => { const index = hooks.cursor++; if (!(index in hooks.slots)) { hooks.slots[index] = true; hooks.effects.push(effect) } },
}))
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('./library', () => ({ readRecipeLibrary: vi.fn(async () => ({ entries: [], heads: [], issues: [], storage: { entryIds: [], sourceKeys: [] } })) }))
vi.mock('./libraryBackup', () => ({
  LIBRARY_BACKUP_LIMITS: { bytes: 1000 },
  parseLibraryBackup: vi.fn(() => ({})),
  previewLibraryRestore: vi.fn(() => ({ rows: [], entryIds: ['one'], additions: [] })),
  commitLibraryRestore: vi.fn(async () => ['one']),
  exportRecipeLibrary: vi.fn(() => '{}'),
}))

/** Public controls used to drive backup actions and inspect feedback. */
type Props = { children?: ReactNode; onClick?: () => void; onChange?: (event: { target: { value: string } }) => void; role?: string }
/** Inspect component controls without replacing the asynchronous workflow under test.
 * @param node - Component render tree.
 * @returns Handler-bearing elements.
 */
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Props>(node)) return []
  return [node, ...elements(node.props.children)]
}
const onRestored = vi.fn(async () => {}), onBusyChange = vi.fn()
const render = () => {
  hooks.cursor = 0
  const tree = elements(LibraryBackupControls({ onRestored, onBusyChange }))
  hooks.effects.splice(0).forEach(effect => { const cleanup = effect(); if (cleanup) hooks.cleanups.push(cleanup) })
  return tree
}
const button = (key: string) => render().find(item => item.type === 'button' && item.props.children === key)!
const settle = async () => { for (let i = 0; i < 15; i++) await Promise.resolve() }
const prepare = async () => {
  render().find(item => item.type === 'textarea')!.props.onChange!({ target: { value: '{}' } })
  button('library.previewRestore').props.onClick!()
  await settle()
}
beforeEach(() => {
  hooks.slots = []; hooks.cursor = 0; hooks.updates = 0; hooks.effects = []; hooks.cleanups = []
  vi.clearAllMocks()
  vi.mocked(readRecipeLibrary).mockResolvedValue({ entries: [], heads: [], issues: [], storage: { entryIds: [], sourceKeys: [] } })
  vi.mocked(commitLibraryRestore).mockResolvedValue(['one'])
  onRestored.mockResolvedValue(undefined)
})

it('retains successful restore status and clears the consumed preview when catalog refresh fails', async () => {
  await prepare()
  onRestored.mockRejectedValueOnce(new Error('read failed'))
  button('library.restore').props.onClick!()
  await settle()
  const tree = render()
  expect(tree.some(item => item.props.role === 'status' && item.props.children === 'library.restored')).toBe(true)
  expect(tree.some(item => item.props.role === 'alert' && item.props.children === 'library.refreshFailed')).toBe(true)
  expect(button('library.restore')).toBeUndefined()
  expect(onBusyChange).toHaveBeenLastCalledWith(false)
})

it('locks sibling operations and prevents duplicate restore callbacks before rerender', async () => {
  await prepare()
  let finish!: (ids: string[]) => void
  vi.mocked(commitLibraryRestore).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const restore = button('library.restore').props.onClick!
  restore(); restore()
  expect(commitLibraryRestore).toHaveBeenCalledOnce()
  expect(onBusyChange).toHaveBeenLastCalledWith(true)
  finish(['one']); await settle()
  expect(onRestored).toHaveBeenCalledOnce()
  expect(onBusyChange).toHaveBeenLastCalledWith(false)
})

it('retains the review for retry when the storage transaction fails', async () => {
  await prepare()
  vi.mocked(commitLibraryRestore).mockRejectedValueOnce(new Error('storage full'))
  button('library.restore').props.onClick!(); await settle()
  expect(onRestored).not.toHaveBeenCalled()
  expect(button('library.restore')).toBeDefined()
  expect(render().some(item => item.props.role === 'alert' && item.props.children === 'storage full')).toBe(true)
  button('library.restore').props.onClick!(); await settle()
  expect(onRestored).toHaveBeenCalledOnce()
})

it('releases the shared lock on unmount and ignores a late committed restore', async () => {
  await prepare()
  let finish!: (ids: string[]) => void
  vi.mocked(commitLibraryRestore).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  button('library.restore').props.onClick!()
  hooks.cleanups.forEach(cleanup => cleanup())
  const updates = hooks.updates
  expect(onBusyChange).toHaveBeenLastCalledWith(false)
  finish(['one']); await settle()
  expect(onRestored).not.toHaveBeenCalled()
  expect(hooks.updates).toBe(updates)
})
