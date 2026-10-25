import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { encodeCanvasDocument } from '@/features/file-io/canvasDocument'
import { createBlankDocument } from '@/features/file-io/createBlankDocument'
import { getDocumentRecovery, listDocumentRecovery, saveDocumentRecovery, type DocumentRecoveryRecord } from '@/features/file-io/documentRecovery'
import { captureDocument } from '@/features/file-io/captureDocument'
import { RecoverySnapshotsDialog } from './RecoverySnapshotsDialog'
import { createEditorGuard } from './editorGuard'

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as (() => void | (() => void))[], cleanups: [] as (() => void)[], dialog: { showModal: vi.fn(), close: vi.fn() } }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.slots)) hooks.slots[index] = initial; return [hooks.slots[index], (value: unknown) => { hooks.slots[index] = typeof value === 'function' ? value(hooks.slots[index]) : value }] },
  useRef: (current: unknown) => { const index = hooks.cursor++; if (!(index in hooks.slots)) hooks.slots[index] = { current }; return hooks.slots[index] },
  useEffect: (effect: () => void | (() => void)) => { const index = hooks.cursor++; if (!(index in hooks.slots)) { hooks.slots[index] = true; hooks.effects.push(effect) } },
}))
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ locale: 'en', t: (key: string, values?: Record<string, unknown>) => key + (values ? JSON.stringify(values) : '') }) }))
vi.mock('@/features/file-io/documentRecovery', () => ({ getDocumentRecovery: vi.fn(), listDocumentRecovery: vi.fn(), saveDocumentRecovery: vi.fn() }))
vi.mock('@/features/file-io/captureDocument', () => ({ captureDocument: vi.fn() }))

/** Actual dialog event contracts, inspected without simulating the browser top layer. */
type Props = { children?: ReactNode; disabled?: boolean; role?: string; value?: string; onClick?: () => void; onChange?: (event: { target: { value: string } }) => void; onCancel?: (event: { preventDefault: () => void }) => void }
/** Flatten dialog controls to exercise their public events.
 * @param node - Modal JSX tree.
 * @returns All element descendants.
 */
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<Props>(node)) return []
  return [node, ...elements(node.props.children)]
}
/** Connected trigger that receives focus again when the dialog closes. */
class FocusTarget { isConnected = true; focus = vi.fn() }
const onClose = vi.fn(), onApply = vi.fn()
let identity: symbol, source: DocumentRecoveryRecord
let pending: (() => void) | undefined, cancelled: (() => void) | undefined
const request = vi.fn<(action: () => void, cancel?: () => void) => void>(action => action())
const render = () => {
  hooks.cursor = 0
  const controls = elements(RecoverySnapshotsDialog({ request, getDocumentIdentity: () => identity, onApply, onClose }))
  ;(hooks.slots[0] as { current: unknown }).current = hooks.dialog
  hooks.effects.splice(0).forEach(effect => { const cleanup = effect(); if (cleanup) hooks.cleanups.push(cleanup) })
  return controls
}
const button = (key: string) => render().find(item => item.type === 'button' && item.props.children === key)!
const select = (id = 'source') => render().find(item => item.type === 'select')!.props.onChange!({ target: { value: id } })
const settle = async () => { for (let index = 0; index < 40; index++) await Promise.resolve() }
const ready = async () => { render(); await settle(); select() }
/** Defer one storage operation while document, source or modal lifetime changes.
 * @returns A controlled promise and its completion callback.
 */
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done }); return { promise, resolve } }
beforeEach(() => {
  hooks.slots = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups = []
  vi.clearAllMocks(); identity = Symbol('document'); pending = undefined; cancelled = undefined
  vi.stubGlobal('HTMLElement', FocusTarget)
  vi.stubGlobal('document', { activeElement: new FocusTarget() })
  source = { id: 'source', createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-02T00:00:00.000Z', reason: 'automatic', revision: 3, document: encodeCanvasDocument(createBlankDocument()) }
  vi.mocked(captureDocument).mockReturnValue(encodeCanvasDocument(createBlankDocument()))
  vi.mocked(listDocumentRecovery).mockReset().mockResolvedValue({ records: [source], issues: [] })
  vi.mocked(getDocumentRecovery).mockReset().mockImplementation(async () => structuredClone(source))
  vi.mocked(saveDocumentRecovery).mockReset().mockResolvedValue('saved')
  request.mockReset().mockImplementation(action => action())
})
afterEach(() => { hooks.cleanups.splice(0).forEach(cleanup => cleanup()); vi.unstubAllGlobals() })

it('previews stored counts and dates, backs up current committed inputs before applying exactly once', async () => {
  await ready()
  expect(render().some(item => typeof item.props.children === 'string' && item.props.children.startsWith('recovery.counts'))).toBe(true)
  expect(hooks.dialog.showModal).toHaveBeenCalledOnce()
  const current = captureDocument()
  button('recovery.restore').props.onClick!()
  button('recovery.restoring').props.onClick!() // The immediate ref blocks repeated clicks.
  await settle()
  expect(saveDocumentRecovery).toHaveBeenCalledOnce()
  expect(saveDocumentRecovery).toHaveBeenCalledWith(expect.objectContaining({ reason: 'before_restore', revision: 0, document: current }))
  expect(onApply).toHaveBeenCalledExactlyOnceWith(source.document)
  expect(onClose).toHaveBeenCalledOnce()
  expect(vi.mocked(saveDocumentRecovery).mock.invocationCallOrder[0]).toBeLessThan(onApply.mock.invocationCallOrder[0])
  expect(getDocumentRecovery).toHaveBeenCalledTimes(2)
})

it('retains the canvas and allows retry when backing up or reading fails', async () => {
  await ready()
  vi.mocked(saveDocumentRecovery).mockRejectedValueOnce(new Error('disk full'))
  button('recovery.restore').props.onClick!(); await settle()
  expect(onApply).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
  expect(render().some(item => item.props.role === 'alert')).toBe(true)
  vi.mocked(getDocumentRecovery).mockRejectedValueOnce(new Error('read failed'))
  button('recovery.restore').props.onClick!(); await settle()
  expect(saveDocumentRecovery).toHaveBeenCalledTimes(1)
  button('recovery.restore').props.onClick!(); await settle()
  expect(onApply).toHaveBeenCalledOnce()
})

it('reports capture failures before becoming busy and allows a fresh retry', async () => {
  await ready()
  vi.mocked(captureDocument).mockImplementationOnce(() => { throw new Error('capture failed') })
  button('recovery.restore').props.onClick!(); await settle()
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
  expect(onApply).not.toHaveBeenCalled()
  expect(button('recovery.restore').props.disabled).toBe(false)
  expect(render().some(item => item.props.role === 'alert' && String(item.props.children).includes('capture failed'))).toBe(true)
  button('recovery.restore').props.onClick!(); await settle()
  expect(onApply).toHaveBeenCalledOnce()
})

it.each(['replace', 'content', 'unmount', 'source'] as const)('rejects %s changes while the current-document backup is pending', async change => {
  const write = deferred<'saved'>()
  await ready()
  vi.mocked(saveDocumentRecovery).mockReturnValueOnce(write.promise)
  button('recovery.restore').props.onClick!(); await settle()
  expect(saveDocumentRecovery).toHaveBeenCalledOnce()
  if (change === 'replace') identity = Symbol('same-content-new-document')
  if (change === 'content') vi.mocked(captureDocument).mockReturnValue({ ...captureDocument(), environment: { ...captureDocument().environment, ticksPerSecond: 40 } })
  if (change === 'unmount') hooks.cleanups.splice(0).forEach(cleanup => cleanup())
  if (change === 'source') source = { ...source, revision: 4 }
  write.resolve('saved'); await settle()
  expect(onApply).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
})

it('re-enters draft arbitration after storage and re-reads the source after delayed arbitration', async () => {
  await ready()
  request.mockImplementationOnce(action => action()).mockImplementationOnce((action, cancel) => { pending = action; cancelled = cancel })
  button('recovery.restore').props.onClick!(); await settle()
  expect(onApply).not.toHaveBeenCalled()
  expect(pending).toBeTypeOf('function')
  source = { ...source, revision: 4 }
  pending!(); await settle()
  expect(onApply).not.toHaveBeenCalled()
  expect(getDocumentRecovery).toHaveBeenCalledTimes(3)
  expect(render().some(item => item.props.role === 'alert' && String(item.props.children).includes('recovery.sourceChanged'))).toBe(true)
})

it.each(['cancel', 'invalid', 'throw'] as const)('closes recovery to return to the original draft after %s', async outcome => {
  await ready()
  const guard = createEditorGuard()
  const opener = document.activeElement as unknown as FocusTarget
  const discard = vi.fn()
  guard.register({ dirty: true, discard, save: () => { if (outcome === 'throw') throw new Error('invalid draft'); return false } })
  request.mockImplementation(guard.request)
  button('recovery.restore').props.onClick!()
  expect(guard.getSnapshot().asking).toBe(true)
  if (outcome === 'cancel') guard.cancel()
  else await guard.save()
  await settle()
  expect(onClose).toHaveBeenCalledOnce()
  expect(onApply).not.toHaveBeenCalled()
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
  expect(discard).not.toHaveBeenCalled()
  expect(guard.hasDraft()).toBe(true)
  expect(guard.getSnapshot()).toMatchObject({ asking: false, returnFocus: true, failed: outcome !== 'cancel' })
  expect(hooks.dialog.close).toHaveBeenCalledOnce()
  hooks.cleanups.splice(0).forEach(cleanup => cleanup())
  expect(opener.focus).not.toHaveBeenCalled()
})

it('closes recovery when delayed draft arbitration is cancelled after retaining the original', async () => {
  await ready()
  const opener = document.activeElement as unknown as FocusTarget
  request.mockImplementationOnce(action => action()).mockImplementationOnce((action, cancel) => { pending = action; cancelled = cancel })
  button('recovery.restore').props.onClick!(); await settle()
  cancelled!(); await settle()
  expect(onApply).not.toHaveBeenCalled()
  expect(onClose).toHaveBeenCalledOnce()
  expect(saveDocumentRecovery).toHaveBeenCalledOnce()
  expect(button('recovery.restore').props.disabled).toBe(false)
  expect(hooks.dialog.close).toHaveBeenCalledOnce()
  hooks.cleanups.splice(0).forEach(cleanup => cleanup())
  expect(opener.focus).not.toHaveBeenCalled()
})

it('rejects a different document while the initial guard waits', async () => {
  await ready()
  request.mockImplementationOnce(action => { pending = action })
  button('recovery.restore').props.onClick!()
  identity = Symbol('replacement')
  pending!(); await settle()
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
  expect(onApply).not.toHaveBeenCalled()
})

it('keeps missing selections explicit and preserves old records when refresh fails', async () => {
  await ready()
  vi.mocked(listDocumentRecovery).mockRejectedValueOnce(new Error('cannot refresh'))
  button('recovery.refresh').props.onClick!(); await settle()
  expect(render().find(item => item.type === 'select')!.props.value).toBe('source')
  expect(button('recovery.restore').props.disabled).toBe(false)
  vi.mocked(listDocumentRecovery).mockResolvedValueOnce({ records: [], issues: [] })
  button('recovery.refresh').props.onClick!(); await settle()
  expect(render().find(item => item.type === 'select')!.props.value).toBe('source')
  expect(button('recovery.restore').props.disabled).toBe(true)
  expect(render().some(item => item.type === 'option' && item.props.children === 'recovery.missing')).toBe(true)
})

it('reports an initial read failure without claiming the recovery library is empty', async () => {
  vi.mocked(listDocumentRecovery).mockRejectedValueOnce(new Error('storage offline'))
  render(); await settle()
  expect(render().some(item => item.props.role === 'alert' && String(item.props.children).includes('storage offline'))).toBe(true)
  expect(render().some(item => item.props.children === 'recovery.empty')).toBe(false)
  button('recovery.refresh').props.onClick!(); await settle()
  expect(render().some(item => item.type === 'option' && item.props.value === 'source')).toBe(true)
})

it('ignores old list responses and late reads after dismissal, restoring the opener focus', async () => {
  const read = deferred<Awaited<ReturnType<typeof listDocumentRecovery>>>()
  vi.mocked(listDocumentRecovery).mockReturnValueOnce(read.promise)
  const focus = document.activeElement as unknown as FocusTarget
  render()
  button('recovery.refresh').props.onClick!(); await settle()
  read.resolve({ records: [], issues: [] }); await settle()
  expect(render().some(item => item.type === 'option' && item.props.value === 'source')).toBe(true)
  const nextRead = deferred<DocumentRecoveryRecord | undefined>()
  vi.mocked(getDocumentRecovery).mockReturnValueOnce(nextRead.promise)
  select(); button('recovery.restore').props.onClick!()
  hooks.cleanups.splice(0).forEach(cleanup => cleanup())
  nextRead.resolve(source); await settle()
  expect(onApply).not.toHaveBeenCalled()
  expect(saveDocumentRecovery).not.toHaveBeenCalled()
  expect(focus.focus).toHaveBeenCalledWith({ preventScroll: true })
})
