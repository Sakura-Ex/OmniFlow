/** Dependencies for a synchronous, semantic document history. */
interface HistoryOptions<T> {
  /** Capture the current state for the history timeline. */
  capture: () => T
  /**
   * Replace the current state with a history snapshot.
   * @param snapshot - State previously captured from the same owner.
   */
  restore: (snapshot: T) => void
  limit?: number
}

/**
 * Keep history mutations synchronous and independent of React scheduling.
 * @param options - Document capture/restore and bounded history capacity.
 * @param options.capture - Capture the authoritative document state.
 * @param options.restore - Restore a previously captured document.
 * @param options.limit - Maximum number of undo entries.
 * @returns A history controller with atomic commits and observable revision.
 */
export function createHistory<T>({ capture, restore, limit = 20 }: HistoryOptions<T>) {
  /** A history slot that can hold an undefined snapshot. */
  type Entry = { snapshot: T }
  let past: Entry[] = [],
    future: Entry[] = [],
    revision = 0
  const listeners = new Set<() => void>()
  /** Advance the history revision and notify subscribers. */
  const changed = () => {
    revision++
    listeners.forEach(listener => listener())
  }
  /**
   * Compare two history snapshots by their serialized contents.
   * @param a - First snapshot.
   * @param b - Second snapshot.
   * @returns Whether both snapshots have identical JSON representations.
   */
  const equal = (a: T, b: T) => JSON.stringify(a) === JSON.stringify(b)
  /**
   * Record the previous state and discard the redo branch after a change.
   * @param before - Snapshot captured before the mutation.
   */
  const record = (before: T) => {
    future = []
    const last = past.at(-1)
    if (!last || !equal(last.snapshot, before))
      past = [...past, { snapshot: before }].slice(-Math.max(1, limit))
    changed()
  }
  return {
    /**
     * Subscribe to history timeline changes.
     * @param listener - Callback called after history advances.
     * @returns Callback that unsubscribes the listener.
     */
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /**
     * Read the history revision for external store subscriptions.
     * @returns Current history revision number.
     */
    getRevision: () => revision,
    /**
     * Check whether a prior state can be restored.
     * @returns Whether the undo branch has a snapshot.
     */
    canUndo: () => past.length > 0,
    /**
     * Check whether a state can be reapplied after an undo.
     * @returns Whether the redo branch has a snapshot.
     */
    canRedo: () => future.length > 0,
    /**
     * Record the current state as an undo point before an external mutation.
     * @returns {void}
     */
    takeSnapshot: () => record(capture()),
    /**
     * Run a mutation and record it if the resulting state differs.
     * @param action - Synchronous mutation to run.
     */
    commit: (action: () => void) => {
      const before = capture()
      try {
        action()
      } catch (error) {
        restore(before)
        throw error
      }
      if (!equal(before, capture())) record(before)
    },
    /** Clear both history branches and notify subscribers. */
    clear: () => {
      past = []
      future = []
      changed()
    },
    /** Restore the previous snapshot and move the current state to the redo branch. */
    undo: () => {
      const target = past.at(-1)
      if (!target) return
      const current = capture()
      restore(target.snapshot)
      past = past.slice(0, -1)
      future = [{ snapshot: current }, ...future]
      changed()
    },
    /** Restore the next snapshot and move the current state to the undo branch. */
    redo: () => {
      const [target] = future
      if (!target) return
      const current = capture()
      restore(target.snapshot)
      future = future.slice(1)
      past = [...past, { snapshot: current }].slice(-Math.max(1, limit))
      changed()
    },
  }
}
