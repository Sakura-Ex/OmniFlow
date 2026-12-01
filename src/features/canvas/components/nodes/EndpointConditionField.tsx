import { classNames } from '@/common/components/classNames'
import styles from './EndpointNode.module.css'

/** Render the controlled quantity field for an endpoint boundary.
 * @param props - Visible relation, accessible field state and editing callbacks.
 * @param props.title - Boundary condition label shown on hover.
 * @param props.relation - Comparison symbol for the active boundary mode.
 * @param props.label - Accessible label including the resource, condition and unit.
 * @param props.errorId - ID of the active validation message, when present.
 * @param props.value - Current draft or the confirmed quantity in display units.
 * @param props.onChange - Update the pending input text.
 * @param props.onConfirm - Validate and commit the current draft on blur.
 * @param props.onCancel - Discard the draft and suppress the following blur commit.
 * @returns The condition field displayed beside the verified quantity.
 */
export function EndpointConditionField({
  title,
  relation,
  label,
  errorId,
  value,
  onChange,
  onConfirm,
  onCancel,
}: {
  title: string
  relation: string
  label: string
  errorId?: string
  value: string
  onChange: (text: string) => void
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <label className={classNames(styles.field, errorId && styles.insufficient)} title={title}>
      <span aria-hidden="true">{relation}</span>
      <input
        type="text"
        inputMode="decimal"
        aria-invalid={errorId ? true : undefined}
        aria-label={label}
        aria-describedby={errorId}
        value={value}
        onChange={event => onChange(event.target.value)}
        onBlur={onConfirm}
        onKeyDown={event => {
          if (event.key === 'Enter') {
            event.preventDefault()
            event.currentTarget.blur()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            onCancel()
            event.currentTarget.blur()
          }
        }}
      />
    </label>
  )
}
