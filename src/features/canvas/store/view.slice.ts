import type { StateCreator } from 'zustand'
import type { CanvasStore } from '../canvas.store.types'
import type { ViewSlice } from './view.types'

/**
 * Compose viewport metadata with an independent default for each store initialization.
 * @returns Initial viewport metadata for the shared canvas store.
 */
export const createViewSlice: StateCreator<CanvasStore, [], [], ViewSlice> = () => ({
  viewport: { x: 0, y: 0, zoom: 1 },
})
