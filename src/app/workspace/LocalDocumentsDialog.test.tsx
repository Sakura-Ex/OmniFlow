// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import {
  button,
  change,
  click,
  eventually,
  modal,
  mount,
  required,
} from '../../../tests/helpers/reactDom'
import { encodeCanvasDocument } from '@/features/file-io/canvasDocument'
import { createBlankDocument } from '@/features/file-io/createBlankDocument'
import {
  hideLocalDocumentFromRecent,
  listLocalDocuments,
  type LocalDocumentRecord,
} from '@/features/file-io/localDocuments'
import { LocalDocumentsDialog, type LocalDocumentsMode } from './LocalDocumentsDialog'
vi.mock('@/common/i18n', () => ({
  useTranslation: () => ({ locale: 'en', t: (key: string) => key }),
}))
vi.mock('@/features/file-io/localDocuments', () => ({
  listLocalDocuments: vi.fn(),
  hideLocalDocumentFromRecent: vi.fn(),
}))
const onSaveAs = vi.fn<(name: string) => Promise<void>>(),
  onOpen = vi.fn<(id: string) => Promise<boolean>>(),
  onOpenSavedSlot = vi.fn(() => true),
  onClose = vi.fn()
let records: LocalDocumentRecord[]
const render = (mode: LocalDocumentsMode = 'open') =>
  mount(
    <LocalDocumentsDialog
      mode={mode}
      onSaveAs={onSaveAs}
      onOpen={onOpen}
      onOpenSavedSlot={onOpenSavedSlot}
      onClose={onClose}
    />,
  )
const select = (id: string) => change(required<HTMLSelectElement>('select'), id)
const options = () => Array.from(document.querySelectorAll('option')).map(option => option.value)
beforeEach(() => {
  vi.clearAllMocks()
  records = ['first', 'second', 'hidden'].map((id, index) => ({
    id,
    name: 'Same name',
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-02T00:00:00.000Z',
    openedAt: index === 2 ? null : `2026-10-0${index + 2}T00:00:00.000Z`,
    document: encodeCanvasDocument(createBlankDocument()),
  }))
  vi.mocked(listLocalDocuments).mockReset().mockResolvedValue({ records, issues: [] })
  vi.mocked(hideLocalDocumentFromRecent)
    .mockReset()
    .mockResolvedValue({ ...records[0]!, openedAt: null })
  onSaveAs.mockReset().mockResolvedValue(undefined)
  onOpen.mockReset().mockResolvedValue(true)
})
it('validates names and retains input on save failure for retry', async () => {
  render('saveAs')
  const input = required<HTMLInputElement>('input')
  for (const invalid of ['   ', 'a'.repeat(201)]) {
    change(input, invalid)
    expect(button('localDocument.save').disabled).toBe(true)
  }
  change(input, '  Independent line  ')
  onSaveAs.mockRejectedValueOnce(new Error('storage full'))
  click(button('localDocument.save'))
  await eventually(() => expect(required('[role=alert]').textContent).toBe('storage full'))
  expect(onSaveAs).toHaveBeenCalledWith('Independent line')
  expect(onClose).not.toHaveBeenCalled()
  expect(input.value).toBe('  Independent line  ')
  click(button('localDocument.save'))
  await eventually(() => expect(onClose).toHaveBeenCalledOnce())
  expect(listLocalDocuments).not.toHaveBeenCalled()
})
it('opens only selected identities, retains declined/error selections and offers original save slot', async () => {
  render()
  await eventually(() => expect(options()).toEqual(['', 'first', 'second', 'hidden']))
  select('second')
  expect(document.body.textContent).toContain('localDocument.counts')
  onOpen.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('source changed'))
  click(button('localDocument.openSelected'))
  await eventually(() => expect(button('localDocument.openSelected').disabled).toBe(false))
  expect(onClose).not.toHaveBeenCalled()
  expect(required<HTMLSelectElement>('select').value).toBe('second')
  click(button('localDocument.openSelected'))
  await eventually(() => expect(required('[role=alert]').textContent).toBe('source changed'))
  expect(onOpen).toHaveBeenNthCalledWith(2, 'second', expect.any(AbortSignal))
  click(button('localDocument.openSavedSlot'))
  await eventually(() => expect(onClose).toHaveBeenCalledOnce())
  expect(onOpenSavedSlot).toHaveBeenCalledOnce()
})
it('orders recent identities and preserves failed removal for retry', async () => {
  render('recent')
  await eventually(() => expect(options()).toEqual(['', 'second', 'first']))
  select('second')
  vi.mocked(hideLocalDocumentFromRecent).mockRejectedValueOnce(new Error('offline'))
  click(button('localDocument.removeRecent'))
  await eventually(() => expect(required('[role=alert]').textContent).toBe('offline'))
  expect(required<HTMLSelectElement>('select').value).toBe('second')
  click(button('localDocument.removeRecent'))
  await eventually(() => expect(options()).toEqual(['', 'first']))
  expect(hideLocalDocumentFromRecent).toHaveBeenLastCalledWith('second')
  expect(records[1]!.openedAt).not.toBeNull()
  expect(onOpen).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
})
it('blocks duplicate/open cancel while busy and ignores completion after real unmount', async () => {
  const root = render()
  await eventually(() => expect(options()).toContain('first'))
  select('first')
  let resolve!: (value: boolean) => void
  const pending = new Promise<boolean>(done => {
    resolve = done
  })
  onOpen.mockReturnValueOnce(pending)
  click(button('localDocument.openSelected'))
  click(button('localDocument.openSelected'))
  void act(() => required('dialog').dispatchEvent(new Event('cancel', { cancelable: true })))
  expect(onOpen).toHaveBeenCalledOnce()
  expect(onClose).not.toHaveBeenCalled()
  root.unmount()
  await act(async () => {
    resolve(true)
    await pending
  })
  expect(onClose).not.toHaveBeenCalled()
  expect(modal.close).toHaveBeenCalledOnce()
})
it('distinguishes read failure and damaged records from an empty library', async () => {
  vi.mocked(listLocalDocuments).mockRejectedValueOnce(new Error('read failed'))
  render()
  await eventually(() => expect(required('[role=alert]').textContent).toBe('read failed'))
  expect(document.body.textContent).not.toContain('localDocument.empty')
  vi.mocked(listLocalDocuments).mockResolvedValueOnce({
    records: [records[1]!],
    issues: [{ id: 'broken', message: 'bad format' }],
  })
  click(button('localDocument.refresh'))
  await eventually(() => expect(options()).toEqual(['', 'second']))
  expect(required('[role=alert]').textContent).toBe('localDocument.damaged')
})
