/** Why a draft-protected document operation did not proceed. */
export type DocumentEditCancellation =
  'cancelled' | 'save-failed' | 'discard-failed' | 'busy' | 'reset' | 'disposed'
/** Admission is synchronous; accepted actions run before request returns. */
export type DocumentEditAdmission = 'accepted' | 'pending' | 'rejected'
/** Application-provided draft arbitration with explicit synchronous admission. */
export type RequestDocumentEdit = (
  action: () => void,
  cancel?: (reason: DocumentEditCancellation) => void,
  signal?: AbortSignal,
) => DocumentEditAdmission
/** A prepared commit must be handed back synchronously after its final external read. */
export interface AuthorizedDocumentOperation<T> {
  /**
   * Prepare an authorized document commit asynchronously.
   * @param ready - Callback that receives the prepared synchronous commit.
   * @returns Promise that settles when preparation finishes.
   */
  prepare: (ready: (commit: () => T) => void) => Promise<void>
  /** Verify operation lifetime and document identity immediately before authorization or commit. */
  verify: () => void
  signal?: AbortSignal
  authorizeFirst?: boolean
}
/** Completion distinguishes a cancelled void commit from a successful one. */
export type DocumentOperationResult<T> =
  { status: 'committed'; value: T } | { status: 'cancelled'; reason: DocumentEditCancellation }
/** Inject application coordination without importing application code into a feature. */
export type RunDocumentOperation = <T>(
  operation: AuthorizedDocumentOperation<T>,
) => Promise<DocumentOperationResult<T>>
