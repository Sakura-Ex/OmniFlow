/** Existing viewport metadata; live React Flow navigation retains its own owner. */
export type ViewSlice = {
  /** Current viewport position and zoom level. */
  viewport: { x: number; y: number; zoom: number }
}
