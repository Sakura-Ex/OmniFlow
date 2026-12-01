import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import type { PersistedCanvasDocument } from '@/features/file-io/canvasDocument'
import { saveDocumentRecovery } from '@/features/file-io/documentRecovery'
import { createRecoveryWriter as createWriter } from './recoveryWriter'
import { documentKey } from '@/common/utils/saveBaseline'

/** Exercise the shared-capture contract with independent synthetic snapshots.
 * @param capture - Synthetic document reader.
 * @param report - Error observer.
 * @returns Writer with a convenience document observation adapter.
 */
function createRecoveryWriter(
  capture: () => PersistedCanvasDocument,
  report: (error: string | null) => void,
) {
  const writer = createWriter(() => {
    const document = capture()
    return { document, key: documentKey(document) }
  }, report)
  return {
    ...writer,
    /**
     * Observe the current fixture document in the recovery writer.
     * @param document - Document state to observe.
     * @returns {void}
     */
    observe: (document: PersistedCanvasDocument) =>
      writer.observe({ document, key: documentKey(document) }),
  }
}

vi.mock('@/features/file-io/documentRecovery', () => ({ saveDocumentRecovery: vi.fn() }))
const save = vi.mocked(saveDocumentRecovery)
/**
 * Build a minimal persisted document fixture carrying a revision marker.
 * @param value - Value chosen for this test case.
 * @returns Minimal persisted document with the supplied marker.
 */
const document = (value: number) => ({ value }) as unknown as PersistedCanvasDocument
beforeEach(() => {
  vi.useFakeTimers()
  save.mockReset().mockResolvedValue('saved')
})
afterEach(() => {
  vi.useRealTimers()
})

it('captures the final committed state after debounce and ignores unchanged observations and rollback', async () => {
  let current = document(0)
  /**
   * Read the current recovery snapshot from the fixture.
   * @returns Snapshot selected by the test at capture time.
   */
  const capture = vi.fn(() => current)
  const writer = createRecoveryWriter(capture, vi.fn())
  writer.observe(current)
  await vi.advanceTimersByTimeAsync(1000)
  expect(save).not.toHaveBeenCalled()
  current = document(1)
  writer.observe(current)
  current = document(0)
  writer.observe(current)
  await vi.advanceTimersByTimeAsync(1000)
  expect(save).not.toHaveBeenCalled()
  current = document(1)
  writer.observe(current)
  await vi.advanceTimersByTimeAsync(500)
  current = document(2)
  writer.observe(current)
  await vi.advanceTimersByTimeAsync(999)
  expect(save).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(save).toHaveBeenCalledOnce()
  expect(fixtureValue(save.mock.calls[0])[0]).toMatchObject({
    document: document(2),
    revision: 1,
    reason: 'automatic',
  })
  writer.dispose()
})

it('keeps one identity and createdAt per session and gives later writes higher revisions', async () => {
  let current = document(0)
  const writer = createRecoveryWriter(() => current, vi.fn())
  current = document(1)
  writer.observe(current)
  await vi.advanceTimersByTimeAsync(1000)
  current = document(2)
  writer.observe(current)
  await vi.advanceTimersByTimeAsync(1000)
  const first = fixtureValue(save.mock.calls[0])[0]
  const second = fixtureValue(save.mock.calls[1])[0]
  expect(second).toMatchObject({ id: first.id, createdAt: first.createdAt, revision: 2 })
  expect(second.updatedAt).not.toBe(first.updatedAt)
  writer.replace()
  current = document(3)
  writer.observe(current)
  await vi.advanceTimersByTimeAsync(1000)
  const replacement = fixtureValue(save.mock.calls[2])[0]
  expect(replacement.id).not.toBe(first.id)
  expect(replacement.revision).toBe(1)
  writer.dispose()
})

it('retries the latest committed graph after failure and clears only the latest outcome', async () => {
  let current = document(0)
  const report = vi.fn()
  const writer = createRecoveryWriter(() => current, report)
  save.mockRejectedValueOnce(new Error('disk unavailable'))
  current = document(1)
  writer.observe(current)
  await vi.advanceTimersByTimeAsync(1000)
  expect(report).toHaveBeenLastCalledWith('disk unavailable')
  current = document(2)
  writer.observe(current)
  writer.retry()
  await vi.advanceTimersByTimeAsync(0)
  expect(fixtureValue(save.mock.calls[1])[0]).toMatchObject({ document: document(2), revision: 2 })
  expect(report).toHaveBeenLastCalledWith(null)
  await vi.advanceTimersByTimeAsync(1000)
  expect(save).toHaveBeenCalledTimes(2)
  writer.dispose()
})

it('isolates pending writes across replacement and disposal and cancels scheduled writes', async () => {
  let current = document(0)
  const report = vi.fn()
  let rejectOld!: (error: Error) => void
  save.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        rejectOld = reject
      }),
  )
  const writer = createRecoveryWriter(() => current, report)
  current = document(1)
  writer.observe(current)
  await vi.advanceTimersByTimeAsync(1000)
  current = document(2)
  writer.observe(current)
  writer.replace()
  report.mockClear()
  rejectOld(new Error('old failure'))
  await vi.advanceTimersByTimeAsync(1000)
  expect(report).not.toHaveBeenCalled()
  expect(save).toHaveBeenCalledOnce()
  current = document(3)
  writer.observe(current)
  writer.dispose()
  await vi.advanceTimersByTimeAsync(1000)
  expect(save).toHaveBeenCalledOnce()
})

it('drops suspended retries from the previous session and accepts a retry for the replacement', async () => {
  let current = document(0)
  const writer = createRecoveryWriter(() => current, vi.fn())
  current = document(1)
  writer.observe(current)
  writer.suspend()
  writer.retry()
  current = document(2)
  writer.replace()
  await vi.advanceTimersByTimeAsync(1000)
  expect(save).not.toHaveBeenCalled()
  writer.retry()
  expect(save).toHaveBeenCalledOnce()
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ document: current, revision: 1 }))
  writer.dispose()
})

it('ignores a late older failure after a newer successful write', async () => {
  let current = document(0)
  const report = vi.fn()
  let rejectOld!: (error: Error) => void
  save.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        rejectOld = reject
      }),
  )
  const writer = createRecoveryWriter(() => current, report)
  current = document(1)
  writer.observe(current)
  await vi.advanceTimersByTimeAsync(1000)
  current = document(2)
  writer.observe(current)
  await vi.advanceTimersByTimeAsync(1000)
  report.mockClear()
  rejectOld(new Error('late failure'))
  await vi.advanceTimersByTimeAsync(0)
  expect(report).not.toHaveBeenCalled()
  writer.dispose()
})

it('reports timer capture failures and retries the latest committed document', async () => {
  let current = document(0)
  /**
   * Read the current recovery snapshot from the fixture.
   * @returns Snapshot selected by the test at capture time.
   */
  const capture = vi.fn(() => current)
  const report = vi.fn()
  const writer = createRecoveryWriter(capture, report)
  current = document(1)
  writer.observe(current)
  capture.mockImplementationOnce(() => {
    throw new Error('capture unavailable')
  })
  await vi.advanceTimersByTimeAsync(1000)
  expect(report).toHaveBeenLastCalledWith('capture unavailable')
  expect(save).not.toHaveBeenCalled()
  current = document(2)
  writer.retry()
  await vi.advanceTimersByTimeAsync(0)
  expect(fixtureValue(save.mock.calls[0])[0]).toMatchObject({ document: document(2), revision: 2 })
  expect(report).toHaveBeenLastCalledWith(null)
  writer.dispose()
})

it('keeps a newer capture error when an earlier write succeeds, then isolates replacement', async () => {
  let current = document(0)
  /**
   * Read the current recovery snapshot from the fixture.
   * @returns Snapshot selected by the test at capture time.
   */
  const capture = vi.fn(() => current)
  const report = vi.fn()
  let resolveOld!: (outcome: 'saved') => void
  save.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        resolveOld = resolve
      }),
  )
  const writer = createRecoveryWriter(capture, report)
  current = document(1)
  writer.observe(current)
  await vi.advanceTimersByTimeAsync(1000)
  current = document(2)
  writer.observe(current)
  capture.mockImplementationOnce(() => {
    throw new Error('new capture failure')
  })
  await vi.advanceTimersByTimeAsync(1000)
  expect(report).toHaveBeenLastCalledWith('new capture failure')
  resolveOld('saved')
  await vi.advanceTimersByTimeAsync(0)
  expect(report).toHaveBeenCalledTimes(1)
  writer.replace()
  expect(report).toHaveBeenLastCalledWith(null)
  current = document(3)
  writer.observe(current)
  await vi.advanceTimersByTimeAsync(1000)
  expect(fixtureValue(save.mock.calls[1])[0].revision).toBe(1)
  writer.dispose()
})
