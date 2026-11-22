import { create } from 'zustand'
import { NODE_DISPLAY_MODES, type NodeDisplayMode } from '@/common/types/nodeDisplay'

const storageKey = 'omniflow.ui.nodeDisplayMode'

/** Read the last explicit choice without requiring browser storage.
 * @returns The local preference or the first-use compact mode.
 */
function readPreference(): NodeDisplayMode {
  try {
    const saved = globalThis.localStorage?.getItem(storageKey)
    return NODE_DISPLAY_MODES.find(mode => mode === saved) ?? 'compact'
  } catch {
    return 'compact'
  }
}

/** Presentation is excluded from calculation identity and restored with document history without changing the saved preference. */
interface NodeDisplayState {
  mode: NodeDisplayMode
  selectMode: (mode: NodeDisplayMode) => void
  restoreMode: (mode?: NodeDisplayMode) => void
}

export const useNodeDisplayStore = create<NodeDisplayState>(set => ({
  mode: readPreference(),
  /**
   * Activate a node display mode and persist it when storage is available.
   * @param mode - Node display mode selected by the user.
   */
  selectMode: mode => {
    try {
      globalThis.localStorage?.setItem(storageKey, mode)
    } catch {
      /* Blocked storage must not prevent a view change. */
    }
    set({ mode })
  },
  /**
   * Restore a document's node display mode with the saved preference as the fallback.
   * @param mode - Document mode, if present.
   * @returns {void} Updates the view state.
   */
  restoreMode: mode => set({ mode: mode ?? readPreference() }),
}))
