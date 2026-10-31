// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { button, change, click, eventually, mount, required } from '../../../tests/helpers/reactDom'
import { captureDocument } from '@/features/file-io/captureDocument'
import {
  createScenarioSnapshot,
  listScenarioSnapshots,
  saveScenarioSnapshot,
} from '@/features/file-io/scenarioSnapshots'
import { createEditorGuard } from './editorGuard'
import { ScenarioDialog } from './ScenarioDialog'
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/features/file-io/scenarioSnapshots', async original => ({
  ...(await original<typeof import('@/features/file-io/scenarioSnapshots')>()),
  listScenarioSnapshots: vi.fn(),
  saveScenarioSnapshot: vi.fn(),
}))
const guard = createEditorGuard(),
  onClose = vi.fn(),
  onApply = vi.fn()
const render = () =>
  mount(<ScenarioDialog request={guard.request} onClose={onClose} onApply={onApply} />)
const name = (value: string) => change(required<HTMLInputElement>('input'), value)
beforeEach(() => {
  guard.reset()
  vi.clearAllMocks()
  vi.mocked(listScenarioSnapshots).mockReset().mockResolvedValue({ snapshots: [], issues: [] })
  vi.mocked(saveScenarioSnapshot).mockReset().mockResolvedValue('saved-id')
})
it.each(['cancel', 'invalid'] as const)(
  'returns to the draft after %s without capturing',
  async outcome => {
    render()
    name('Draft')
    guard.register({ dirty: true, save: () => false, discard: vi.fn() })
    click(button('scenario.saveCurrent'))
    await act(async () => {
      if (outcome === 'cancel') guard.cancel()
      else await guard.save()
    })
    expect(onClose).toHaveBeenCalledOnce()
    expect(saveScenarioSnapshot).not.toHaveBeenCalled()
  },
)
it('arbitrates applying a selected snapshot through the same draft guard', async () => {
  const snapshot = createScenarioSnapshot('Saved', captureDocument())
  vi.mocked(listScenarioSnapshots).mockResolvedValue({ snapshots: [snapshot], issues: [] })
  render()
  await eventually(() => expect(document.querySelectorAll('option')).toHaveLength(4))
  change(document.querySelectorAll('select')[1]!, snapshot.id)
  guard.register({ dirty: true, save: () => false, discard: vi.fn() })
  click(button('scenario.apply'))
  await act(async () => {
    await guard.save()
  })
  expect(onClose).toHaveBeenCalledOnce()
  expect(onApply).not.toHaveBeenCalled()
})
it('retains successful saves and disables duplicate retry when subsequent refresh fails', async () => {
  vi.mocked(listScenarioSnapshots)
    .mockResolvedValueOnce({ snapshots: [], issues: [] })
    .mockRejectedValueOnce(new Error('refresh failed'))
  render()
  name('Saved once')
  click(button('scenario.saveCurrent'))
  await eventually(() => expect(required('[role=alert]').textContent).toBe('Error: refresh failed'))
  expect(saveScenarioSnapshot).toHaveBeenCalledOnce()
  expect(required<HTMLInputElement>('input').value).toBe('')
  expect(button('scenario.saveCurrent').disabled).toBe(true)
  expect(button('scenario.apply').disabled).toBe(false)
  expect(required('[role=status]').textContent).toBe('scenario.saved')
})
it('preserves name after write failure for retry', async () => {
  vi.mocked(saveScenarioSnapshot).mockRejectedValueOnce(new Error('write failed'))
  render()
  name('Retry')
  click(button('scenario.saveCurrent'))
  await eventually(() => expect(required('[role=alert]').textContent).toBe('Error: write failed'))
  expect(required<HTMLInputElement>('input').value).toBe('Retry')
  expect(button('scenario.saveCurrent').disabled).toBe(false)
  expect(document.querySelector('[role=status]')).toBeNull()
})
it('ignores superseded list failures after saving and late saves after unmount', async () => {
  let reject!: (error: Error) => void
  const read = new Promise<Awaited<ReturnType<typeof listScenarioSnapshots>>>((_, fail) => {
    reject = fail
  })
  vi.mocked(listScenarioSnapshots).mockReturnValueOnce(read)
  const root = render()
  name('New')
  click(button('scenario.saveCurrent'))
  await eventually(() => expect(required('[role=status]').textContent).toBe('scenario.saved'))
  await act(async () => {
    reject(new Error('stale'))
    await read.catch(() => {})
  })
  expect(document.querySelector('[role=alert]')).toBeNull()
  let resolve!: (id: string) => void
  const saved = new Promise<string>(done => {
    resolve = done
  })
  vi.mocked(saveScenarioSnapshot).mockReturnValueOnce(saved)
  name('Late')
  click(button('scenario.saveCurrent'))
  root.unmount()
  const calls = vi.mocked(listScenarioSnapshots).mock.calls.length
  await act(async () => {
    resolve('late')
    await saved
  })
  expect(listScenarioSnapshots).toHaveBeenCalledTimes(calls)
  expect(onClose).not.toHaveBeenCalled()
})
