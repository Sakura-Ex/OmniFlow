import { create } from 'zustand'

const key = 'omniflow.ui.edgeLabels'

/** Read a local-only preference, retaining visible labels for existing users.
 * @returns Saved visibility or the visible default when storage is unavailable.
 */
function readPreference(): boolean {
  try {
    return globalThis.localStorage?.getItem(key) !== 'false'
  } catch {
    return true
  }
}

/** Edge visibility is independent of document state, history and calculation identity. */
export const useEdgeDisplayStore = create<{ showLabels: boolean; toggle: () => void }>(
  (set, get) => ({
    showLabels: readPreference(),
    /** Flip edge label visibility and persist the new preference when storage is available. */
    toggle: () => {
      const showLabels = !get().showLabels
      try {
        globalThis.localStorage?.setItem(key, String(showLabels))
      } catch {
        /* Visibility remains usable with blocked storage. */
      }
      set({ showLabels })
    },
  }),
)
