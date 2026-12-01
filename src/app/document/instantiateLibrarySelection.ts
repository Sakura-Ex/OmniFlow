import { runAuthorizedDocumentOperation } from './authorizedDocumentOperation'
import { t } from '@/common/i18n'
import {
  commitRecipeInstantiation,
  type RecipeInstantiationPlan,
} from '@/features/recipe-library/instantiation'
import type { createEditorGuard } from '../workspace/editorGuard'

/** Revalidate library insertion after asynchronous reads and editor arbitration.
 * @param plan - Reviewed, detached generation plan.
 * @param dependencies - Current application session, draft guard and history transaction.
 * @param dependencies.guard - Existing editor arbitration controller.
 * @param dependencies.getDocumentIdentity - Stable token for the originating document session.
 * @param dependencies.commit - Synchronous rollback-capable document transaction.
 * @returns Completion only after insertion, or rejection on cancellation/stale inputs.
 */
export function instantiateLibrarySelection(
  plan: RecipeInstantiationPlan,
  {
    guard,
    getDocumentIdentity,
    commit,
  }: {
    guard: Pick<ReturnType<typeof createEditorGuard>, 'request' | 'getSignal'>
    /** Read the active document session identity. */
    getDocumentIdentity: () => unknown
    /**
     * Commit a library insertion in document history.
     * @param action - Synchronous canvas mutation that inserts the planned elements.
     */
    commit: (action: () => void) => void
  },
): Promise<void> {
  const identity = getDocumentIdentity()
  return runAuthorizedDocumentOperation(guard.request, {
    authorizeFirst: true,
    signal: guard.getSignal(),
    /**
     * Check the active document identity before authorizing or committing insertion.
     * @throws Error if the document session changed after insertion was requested.
     */
    verify: () => {
      if (identity !== getDocumentIdentity()) throw new Error(t('workspace.conflict'))
    },
    /**
     * Rebuild the insertion from current document state before exposing its commit.
     * @param ready - Callback accepting the prepared synchronous commit.
     * @returns Promise for preparing a commit using the current recipe library.
     */
    prepare: ready => commitRecipeInstantiation(plan, apply => ready(() => commit(apply))),
  }).then(result => {
    if (result.status === 'cancelled') throw new Error(t('workspace.libraryInsertionCancelled'))
  })
}
