import { useEffect } from 'react'
import { useUpdateNodeInternals } from 'reactflow'

/**
 * Bridge component that exposes the ReactFlow `updateNodeInternals` function
 * via a callback so parent components can invoke it imperatively.
 *
 * @param _ - Component props.
 * @param _.onReady - Callback receiving the `updateNodeInternals` function.
 * @returns A null render.
 */
export function UpdateInternalsBridge({
  onReady,
}: {
  onReady: (fn: (nodeId: string) => void) => void
}) {
  const updateNodeInternals = useUpdateNodeInternals()
  useEffect(() => {
    onReady(updateNodeInternals)
  }, [updateNodeInternals, onReady])
  return null
}
