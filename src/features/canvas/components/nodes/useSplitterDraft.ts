import { t } from '@/common/i18n'
import { useState } from 'react'
import { SplitterNodeDataSchema, type SplitterNodeData } from '@/common/schemas/splitter.schema'
import { stripCalculationResults } from '@/common/utils/calculationState'
import {
  normalizeSplitterWeights,
  splitterAllocationKey,
  splitterWeightDrafts,
  type NormalizedSplitterWeights,
} from '../../splitterWeights'

/** Committed splitter allocation with verified port throughputs attached by the calculation owner. */
export type SplitterNodeDataWithThroughputs = SplitterNodeData & {
  port_throughputs?: Record<string, number>
}

/** Editing state and staged actions for one splitter's allocation draft. */
export interface SplitterDraft {
  advanced: boolean
  dirty: boolean
  error: string
  shown: SplitterNodeDataWithThroughputs
  shownWeights: Record<string, string>
  normalized: NormalizedSplitterWeights
  weightError: string
  change: (next: SplitterNodeData) => void
  changeWeight: (portId: string, value: string) => void
  setResource: (field: 'id' | 'category', value: string) => void
  toggleAdvanced: () => void
  cancel: () => void
  save: () => void
}

/** Stage and commit one splitter's branch allocation while retaining the last valid draft.
 * @param props - Splitter identity, committed data and the document writer.
 * @param props.id - Persistent splitter identity.
 * @param props.data - Serializable allocation and verified port throughputs.
 * @param props.updateNodeData - Document writer that commits a schema-validated draft.
 * @returns Draft visibility, validation state and the staged editing actions.
 */
export function useSplitterDraft({
  id,
  data,
  updateNodeData,
}: {
  id: string
  data: SplitterNodeDataWithThroughputs
  updateNodeData: (nodeId: string, nextData: Record<string, unknown>) => void
}): SplitterDraft {
  const [advanced, setAdvanced] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [draft, setDraft] = useState(() => stripCalculationResults(data))
  const [error, setError] = useState('')
  const allocationKey = splitterAllocationKey(data.outputs)
  const [retainedWeights, setRetainedWeights] = useState(() => ({
    key: allocationKey,
    values: splitterWeightDrafts(data.outputs),
  }))
  const committedWeights =
    retainedWeights.key === allocationKey
      ? retainedWeights.values
      : splitterWeightDrafts(data.outputs)
  const [weights, setWeights] = useState(committedWeights)
  const shownWeights = dirty || advanced ? weights : committedWeights
  const shown = dirty || advanced ? draft : data
  /**
   * Stage an edited splitter definition and mark it dirty.
   * @param next - Replacement draft definition for the splitter.
   */
  const change = (next: SplitterNodeData) => {
    if (!dirty && !advanced) setWeights(committedWeights)
    setDraft(next)
    setDirty(true)
    setError('')
  }
  /**
   * Stage a branch weight while retaining the current splitter definition.
   * @param portId - Stable output port ID.
   * @param value - Raw weight text, retained until draft validation.
   */
  const changeWeight = (portId: string, value: string) => {
    if (!dirty && !advanced) setDraft(stripCalculationResults(data))
    setWeights({ ...shownWeights, [portId]: value })
    setDirty(true)
    setError('')
  }
  /**
   * Apply the chosen resource field across the splitter ports.
   * @param field - Resource identity field to edit.
   * @param value - New resource ID or category, according to field.
   * @returns No value.
   */
  const setResource = (field: 'id' | 'category', value: string) =>
    change({
      ...shown,
      input: { ...shown.input, [field]: value },
      outputs: shown.outputs.map(output => ({ ...output, [field]: value })),
    })
  /** Close the draft with the committed definition and its displayed weights.
   * @param next - Validated splitter definition after save or cancellation.
   * @param values - Weight text corresponding to the committed outputs.
   */
  const closeEditor = (next: SplitterNodeData, values: Record<string, string>) => {
    setDraft(next)
    setWeights(values)
    setDirty(false)
    setAdvanced(false)
    setError('')
  }
  /** Restore committed splitter values and clear the draft state.
   * @returns No value.
   */
  const cancel = () => closeEditor(stripCalculationResults(data), committedWeights)
  /** Open or close the advanced editor from the committed definition.
   * @returns No value.
   */
  const toggleAdvanced = () => {
    if (!dirty) {
      setDraft(stripCalculationResults(data))
      setWeights(committedWeights)
    }
    setAdvanced(!advanced)
    setError('')
  }
  const normalized = normalizeSplitterWeights(
    shown.outputs.map(output => {
      const value = shownWeights[output.portId] ?? '0'
      return value.trim() ? Number(value) : NaN
    }),
  )
  const weightError = normalized.ok
    ? ''
    : t(
        normalized.reason === 'zero'
          ? 'canvas.weights_zero'
          : normalized.reason === 'precision'
            ? 'canvas.weights_precision'
            : 'canvas.weights_invalid',
      )
  /** Validate and commit the normalized weights and splitter definition. */
  const save = () => {
    if (!normalized.ok) {
      setError(weightError)
      return
    }
    const weightsChanged =
      shown.outputs.length !== data.outputs.length ||
      shown.outputs.some(
        (output, index) =>
          output.portId !== data.outputs[index]?.portId ||
          shownWeights[output.portId] !== committedWeights[output.portId],
      )
    const next = {
      ...stripCalculationResults(shown),
      outputs: shown.outputs.map((output, index) => ({
        ...output,
        ratio: weightsChanged ? normalized.ratios[index] : output.ratio,
      })),
    }
    const parsed = SplitterNodeDataSchema.safeParse(next)
    if (!parsed.success) {
      setError(
        parsed.error.issues
          .map(issue =>
            issue.message === 'Splitter ratios must sum to one'
              ? t('canvas.ratios_must_total_100')
              : issue.message,
          )
          .join('; '),
      )
      return
    }
    updateNodeData(id, parsed.data)
    const values = Object.fromEntries(
      shown.outputs.map(output => [output.portId, shownWeights[output.portId] ?? '0']),
    )
    setRetainedWeights({ key: splitterAllocationKey(parsed.data.outputs), values })
    closeEditor(parsed.data, values)
  }
  return {
    advanced,
    dirty,
    error,
    shown,
    shownWeights,
    normalized,
    weightError,
    change,
    changeWeight,
    setResource,
    toggleAdvanced,
    cancel,
    save,
  }
}
