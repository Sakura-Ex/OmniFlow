import { t } from '@/common/i18n'
import { commitRecipeInstantiation, type RecipeInstantiationPlan } from '@/features/recipe-library/instantiation'
import type { createEditorGuard } from '../workspace/editorGuard'

/** Revalidate library insertion after asynchronous reads and editor arbitration.
 * @param plan - Reviewed, detached generation plan.
 * @param dependencies - Current application session, draft guard and history transaction.
 * @param dependencies.guard - Existing editor arbitration controller.
 * @param dependencies.getDocumentIdentity - Stable token for the originating document session.
 * @param dependencies.commit - Synchronous rollback-capable document transaction.
 * @returns Completion only after insertion, or rejection on cancellation/stale inputs.
 */
export function instantiateLibrarySelection(plan: RecipeInstantiationPlan, { guard, getDocumentIdentity, commit }: {
  guard: Pick<ReturnType<typeof createEditorGuard>, 'request' | 'getSnapshot'>
  getDocumentIdentity: () => unknown
  commit: (action: () => void) => void
}): Promise<void> {
  const identity = getDocumentIdentity()
  return new Promise((resolve, reject) => {
    const cancelled = () => reject(new Error(t('workspace.libraryInsertionCancelled')))
    const verify = () => {
      if (identity !== getDocumentIdentity()) throw new Error(t('workspace.conflict'))
    }
    const request = (action: () => void) => {
      verify()
      // The shared guard keeps its first pending navigation. Do not leave this
      // insertion promise waiting for a callback the guard will never accept.
      if (guard.getSnapshot().asking) { cancelled(); return }
      guard.request(action, cancelled)
    }
    const attempt = () => {
      try {
        verify()
        void commitRecipeInstantiation(plan, apply => {
          let synchronous = true
          request(() => {
            // If a new draft delayed authorization, the earlier source read is
            // no longer current. Read it again before a synchronous commit.
            if (!synchronous) { attempt(); return }
            try { verify(); commit(apply); resolve() } catch (error) { reject(error) }
          })
          synchronous = false
        }).catch(reject)
      } catch (error) { reject(error) }
    }
    try { request(attempt) } catch (error) { reject(error) }
  })
}
