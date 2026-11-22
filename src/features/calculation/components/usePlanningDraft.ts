import { useState } from 'react'
import { t } from '@/common/i18n'
import { useDraftState } from '@/common/components/DraftStateContext'
import { useEditorDraft } from '@/common/components/EditorDraftContext'
import { useDocumentEdit } from '@/common/components/DocumentEditContext'
import { documentKey } from '@/common/utils/saveBaseline'
import { errorMessage } from '@/common/utils/errorMessage'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { captureNetworkInput } from '@/features/canvas/networkInput'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import {
  capturePlanningBaseline,
  planningConflict,
  planningScope,
  preparePlanningCommit,
} from '../planningDraft'
import type { GraphPort } from '../graphPorts'
import type { NetworkConfiguration, NetworkPortConfiguration } from '../networkConfig'
import { supplyUnconnectedInputs } from '../inputSupply'

/** Own a planning draft from capture through conflict detection, discard and commit.
 * @param nodeId - Optional focused node whose policies may be edited.
 * @param onSaved - Host action after the draft has been accepted and refreshed.
 * @returns Draft values, edit operations and lifecycle state for the planning editor.
 */
export function usePlanningDraft(nodeId: string | undefined, onSaved?: () => void) {
  const commitEdit = useDocumentEdit()
  const liveNodes = useCanvasStore(s => s.nodes)
  const liveEdges = useCanvasStore(s => s.edges)
  const liveRecipes = useRecipeStore(s => s.recipes)
  const liveEnvironment = useSettingsStore(s => s.units)
  const committed = useCanvasStore(state => state.networkConfiguration)
  const setNetworkConfiguration = useCanvasStore(state => state.setNetworkConfiguration)
  const [baseline, setBaseline] = useState(() =>
    capturePlanningBaseline(captureNetworkInput().input, nodeId),
  )
  const [draft, setDraft] = useState(() => structuredClone(baseline.inputs.configuration))
  const conflict = planningConflict(baseline, {
    nodes: liveNodes,
    edges: liveEdges,
    recipes: liveRecipes,
    environment: liveEnvironment,
    configuration: committed,
  })
  const dirty =
    documentKey(planningScope(draft, nodeId)) !==
    documentKey(planningScope(baseline.inputs.configuration, nodeId))
  useDraftState(dirty)
  const [applied, setApplied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Refresh the draft and reset its status.
   * @param wasApplied - Whether the current baseline follows an accepted save.
   */
  const refresh = (wasApplied: boolean) => {
    const next = capturePlanningBaseline(captureNetworkInput().input, nodeId)
    setBaseline(next)
    setDraft(structuredClone(next.inputs.configuration))
    setError(null)
    setApplied(wasApplied)
  }
  /**
   * Validate the draft against current input before committing.
   * @returns Whether the prepared configuration was committed.
   */
  const save = (): boolean => {
    const prepared = preparePlanningCommit(baseline, draft, captureNetworkInput().input)
    if (!prepared.ok) {
      setError(
        prepared.reason === 'invalid'
          ? (prepared.message ?? t('workspace.invalid'))
          : t(prepared.reason === 'missing' ? 'workspace.missing' : 'workspace.conflict'),
      )
      return false
    }
    try {
      if (dirty) commitEdit(() => setNetworkConfiguration(prepared.configuration))
      refresh(true)
      onSaved?.()
      return true
    } catch (failure) {
      setError(errorMessage(failure))
      return false
    }
  }
  /** Restore the latest committed planning inputs. */
  const discard = () => {
    refresh(false)
  }
  useEditorDraft({ dirty, save, discard })
  /**
   * Update one port policy in the editable draft.
   * @param key - Encoded node and port address.
   * @param value - Replacement port configuration.
   * @returns No value.
   */
  const patchPort = (key: string, value: NetworkPortConfiguration) =>
    setDraft(previous => ({ ...previous, ports: { ...previous.ports, [key]: value } }))
  /** Restore the default policy for an addressed port or remove an obsolete entry.
   * @param key - Encoded node and port address.
   */
  const restorePort = (key: string) => {
    setDraft(previous => {
      const ports = { ...previous.ports }
      Reflect.deleteProperty(ports, key)
      return { ...previous, ports }
    })
  }
  /** Merge changed machine fields into the latest draft.
   * @param id - Node owning the policy.
   * @param changes - Edited installation or operation fields.
   */
  const patchMachine = (id: string, changes: Partial<NetworkConfiguration['machines'][string]>) => {
    setDraft(previous => ({
      ...previous,
      machines: {
        ...previous.machines,
        [id]: {
          ...(previous.machines[id] ?? { installed: null, operatingUpper: null }),
          ...changes,
        },
      },
    }))
  }
  /** Add explicit supply to the selected inputs that remain eligible.
   * @param ports - Visible input ports in the selected group.
   */
  const supplyPorts = (ports: GraphPort[]) => {
    const { nodes, edges } = baseline.inputs
    setDraft(previous => supplyUnconnectedInputs(ports, nodes, edges, previous))
  }
  /** Enable the default machine objective or clear it.
   * @param enabled - Whether to minimize machine operation.
   */
  const toggleObjective = (enabled: boolean) => {
    setDraft(previous => ({
      ...previous,
      minimizeMachines: enabled ? { priority: 1, weight: 1, scale: 1 } : undefined,
    }))
  }
  /** Edit an objective field if the objective is still enabled.
   * @param field - Objective parameter to update.
   * @param value - Current numeric input.
   */
  const editObjective = (
    field: keyof NonNullable<NetworkConfiguration['minimizeMachines']>,
    value: number,
  ) => {
    setDraft(previous =>
      previous.minimizeMachines
        ? { ...previous, minimizeMachines: { ...previous.minimizeMachines, [field]: value } }
        : previous,
    )
  }
  return {
    inputs: baseline.inputs,
    draft,
    conflict,
    dirty,
    applied,
    error,
    save,
    discard,
    patchPort,
    restorePort,
    patchMachine,
    supplyPorts,
    toggleObjective,
    editObjective,
  }
}
