import { beforeEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import {
  commitRecipeInstantiation,
  type RecipeInstantiationPlan,
} from '@/features/recipe-library/instantiation'
import { createEditorGuard } from '../workspace/editorGuard'
import { instantiateLibrarySelection } from './instantiateLibrarySelection'

vi.mock('@/features/recipe-library/instantiation', () => ({ commitRecipeInstantiation: vi.fn() }))
const sourceRead = vi.mocked(commitRecipeInstantiation)
const plan = { id: 'reviewed-plan' } as RecipeInstantiationPlan
let identity: symbol
let guard: ReturnType<typeof createEditorGuard>
let commit: ReturnType<typeof vi.fn<(action: () => void) => void>>
let apply: ReturnType<typeof vi.fn<() => void>>
const pendingReads: Array<() => void> = []
/**
 * Start recipe library insertion through the current test guard.
 * @returns Promise for the authorized insertion result.
 */
const start = () =>
  instantiateLibrarySelection(plan, {
    guard,
    /**
     * Expose the current mocked document identity.
     * @returns Current identity token.
     */
    getDocumentIdentity: () => identity,
    commit,
  })
/** Flush microtasks used by the deferred insertion flow. */
const settle = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}
/**
 * Register a dirty editor with the test guard and expose its draft controls.
 * @returns Registered editor draft used by the test.
 */
const draft = () => {
  const editor = {
    dirty: true,
    /** Clear the editor's dirty flag when the draft is discarded. */
    discard: vi.fn(() => {
      editor.dirty = false
    }),
    /**
     * Complete the draft save and clear the dirty flag.
     * @returns True to confirm that the draft was saved.
     */
    save: vi.fn(() => {
      editor.dirty = false
      return true
    }),
  }
  guard.register(editor)
  return editor
}
beforeEach(() => {
  identity = Symbol('document')
  guard = createEditorGuard()
  apply = vi.fn()
  commit = vi.fn(action => action())
  pendingReads.length = 0
  sourceRead.mockReset().mockImplementation(
    (_plan, transaction) =>
      new Promise<void>((resolve, reject) => {
        pendingReads.push(() => {
          try {
            transaction(apply)
            resolve()
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)))
          }
        })
      }),
  )
})

it('applies once after a fresh source read and synchronous draft authorization', async () => {
  const result = start()
  expect(sourceRead).toHaveBeenCalledOnce()
  expect(commit).not.toHaveBeenCalled()
  fixtureValue(pendingReads.shift())()
  await result
  expect(commit).toHaveBeenCalledOnce()
  expect(apply).toHaveBeenCalledOnce()
})

it('rejects a different document session even if the plan content could still match', async () => {
  const result = start(),
    rejected = expect(result).rejects.toThrow('对象或环境已改变')
  identity = Symbol('replacement-with-equal-content')
  fixtureValue(pendingReads.shift())()
  await rejected
  expect(commit).not.toHaveBeenCalled()
})

it('checks newly opened drafts after the read and rereads sources after they are discarded', async () => {
  const result = start(),
    editor = draft()
  fixtureValue(pendingReads.shift())()
  await settle()
  expect(guard.getSnapshot().asking).toBe(true)
  expect(commit).not.toHaveBeenCalled()
  guard.discard()
  await settle()
  expect(editor.discard).toHaveBeenCalledOnce()
  expect(sourceRead).toHaveBeenCalledTimes(2)
  expect(commit).not.toHaveBeenCalled()
  fixtureValue(pendingReads.shift())()
  await result
  expect(apply).toHaveBeenCalledOnce()
})

it('rejects a source changed while a new draft was being resolved', async () => {
  const result = start(),
    rejected = expect(result).rejects.toThrow('library changed')
  draft()
  fixtureValue(pendingReads.shift())()
  await settle()
  sourceRead.mockRejectedValueOnce(new Error('library changed'))
  await guard.save()
  await rejected
  expect(sourceRead).toHaveBeenCalledTimes(2)
  expect(commit).not.toHaveBeenCalled()
})

it.each(['cancel', 'failed-save'] as const)(
  'settles without insertion after delayed %s',
  async outcome => {
    const result = start(),
      rejected = expect(result).rejects.toThrow('已取消加入画布')
    const editor = draft()
    fixtureValue(pendingReads.shift())()
    await settle()
    if (outcome === 'cancel') guard.cancel()
    else {
      editor.save.mockImplementationOnce(() => false)
      await guard.save()
    }
    await rejected
    expect(editor.dirty).toBe(true)
    expect(sourceRead).toHaveBeenCalledOnce()
    expect(commit).not.toHaveBeenCalled()
  },
)

it('rejects replacement during delayed arbitration before rereading or inserting', async () => {
  const result = start(),
    rejected = expect(result).rejects.toThrow('对象或环境已改变')
  draft()
  fixtureValue(pendingReads.shift())()
  await settle()
  identity = Symbol('replacement')
  guard.discard()
  await rejected
  expect(sourceRead).toHaveBeenCalledOnce()
  expect(commit).not.toHaveBeenCalled()
})

it('does not leave a hanging insertion when another navigation already owns the guard', async () => {
  draft()
  const navigation = vi.fn()
  guard.request(navigation)
  await expect(start()).rejects.toThrow('已取消加入画布')
  expect(sourceRead).not.toHaveBeenCalled()
  expect(guard.getSnapshot().asking).toBe(true)
  guard.discard()
  expect(navigation).toHaveBeenCalledOnce()
})

it('cancels before reading when the original draft is retained', async () => {
  draft()
  const result = start(),
    rejected = expect(result).rejects.toThrow('已取消加入画布')
  guard.cancel()
  await rejected
  expect(sourceRead).not.toHaveBeenCalled()
  expect(commit).not.toHaveBeenCalled()
})

it('propagates transaction failure and permits a fresh retry without retaining a guard request', async () => {
  commit.mockImplementationOnce(() => {
    throw new Error('transaction rolled back')
  })
  const failed = start(),
    rejected = expect(failed).rejects.toThrow('transaction rolled back')
  fixtureValue(pendingReads.shift())()
  await rejected
  expect(apply).not.toHaveBeenCalled()
  expect(guard.getSnapshot().asking).toBe(false)
  const retry = start()
  fixtureValue(pendingReads.shift())()
  await retry
  expect(sourceRead).toHaveBeenCalledTimes(2)
  expect(commit).toHaveBeenCalledTimes(2)
  expect(apply).toHaveBeenCalledOnce()
})
