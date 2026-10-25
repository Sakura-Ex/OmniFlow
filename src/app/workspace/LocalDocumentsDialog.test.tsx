import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { encodeCanvasDocument } from '@/features/file-io/canvasDocument'
import { createBlankDocument } from '@/features/file-io/createBlankDocument'
import { hideLocalDocumentFromRecent, listLocalDocuments, type LocalDocumentRecord } from '@/features/file-io/localDocuments'
import { LocalDocumentsDialog, type LocalDocumentsMode } from './LocalDocumentsDialog'

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, updates: 0, effects: [] as (() => void | (() => void))[], cleanups: [] as (() => void)[], dialog: { showModal: vi.fn(), close: vi.fn() } }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.slots)) hooks.slots[index] = initial; return [hooks.slots[index], (value: unknown) => { hooks.updates++; hooks.slots[index] = typeof value === 'function' ? value(hooks.slots[index]) : value }] },
  useRef: (current: unknown) => { const index = hooks.cursor++; if (!(index in hooks.slots)) hooks.slots[index] = { current }; return hooks.slots[index] },
  useEffect: (effect: () => void | (() => void)) => { const index = hooks.cursor++; if (!(index in hooks.slots)) { hooks.slots[index] = true; hooks.effects.push(effect) } },
}))
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ locale: 'en', t: (key: string, values?: Record<string, unknown>) => key + (values ? JSON.stringify(values) : '') }) }))
vi.mock('@/features/file-io/localDocuments', () => ({ listLocalDocuments: vi.fn(), hideLocalDocumentFromRecent: vi.fn() }))

/** Public modal controls, without emulating native top-layer behavior. */
type Props = { children?: ReactNode; value?: string; disabled?: boolean; role?: string; onClick?: () => void; onChange?: (event: { target: { value: string } }) => void; onCancel?: (event: { preventDefault: () => void }) => void }
/** Traverse the rendered controls and their accessible feedback.
 * @param node - Modal render tree.
 * @returns Rendered elements.
 */
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Props>(node)) return []
  return [node, ...elements(node.props.children)]
}
/** Connected focus origin used by normal modal cleanup. */
class FocusTarget { isConnected = true; focus = vi.fn() }
const onSaveAs = vi.fn<(name: string) => Promise<void>>(), onOpen = vi.fn<(id: string) => Promise<boolean>>(), onOpenSavedSlot = vi.fn(() => true), onClose = vi.fn()
let mode: LocalDocumentsMode
let records: LocalDocumentRecord[]
const render = () => {
  hooks.cursor = 0
  const tree = elements(LocalDocumentsDialog({ mode, onSaveAs, onOpen, onOpenSavedSlot, onClose }))
  ;(hooks.slots[0] as { current: unknown }).current = hooks.dialog
  hooks.effects.splice(0).forEach(effect => { const cleanup = effect(); if (cleanup) hooks.cleanups.push(cleanup) })
  return tree
}
const button = (key: string) => render().find(item => item.type === 'button' && item.props.children === key)!
const select = (id: string) => render().find(item => item.type === 'select')!.props.onChange!({ target: { value: id } })
const rename = (value: string) => render().find(item => item.type === 'input')!.props.onChange!({ target: { value } })
const settle = async () => { for (let i = 0; i < 15; i++) await Promise.resolve() }
/** Control the completion of one asynchronous operation.
 * @returns The promise and its completion callback.
 */
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done }); return { promise, resolve } }
beforeEach(() => {
  hooks.slots = []; hooks.cursor = 0; hooks.updates = 0; hooks.effects = []; hooks.cleanups = []
  vi.clearAllMocks(); mode = 'open'
  vi.stubGlobal('HTMLElement', FocusTarget); vi.stubGlobal('document', { activeElement: new FocusTarget() })
  records = ['first', 'second', 'hidden'].map((id, index) => ({ id, name: 'Same name', createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-02T00:00:00.000Z', openedAt: index === 2 ? null : `2026-10-0${index + 2}T00:00:00.000Z`, document: encodeCanvasDocument(createBlankDocument()) }))
  vi.mocked(listLocalDocuments).mockReset().mockResolvedValue({ records, issues: [] })
  vi.mocked(hideLocalDocumentFromRecent).mockReset().mockResolvedValue({ ...records[0], openedAt: null })
  onSaveAs.mockReset().mockResolvedValue(undefined); onOpen.mockReset().mockResolvedValue(true); onOpenSavedSlot.mockReset().mockReturnValue(true)
})
afterEach(() => { hooks.cleanups.splice(0).forEach(cleanup => cleanup()); vi.unstubAllGlobals() })

it('validates trimmed copy names and retains input after a failed save for retry', async () => {
  mode = 'saveAs'; render(); rename('   ')
  expect(button('localDocument.save').props.disabled).toBe(true)
  rename('a'.repeat(201)); expect(button('localDocument.save').props.disabled).toBe(true)
  rename('  Independent line  ')
  onSaveAs.mockRejectedValueOnce(new Error('storage full'))
  button('localDocument.save').props.onClick!(); await settle()
  expect(onSaveAs).toHaveBeenCalledWith('Independent line')
  expect(onClose).not.toHaveBeenCalled()
  expect(render().find(item => item.type === 'input')!.props.value).toBe('  Independent line  ')
  expect(render().some(item => item.props.role === 'alert' && item.props.children === 'storage full')).toBe(true)
  button('localDocument.save').props.onClick!(); await settle()
  expect(onClose).toHaveBeenCalledOnce()
  expect(listLocalDocuments).not.toHaveBeenCalled()
})

it('shows all independent identities and opens only the selected document after preview', async () => {
  render(); await settle(); select('second')
  expect(render().filter(item => item.type === 'option').map(item => item.props.value)).toEqual(['', 'first', 'second', 'hidden'])
  expect(render().some(item => String(item.props.children).includes('localDocument.counts{"nodes":0,"edges":0,"groups":0}'))).toBe(true)
  button('localDocument.openSelected').props.onClick!(); await settle()
  expect(onOpen).toHaveBeenCalledExactlyOnceWith('second')
  expect(onClose).toHaveBeenCalledOnce()
})

it('keeps selection after declined or failed opening and supports the original save slot', async () => {
  render(); await settle(); select('first')
  onOpen.mockResolvedValueOnce(false)
  button('localDocument.openSelected').props.onClick!(); await settle()
  expect(onClose).not.toHaveBeenCalled()
  expect(render().find(item => item.type === 'select')!.props.value).toBe('first')
  onOpen.mockRejectedValueOnce(new Error('source changed'))
  button('localDocument.openSelected').props.onClick!(); await settle()
  expect(onClose).not.toHaveBeenCalled()
  expect(render().some(item => item.props.role === 'alert' && item.props.children === 'source changed')).toBe(true)
  button('localDocument.openSavedSlot').props.onClick!(); await settle()
  expect(onOpenSavedSlot).toHaveBeenCalledOnce(); expect(onClose).toHaveBeenCalledOnce()
})

it('orders recent documents by opening time and removes only the chosen recent reference', async () => {
  mode = 'recent'; render(); await settle(); select('second')
  expect(render().filter(item => item.type === 'option').map(item => item.props.value)).toEqual(['', 'second', 'first'])
  button('localDocument.removeRecent').props.onClick!(); await settle()
  expect(hideLocalDocumentFromRecent).toHaveBeenCalledExactlyOnceWith('second')
  expect(render().filter(item => item.type === 'option').map(item => item.props.value)).toEqual(['', 'first'])
  expect(onOpen).not.toHaveBeenCalled(); expect(onClose).not.toHaveBeenCalled()
  expect(records.find(record => record.id === 'second')!.openedAt).not.toBeNull()
})

it('retains a recent record on failed removal and allows retry', async () => {
  mode = 'recent'; render(); await settle(); select('first')
  vi.mocked(hideLocalDocumentFromRecent).mockRejectedValueOnce(new Error('storage unavailable'))
  button('localDocument.removeRecent').props.onClick!(); await settle()
  expect(render().find(item => item.type === 'select')!.props.value).toBe('first')
  expect(button('localDocument.removeRecent').props.disabled).toBe(false)
  button('localDocument.removeRecent').props.onClick!(); await settle()
  expect(render().find(item => item.type === 'select')!.props.value).toBe('')
})

it('locks duplicate actions and Escape while opening, then ignores completion after unmount', async () => {
  render(); await settle(); select('first')
  const pending = deferred<boolean>(); onOpen.mockReturnValueOnce(pending.promise)
  const open = button('localDocument.openSelected').props.onClick!
  open(); open()
  expect(onOpen).toHaveBeenCalledOnce()
  const preventDefault = vi.fn()
  render().find(item => item.type === 'dialog')!.props.onCancel!({ preventDefault })
  expect(preventDefault).toHaveBeenCalledOnce(); expect(onClose).not.toHaveBeenCalled()
  hooks.cleanups.splice(0).forEach(cleanup => cleanup())
  const updates = hooks.updates
  pending.resolve(true); await settle()
  expect(hooks.updates).toBe(updates); expect(onClose).not.toHaveBeenCalled()
})

it('ignores old list reads and reports damaged records without dropping usable documents', async () => {
  const old = deferred<Awaited<ReturnType<typeof listLocalDocuments>>>()
  vi.mocked(listLocalDocuments).mockReturnValueOnce(old.promise)
  render()
  vi.mocked(listLocalDocuments).mockResolvedValueOnce({ records: [records[1]], issues: [{ id: 'broken', message: 'bad format' }] })
  button('localDocument.refresh').props.onClick!(); await settle()
  old.resolve({ records, issues: [] }); await settle()
  expect(render().filter(item => item.type === 'option').map(item => item.props.value)).toEqual(['', 'second'])
  expect(render().some(item => item.props.role === 'alert' && String(item.props.children).includes('localDocument.damaged'))).toBe(true)
})

it('does not present read failure as an empty library and restores the normal focus origin', async () => {
  vi.mocked(listLocalDocuments).mockRejectedValueOnce(new Error('read failed'))
  const focus = document.activeElement as unknown as FocusTarget
  render(); await settle()
  expect(render().some(item => item.props.children === 'localDocument.empty')).toBe(false)
  expect(render().some(item => item.props.role === 'alert' && item.props.children === 'read failed')).toBe(true)
  hooks.cleanups.splice(0).forEach(cleanup => cleanup())
  expect(hooks.dialog.close).toHaveBeenCalledOnce()
  expect(focus.focus).toHaveBeenCalledWith({ preventScroll: true })
})
