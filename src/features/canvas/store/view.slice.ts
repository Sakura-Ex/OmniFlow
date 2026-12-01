import type { StateCreator } from 'zustand'
import type { CanvasStore } from '../canvas.store.types'
import type { CanvasSelection, ViewSlice } from './view.types'

/** Apply selection flags without replacing unchanged objects or their data.
 * @param items - Current node or edge objects.
 * @param selection - Whole-graph selection intent.
 * @param ids - Explicit identities for this object kind.
 * @returns Current array for a no-op, otherwise the updated selection.
 */
function selectItems<T extends { id: string; selected?: boolean }>(
  items: T[],
  selection: CanvasSelection,
  ids: readonly string[],
): T[] {
  const selectedIds = new Set(ids)
  let next = items
  items.forEach((item, index) => {
    const selected =
      selection.type === 'explicit'
        ? selectedIds.has(item.id)
        : selection.type === 'invert'
          ? !item.selected
          : selection.type === 'all'
    if (item.selected === selected) return
    if (next === items) next = items.slice()
    next[index] = { ...item, selected }
  })
  return next
}

/**
 * Compose presentation state and atomic selection actions for the shared canvas store.
 * @param set - Update selection from one current Canvas state.
 * @returns Viewport metadata and the shared selection owner.
 */
export const createViewSlice: StateCreator<CanvasStore, [], [], ViewSlice> = set => ({
  viewport: { x: 0, y: 0, zoom: 1 },
  /**
   * Apply node and edge selection together against the current graph.
   * @param selection - Selection identities to apply to the current nodes and edges.
   * @returns No value.
   */
  setSelection: selection =>
    set(state => {
      const nodes = selectItems(
        state.nodes,
        selection,
        selection.type === 'explicit' ? selection.nodeIds : [],
      )
      const edges = selectItems(
        state.edges,
        selection,
        selection.type === 'explicit' ? selection.edgeIds : [],
      )
      return nodes === state.nodes && edges === state.edges ? state : { nodes, edges }
    }),
})
