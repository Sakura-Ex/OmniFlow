import type { DocumentSlice } from './store/document.types'
import type { ResultSlice } from './store/result.types'
import type { ViewSlice } from './store/view.types'
import type { SessionSlice } from './store/session.types'

/** Root state and actions for the single canvas Zustand store. */
export type CanvasStore = DocumentSlice & ResultSlice & ViewSlice & SessionSlice
