import { flushSync } from 'react-dom'
import type { DocumentSlice } from './store/document.types'

/**
 * Flush the empty graph through React Flow's effect-driven store before replacing the
 * unit environment. Mounted nodes otherwise use old node data with the incoming units.
 * @param graph - Controlled graph setters. Clearing membership also prunes the old
 * groups and network policies, so install the target document inputs afterward.
 */
export function detachRenderedGraph(graph: Pick<DocumentSlice, 'setNodes' | 'setEdges'>): void {
  flushSync(() => {
    graph.setNodes([])
    graph.setEdges([])
  })
}
