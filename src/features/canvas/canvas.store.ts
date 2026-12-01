import { create } from 'zustand'
import { createResultSlice } from './store/result.slice'
import { createDocumentSlice } from './store/document.slice'
import { createViewSlice } from './store/view.slice'
import { createSessionSlice } from './store/session.slice'
import type { CanvasStore } from './canvas.store.types'

export type { CanvasStore } from './canvas.store.types'

/** Zustand store managing all canvas state, including nodes, edges, viewport, calculation results, and derived data. */
export const useCanvasStore = create<CanvasStore>((set, get, store) => ({
  ...createResultSlice(set, get, store),
  ...createDocumentSlice(set, get, store),
  ...createViewSlice(set, get, store),
  ...createSessionSlice(set, get, store),
}))
