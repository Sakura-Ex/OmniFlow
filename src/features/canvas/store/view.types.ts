/** Whole-graph selection intent, applied to the current graph at invocation. */
export type CanvasSelection =
  | { type: 'all' | 'none' | 'invert' }
  | { type: 'explicit'; nodeIds: readonly string[]; edgeIds: readonly string[] }

/** Canvas presentation state; live React Flow navigation retains its own owner. */
export type ViewSlice = {
  /** Current viewport position and zoom level. */
  viewport: { x: number; y: number; zoom: number }
  /** Atomically change selection flags while retaining document and result fields. */
  setSelection: (selection: CanvasSelection) => void
}
