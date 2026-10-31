import type {
  AuthorizedDocumentOperation,
  DocumentEditCancellation,
  DocumentOperationResult,
  RequestDocumentEdit,
} from '@/common/types/documentOperation'

/** Re-read after delayed authorization, then verify and commit in the same synchronous turn.
 * @param request - Application draft arbitration with explicit admission.
 * @param operation - Domain preparation, identity validation and owner lifetime.
 * @returns Exactly one completion, including cancellation during teardown.
 */
export function runAuthorizedDocumentOperation<T>(
  request: RequestDocumentEdit,
  operation: AuthorizedDocumentOperation<T>,
): Promise<DocumentOperationResult<T>> {
  return new Promise((resolve, reject) => {
    let settled = false
    const clean = () => operation.signal?.removeEventListener('abort', aborted)
    const cancel = (reason: DocumentEditCancellation) => {
      if (settled) return
      settled = true
      clean()
      resolve({ status: 'cancelled', reason })
    }
    const aborted = () => cancel('disposed')
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      clean()
      reject(error instanceof Error ? error : new Error(String(error)))
    }
    const verify = () => {
      if (settled) return false
      operation.verify()
      return true
    }
    const admit = (action: () => void) => {
      if (!verify()) return
      const admission = request(
        () => {
          try {
            if (verify()) action()
          } catch (error) {
            fail(error)
          }
        },
        cancel,
        operation.signal,
      )
      if (admission === 'rejected') cancel('busy')
    }
    const prepare = () => {
      try {
        if (!verify()) return
        void operation
          .prepare(commit => {
            if (settled) return
            let synchronous = true
            admit(() => {
              if (!synchronous) {
                prepare()
                return
              }
              // Authorization ends the cancellable phase. A successful synchronous
              // replacement may reset its own session; that does not cancel its result.
              clean()
              const value = commit()
              settled = true
              resolve({ status: 'committed', value })
            })
            synchronous = false
          })
          .catch(fail)
      } catch (error) {
        fail(error)
      }
    }
    if (operation.signal?.aborted) {
      aborted()
      return
    }
    operation.signal?.addEventListener('abort', aborted, { once: true })
    try {
      if (operation.authorizeFirst) admit(prepare)
      else prepare()
    } catch (error) {
      fail(error)
    }
  })
}
