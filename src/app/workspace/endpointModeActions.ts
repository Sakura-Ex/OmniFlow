import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import {
  prepareEndpointModeBatch,
  type EndpointModeBatchInput,
  type EndpointModeBatchPreview,
} from '@/features/calculation/batchEndpointModes'

/** Capture the endpoint inputs and writer used by one synchronous preparation stage.
 * @returns Authoritative domain inputs and the Canvas policy writer.
 */
function captureEndpointModeBatchContext() {
  const canvas = useCanvasStore.getState(),
    registry = useGlobalResourceTable.getState()
  const input: EndpointModeBatchInput = {
    nodes: canvas.nodes,
    edges: canvas.edges,
    configuration: canvas.networkConfiguration,
    environment: useSettingsStore.getState().units,
    registry: {
      categories: registry.categories,
      overrides: registry.overrides,
      entries: registry.entries,
    },
  }
  return { input, setNetworkConfiguration: canvas.setNetworkConfiguration }
}

/** Commit the entire reviewed endpoint change through existing document history.
 * @param preview - Reviewed mode and applicable endpoint scope.
 * @param context - Application session and rollback-capable transaction.
 * @param context.identity - Document identity captured with the draft.
 * @param context.getDocumentIdentity - Current document identity.
 * @param context.commit - Existing document transaction.
 * @returns Fresh post-commit configuration, or refusal retaining the original draft and graph.
 */
export function commitEndpointModeBatch(
  preview: EndpointModeBatchPreview,
  {
    identity,
    getDocumentIdentity,
    commit,
  }: {
    identity: unknown
    /** Read the active document session token. */
    getDocumentIdentity: () => unknown
    /**
     * Commit authorized endpoint mode changes in history.
     * @param action - Canvas mutation to record as one edit.
     */
    commit: (action: () => void) => void
  },
):
  | { ok: true; configuration: EndpointModeBatchInput['configuration'] }
  | { ok: false; reason: 'stale' | 'invalid'; message?: string } {
  if (identity !== getDocumentIdentity()) return { ok: false, reason: 'stale' }
  const current = captureEndpointModeBatchContext()
  const result = prepareEndpointModeBatch(preview, preview.mode, current.input)
  if (!result.ok) return result
  try {
    if (result.changed) commit(() => current.setNetworkConfiguration(result.configuration))
    return { ok: true, configuration: useCanvasStore.getState().networkConfiguration }
  } catch (failure) {
    return { ok: false, reason: 'invalid', message: String(failure) }
  }
}
