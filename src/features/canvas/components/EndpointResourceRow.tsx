import { useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { classNames } from '@/common/components/classNames'
import { t, useTranslation } from '@/common/i18n'
import type { NodeDisplayMode } from '@/common/types/nodeDisplay'
import type { UnitExpression } from '@/common/types/units'
import type { UnitSystem } from '@/common/units/UnitSystem'
import { formatOpExRate } from '@/common/utils/format'
import { useBoundaryCommit } from '@/features/calculation/contexts/PlanningEditorContext'
import { changeEndpointBoundaryAmount } from '@/features/calculation/endpointBoundary'
import type { Boundary } from '@/features/calculation/networkConfig'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { EndpointConditionField } from './EndpointConditionField'
import { NodeQuantity, NodeResourceRow } from './nodes/NodeResource'
import styles from './EndpointNode.module.css'

/** One port retains its own numeric draft and actual-throughput evidence. */
type EndpointResourceRowProps = {
  nodeId: string
  portId: string
  name: string
  boundary?: Boundary
  editableFlow: boolean
  actual?: number
  units: UnitSystem
  expression: UnitExpression
  suffix: string
  target: boolean
  mode: NodeDisplayMode
  identity: ReactNode
  policy: ReactNode
  port: ReactNode
  color: string
}

/** Commit only confirmed quantities; automatic modes display actual flow rather than a limit.
 * @param props - Current port policy, numeric evidence and display-unit context.
 * @returns Compact numeric field with Enter/blur commit and Escape cancellation.
 */
export function EndpointResourceRow(props: EndpointResourceRowProps) {
  useTranslation()
  const {
    nodeId,
    portId,
    name,
    boundary,
    editableFlow,
    actual,
    units,
    expression,
    suffix,
    target,
  } = props
  const status = useCanvasStore(state => state.calculationStatus)
  const commit = useBoundaryCommit()
  const [draft, setDraft] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const errorId = useId()
  const cancelBlur = useRef(false)
  const hasGoal = boundary?.kind === 'delivery' && ['at_least', 'exact'].includes(boundary.mode)
  const quantity =
    boundary?.kind === 'source' ? boundary.capacity : hasGoal ? boundary.amount : null
  const editable = editableFlow && quantity != null
  /**
   * Format a boundary amount in the active unit expression.
   * @param amount - Canonical flow rate or quantity, according to the current port semantics.
   * @returns Numeric display text for the current unit expression.
   */
  const display = (amount: number) =>
    formatOpExRate(
      editableFlow
        ? units.fromRate(amount, expression, 'rate_per_sec')
        : amount / units.registry.normalize(expression).scale,
    )
  const missing = hasGoal && actual !== undefined ? Math.max(0, boundary.amount - actual) : 0
  const insufficient = missing > Math.max(1, quantity ?? 0) * 1e-7
  const verified = status === 'success' || status === 'feasible'
  const met =
    actual !== undefined &&
    hasGoal &&
    (boundary.mode === 'exact'
      ? Math.abs(actual - boundary.amount) <= Math.max(1, boundary.amount) * 1e-7
      : !insufficient)
  const actualDescription = t('canvas.actual', {
    p0: actual === undefined ? '—' : display(actual),
    p1: suffix,
  })
  const fieldLabel =
    boundary?.kind === 'delivery'
      ? t(boundary.mode === 'exact' ? 'canvas.fixed_output_exact' : 'canvas.demand_minimum')
      : t('canvas.supply_limit')
  const relation = boundary?.kind === 'delivery' ? (boundary.mode === 'exact' ? '=' : '≥') : '≤'
  const outcome =
    target && hasGoal
      ? !verified || actual === undefined
        ? 'unverified'
        : met
          ? 'met'
          : 'unmet'
      : undefined
  const outcomeDescription =
    outcome === 'met'
      ? t('canvas.targetMet')
      : outcome === 'unmet'
        ? t('canvas.targetUnmet')
        : outcome === 'unverified'
          ? t('canvas.targetUnverified')
          : ''
  const title =
    actualDescription +
    (outcomeDescription ? ` · ${outcomeDescription}` : '') +
    (editable ? `；${fieldLabel} ${display(quantity)} ${suffix}` : '') +
    (verified && insufficient ? t('canvas.shortfall', { p0: display(missing), p1: suffix }) : '')
  /** Validate and commit the edited quantity unless blur was cancelled. */
  const confirm = () => {
    if (cancelBlur.current) {
      cancelBlur.current = false
      return
    }
    if (draft === null || !boundary || !editable) return
    const value = draft.trim() ? Number(draft) : NaN
    if (!Number.isFinite(value) || value < 0) {
      setInvalid(true)
      return
    }
    try {
      const canonical = units.toRate(value, expression, 'rate_per_sec', 1)
      const next = changeEndpointBoundaryAmount(boundary, canonical)
      commit(nodeId, portId, next)
      setDraft(null)
      setInvalid(false)
    } catch {
      setInvalid(true)
    }
  }
  const condition = editable ? (
    <EndpointConditionField
      title={fieldLabel}
      relation={relation}
      label={`${name} ${fieldLabel} ${suffix}`}
      errorId={invalid ? errorId : undefined}
      value={draft ?? String(units.fromRate(quantity, expression, 'rate_per_sec'))}
      onChange={text => {
        cancelBlur.current = false
        setInvalid(false)
        setDraft(text)
      }}
      onConfirm={confirm}
      onCancel={() => {
        cancelBlur.current = true
        setDraft(null)
        setInvalid(false)
      }}
    />
  ) : undefined
  return (
    <NodeResourceRow
      className={classNames(styles.port, editable && styles.editablePort)}
      mode={props.mode}
      style={{ '--port-color': props.color } as CSSProperties}
      identity={props.identity}
      actual={
        <div
          className={classNames(styles.quantities, 'nodrag nopan')}
          data-editable={editable || undefined}
          onClick={event => event.stopPropagation()}
        >
          <NodeQuantity
            value={actual === undefined ? '—' : display(actual)}
            title={`${name} · ${title}`}
            outcome={outcome}
            emphasis="primary"
          />
          {condition}
          <span className={styles.unit} title={suffix}>
            {suffix}
          </span>
        </div>
      }
      actualInCompact
      policy={props.policy}
      feedback={
        invalid ? (
          <span id={errorId} className={styles.fieldError} role="alert">
            {t('canvas.invalidQuantity')}
          </span>
        ) : undefined
      }
      port={props.port}
    />
  )
}
