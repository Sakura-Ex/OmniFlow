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
    getDocumentIdentity: () => unknown
    commit: (action: () => void) => void
  },
): Promise<void> {
  const identity = getDocumentIdentity()
  return runAuthorizedDocumentOperation(guard.request, {
    authorizeFirst: true,
    signal: guard.getSignal(),
    verify: () => {
      if (identity !== getDocumentIdentity()) throw new Error(t('workspace.conflict'))
    },
    prepare: ready => commitRecipeInstantiation(plan, apply => ready(() => commit(apply))),
  }).then(result => {
    if (result.status === 'cancelled') throw new Error(t('workspace.libraryInsertionCancelled'))
  })
}
