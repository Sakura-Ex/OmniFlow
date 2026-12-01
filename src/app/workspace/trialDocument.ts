import { captureNetworkInput } from '@/features/canvas/networkInput'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { calculationDocumentKey } from '@/features/calculation/calculationSession'
import {
  prepareConstraintTrialGroup,
  type ConstraintChange,
} from '@/features/calculation/constraintTrial'
import type { NetworkCompileInput } from '@/features/calculation/networkCompiler'

/** Capture a detached calculation baseline and its edit revision.
 * @returns Independent domain inputs tied to the current document revision.
 */
export function captureTrialInput(): NetworkCompileInput {
  const { input, documentRevision } = captureNetworkInput()
  return structuredClone({
    ...input,
    requestId: 'trial-preview',
    documentRevision,
  })
}

/** Compare calculation inputs while preserving selection and viewport freedom.
 * @param input - Trial's captured baseline.
 * @returns Whether the current document still matches the baseline.
 */
export function isTrialInputCurrent(input: NetworkCompileInput): boolean {
  return matchesTrialInput(input, captureNetworkInput())
}

/** Match one fresh stage capture against the retained trial baseline.
 * @param input - Detached trial baseline.
 * @param capture - Complete input and revision captured together for the current stage.
 * @returns Whether both calculation content and revision still match.
 */
function matchesTrialInput(
  input: NetworkCompileInput,
  capture: ReturnType<typeof captureNetworkInput>,
): boolean {
  const { input: current, documentRevision } = capture
  return (
    input.documentRevision === documentRevision &&
    calculationDocumentKey(
      input.nodes,
      input.edges,
      input.recipes,
      input.configuration,
      input.environment,
    ) ===
      calculationDocumentKey(
        current.nodes,
        current.edges,
        current.recipes,
        current.configuration,
        current.environment,
      )
  )
}

/** Apply reviewed parameter changes through the application's rollback-capable history transaction.
 * @param input - Baseline whose identity must still match.
 * @param changes - Reviewed bound changes to apply as one transaction.
 * @param commit - Application document transaction, invoked only after validation.
 * @returns Applied or stale; validation/transaction errors propagate without a partial candidate.
 */
export function applyConstraintTrial(
  input: NetworkCompileInput,
  changes: ConstraintChange[],
  commit: (action: () => void) => void,
): 'applied' | 'stale' {
  if (!isTrialInputCurrent(input)) return 'stale'
  const candidate = prepareConstraintTrialGroup(input, changes, 'trial-apply')
  const configuration = candidate.input.configuration
  if (!configuration) throw new Error('Trial candidate is missing its network configuration')
  commit(() => {
    const current = captureNetworkInput()
    if (!matchesTrialInput(input, current)) throw new Error('Trial baseline changed before commit')
    // Only one authoritative store write; keep current geometry, selection and unrelated presentation.
    useCanvasStore.setState({
      networkConfiguration: configuration,
      nodes: changes.some(change => change.kind === 'splitter')
        ? current.input.nodes.map(node => {
            const change = changes.find(item => item.kind === 'splitter' && item.nodeId === node.id)
            return change && node.type === 'splitterNode'
              ? { ...node, data: { ...node.data, capacity: change.upper } }
              : node
          })
        : current.input.nodes,
      isDirty: true,
    })
  })
  return 'applied'
}
