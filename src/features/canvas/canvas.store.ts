import { create } from 'zustand'
import { createResultSlice } from './store/result.slice'
import { createDocumentSlice } from './store/document.slice'
import type { CanvasStore } from './canvas.store.types'

export type { CanvasStore } from './canvas.store.types'

/** Zustand store managing all canvas state, including nodes, edges, viewport, calculation results, and derived data. */
export const useCanvasStore = create<CanvasStore>((set, get, store) => ({
  ...createResultSlice(set, get, store),
  ...createDocumentSlice(set, get, store),
  viewport: { x: 0, y: 0, zoom: 1 },
  isDirty: false,
  canvasId: null,
  projectId: null,
  markDirty: () => set({ isDirty: true }),
}))
