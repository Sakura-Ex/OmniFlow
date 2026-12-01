import { generateId } from '@/common/utils/id'
import type { DocumentCapture } from '@/features/file-io/captureDocument'
import { saveDocumentRecovery } from '@/features/file-io/documentRecovery'

/** Debounce committed document inputs and isolate recovery writes by document session.
 * @param capture - Capture the complete current document after synchronous edits settle.
 * @param reportError - Publish only the latest session's write outcome.
 * @returns Input observation, explicit retry and lifecycle controls.
 */
export function createRecoveryWriter(
  capture: () => DocumentCapture,
  reportError: (error: string | null) => void,
) {
  let session = { id: generateId(), createdAt: new Date().toISOString(), revision: 0 }
  let recovered = capture().key
  let observed: string | undefined = recovered
  let suspended = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  /** Cancel the scheduled recovery write. */
  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }
  /** Capture the latest document and write a recovery snapshot for its session. */
  const write = () => {
    cancel()
    if (disposed) return
    if (suspended) {
      // Retry against the next settled input, even if its key matches the previous one.
      observed = undefined
      return
    }
    const owner = session
    // A failed capture is still a newer attempt: older writes cannot clear its error.
    const revision = ++owner.revision
    /**
     * Report the failure only while this session and revision are current.
     * @param error - Recovery capture or persistence error.
     */
    const fail = (error: unknown) => {
      if (disposed || owner !== session || revision !== owner.revision) return
      reportError(error instanceof Error ? error.message : String(error))
    }
    let document: DocumentCapture['document']
    let key: string
    try {
      ;({ document, key } = capture())
    } catch (error) {
      fail(error)
      return
    }
    observed = key
    void saveDocumentRecovery({
      id: owner.id,
      createdAt: owner.createdAt,
      updatedAt: new Date().toISOString(),
      reason: 'automatic',
      revision,
      document,
    }).then(() => {
      if (disposed || owner !== session || revision !== owner.revision) return
      recovered = key
      reportError(null)
    }, fail)
  }
  return {
    /** Hold scheduled writes and explicit retries until the next committed observation. */
    suspend() {
      suspended = true
      if (timer !== undefined) {
        cancel()
        observed = undefined
      }
    },
    /**
     * Schedule a debounced write when the document capture key changes.
     * @param options - Capture of the current committed document.
     * @param options.key - Identity of the persisted document content.
     */
    observe({ key }: DocumentCapture) {
      suspended = false
      if (disposed || key === observed) return
      observed = key
      cancel()
      // A rolled-back transaction returning to the captured state needs no write.
      if (key !== recovered || session.revision > 0) timer = setTimeout(write, 1000)
    },
    retry: write,
    /** Start a recovery session for the replacement document and clear prior errors. */
    replace() {
      cancel()
      suspended = false
      session = { id: generateId(), createdAt: new Date().toISOString(), revision: 0 }
      observed = recovered = capture().key
      if (!disposed) reportError(null)
    },
    /** Cancel pending writes and ignore results from writes already in flight. */
    dispose() {
      disposed = true
      cancel()
    },
  }
}
