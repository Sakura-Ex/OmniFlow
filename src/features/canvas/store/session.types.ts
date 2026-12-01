/** Canvas bookkeeping; saved identity and recovery remain with useDocumentSession. */
export type SessionSlice = {
  /** Whether the canvas has unsaved changes. */
  isDirty: boolean
  /** The loaded canvas document ID from the database, or `null`. */
  canvasId: string | null
  /** The owning project ID, or `null`. */
  projectId: string | null
  /** Publish the session's dirty status, preserving state for an unchanged value. */
  setDirty: (dirty: boolean) => void
}
