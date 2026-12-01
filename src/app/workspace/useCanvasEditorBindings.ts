import { useCallback, useMemo } from 'react'
import type { CanvasScene } from './CanvasScene'
import type { useWorkspace } from './useWorkspace'

/** Editor contexts wired to active application capabilities. */
type EditorBindings = {
  [
    Key in 'planning' | 'networkInspector' | 'recipeEditor' | 'endpointEditor' | 'nodeData'
  ]: NonNullable<Parameters<typeof CanvasScene>[0][Key]>
}

/** Existing command and editor owners used by the canvas card contexts. */
type EditorActions = {
  openProperties: ReturnType<typeof useWorkspace>['openProperties']
  openSettings: () => void
  clearProblemLocation: () => void
  inspectNetwork: EditorBindings['networkInspector']
  autoFillEndpoints: EditorBindings['recipeEditor']['onAutoFill']
  updateNodeData: EditorBindings['nodeData']['updateNodeData']
}

/** Bind stable context values while the canvas rerenders with live geometry.
 * @param actions - Existing guarded workspace and editor actions.
 * @returns Context capabilities consumed by canvas cards.
 */
export function useCanvasEditorBindings(actions: EditorActions): EditorBindings {
  const {
    openProperties,
    openSettings,
    clearProblemLocation,
    inspectNetwork,
    autoFillEndpoints,
    updateNodeData,
  } = actions
  const planning = useCallback<EditorBindings['planning']>(
    id => {
      if (id) openProperties(id, 'boundaries')
      else openSettings()
    },
    [openProperties, openSettings],
  )
  const networkInspector = useCallback<EditorBindings['networkInspector']>(
    (nodeId, portId) => {
      clearProblemLocation()
      inspectNetwork(nodeId, portId)
    },
    [clearProblemLocation, inspectNetwork],
  )
  const recipeEditor = useMemo<EditorBindings['recipeEditor']>(
    () => ({
      onEdit: id => openProperties(id, 'recipe', 'window'),
      onAutoFill: autoFillEndpoints,
    }),
    [openProperties, autoFillEndpoints],
  )
  const endpointEditor = useMemo<EditorBindings['endpointEditor']>(
    () => ({ onEdit: id => openProperties(id, 'resources') }),
    [openProperties],
  )
  const nodeData = useMemo(() => ({ updateNodeData }), [updateNodeData])
  return { planning, networkInspector, recipeEditor, endpointEditor, nodeData }
}
