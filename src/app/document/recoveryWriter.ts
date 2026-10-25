import { documentKey } from '@/common/utils/saveBaseline'
import { generateId } from '@/common/utils/id'
import type { PersistedCanvasDocument } from '@/features/file-io/canvasDocument'
import { saveDocumentRecovery } from '@/features/file-io/documentRecovery'

/** Debounce committed document inputs and isolate recovery writes by document session.
 * @param capture - Capture the complete current document after synchronous edits settle.
 * @param reportError - Publish only the latest session's write outcome.
 * @returns Input observation, explicit retry and lifecycle controls.
 */
export function createRecoveryWriter(capture: () => PersistedCanvasDocument, reportError: (error: string | null) => void) {
  let session = { id: generateId(), createdAt: new Date().toISOString(), revision: 0 }
  let observed = documentKey(capture())
  let recovered = observed
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  const cancel = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined }
  const write = () => {
    cancel()
    if (disposed) return
    const owner = session
    // A failed capture is still a newer attempt: older writes cannot clear its error.
    const revision = ++owner.revision
    const fail = (error: unknown) => {
      if (disposed || owner !== session || revision !== owner.revision) return
      reportError(error instanceof Error ? error.message : String(error))
    }
    let document: PersistedCanvasDocument
    let key: string
    try {
      document = capture()
      key = documentKey(document)
    } catch (error) { fail(error); return }
    observed = key
    void saveDocumentRecovery({ id: owner.id, createdAt: owner.createdAt, updatedAt: new Date().toISOString(), reason: 'automatic', revision, document }).then(() => {
      if (disposed || owner !== session || revision !== owner.revision) return
      recovered = key
      reportError(null)
    }, fail)
  }
  return {
    observe(document: PersistedCanvasDocument) {
      const key = documentKey(document)
      if (disposed || key === observed) return
      observed = key
      cancel()
      // A rolled-back transaction returning to the captured state needs no write.
      if (key !== recovered || session.revision > 0) timer = setTimeout(write, 1000)
    },
    retry: write,
    replace() {
      cancel()
      session = { id: generateId(), createdAt: new Date().toISOString(), revision: 0 }
      observed = recovered = documentKey(capture())
      if (!disposed) reportError(null)
    },
    dispose() { disposed = true; cancel() },
  }
}
