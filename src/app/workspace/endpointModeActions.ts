import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import {
  prepareEndpointModeBatch,
  type EndpointModeBatchInput,
  type EndpointModeBatchPreview,
} from '@/features/calculation/batchEndpointModes'

/** Read authoritative inputs, optionally projecting the accepted workspace selection.
 * @param selection - Accepted selection identity; omitted for actual commit checks.
 * @returns Explicit domain inputs without changing stores.
 */
function readEndpointModeBatchInput(selection?: string): EndpointModeBatchInput {
  const canvas = useCanvasStore.getState(),
    registry = useGlobalResourceTable.getState()
  const selected = selection ? (JSON.parse(selection) as [string[], string[]]) : null
  return {
    nodes: selected
      ? canvas.nodes.map(node => ({ ...node, selected: selected[0].includes(node.id) }))
      : canvas.nodes,
    edges: selected
      ? canvas.edges.map(edge => ({ ...edge, selected: selected[1].includes(edge.id) }))
      : canvas.edges,
    configuration: canvas.networkConfiguration,
    environment: useSettingsStore.getState().units,
    registry: {
      categories: registry.categories,
      overrides: registry.overrides,
      entries: registry.entries,
    },
  }
}

/** Commit the entire reviewed endpoint change through existing document history.
 * @param preview - Reviewed mode and applicable endpoint scope.
 * @param context - Application session and rollback-capable transaction.
 * @param context.identity - Document identity captured with the draft.
 * @param context.getDocumentIdentity - Current document identity.
 * @param context.commit - Existing document transaction.
 * @returns Success, or refusal retaining the original draft and graph.
 */
export function commitEndpointModeBatch(
  preview: EndpointModeBatchPreview,
  {
    identity,
    getDocumentIdentity,
    commit,
  }: {
    identity: unknown
    getDocumentIdentity: () => unknown
    commit: (action: () => void) => void
  },
): { ok: true } | { ok: false; reason: 'stale' | 'invalid'; message?: string } {
  if (identity !== getDocumentIdentity()) return { ok: false, reason: 'stale' }
  const result = prepareEndpointModeBatch(preview, preview.mode, readEndpointModeBatchInput())
  if (!result.ok) return result
  try {
    if (result.changed)
      commit(() => useCanvasStore.getState().setNetworkConfiguration(result.configuration))
    return { ok: true }
  } catch (failure) {
    return { ok: false, reason: 'invalid', message: String(failure) }
  }
}
