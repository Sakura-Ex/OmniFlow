import { useEffect, useRef } from 'react'
import { useNodesInitialized, useReactFlow, useStore, type Node } from 'reactflow'

/** Fit a replacement graph once its actual nodes and measured bounds reach ReactFlow.
 * @param props - Exact replacement nodes and completion callback.
 * @param props.nodes - The nodes loaded into the controlled canvas.
 * @param props.onDone - Clear the pending fit after the new graph is fitted.
 * @returns No visual content; mount inside ReactFlow for a pending document load.
 */
export function FitLoadedGraph({ nodes, onDone }: { nodes: Node[]; onDone: () => void }) {
  const initialized = useNodesInitialized({ includeHiddenNodes: true })
  const { fitView } = useReactFlow()
  const done = useRef(false)
  const ready = useStore(
    state =>
      state.nodeInternals.size === nodes.length &&
      nodes.every(expected => {
        const actual = state.nodeInternals.get(expected.id)
        return (
          actual &&
          actual.position.x === expected.position.x &&
          actual.position.y === expected.position.y &&
          !!actual.width &&
          !!actual.height
        )
      }) &&
      !!state.d3Zoom &&
      !!state.d3Selection &&
      state.width > 0 &&
      state.height > 0,
  )
  useEffect(() => {
    if (done.current || !ready || (nodes.length > 0 && !initialized)) return
    if (nodes.length > 0 && !fitView({ padding: 0.2, maxZoom: 1 })) return
    done.current = true
    onDone()
  }, [fitView, initialized, nodes, onDone, ready])
  return null
}
