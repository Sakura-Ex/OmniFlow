import { classNames } from '@/common/components/classNames'
import { useModalDialog } from '@/common/components/useModalDialog'
import { useTranslation } from '@/common/i18n'
import type { ClipboardPasteReview } from '@/features/file-io/hooks/useClipboard'
import type {
  UnitDefinition,
  PrefixDefinition,
  UnitExpression,
  UnitSnapshot,
} from '@/common/types/units'
import type { ClipboardConflictChoice } from '@/features/file-io/clipboardPastePlan'
import styles from './Workspace.module.css'

/** Display the captured symbols and integer powers without interpreting a unit ID as text.
 * @param expression - Declared derived-unit relationship.
 * @param environment - The side of the comparison that owns its symbols.
 * @returns A product of prefixed symbols and explicit powers.
 */
function expressionLabel(expression: UnitExpression, environment: UnitSnapshot): string {
  return (
    expression
      .map(factor => {
        const unit = environment.definitions.find(item => item.id === factor.baseUnitId)
        const prefix = environment.prefixes.find(item => item.id === factor.prefixId)
        return `${prefix?.symbol ?? ''}${unit?.symbol ?? factor.baseUnitId}${factor.exponent === 1 ? '' : `^${factor.exponent}`}`
      })
      .join(' · ') || '1'
  )
}

/** Review only actual shared-definition conflicts; missing dependencies need no approval.
 * @param props - Hook-owned plan, decisions, resolution and cancellation.
 * @returns A native modal using the workspace focus and Escape contract.
 */
export function ClipboardPasteDialog(props: ClipboardPasteReview) {
  const { t } = useTranslation()
  const { ref, onCancel: handleCancel } = useModalDialog({
    onRequestClose: props.onCancel,
    /**
     * Choose the initial focus target in the paste review dialog.
     * @param dialog - Mounted dialog element.
     * @returns First footer button, or null when there is no footer button.
     */
    initialFocus: dialog => dialog.querySelector<HTMLButtonElement>('footer button'),
  })
  const { plan, choices, resolved, error, changed, onChange, onConfirm, onCancel } = props
  /**
   * Render the fields used to compare conflicting clipboard definitions.
   * @param value - Definition value from the clipboard or current document.
   * @param environment - Unit snapshot providing symbols for derived expressions.
   * @param kind - Kind of definition being compared.
   * @returns A definition list with the shared fields and any unit-specific settings.
   */
  const definition = (
    value: UnitDefinition | PrefixDefinition,
    environment: UnitSnapshot,
    kind: 'unit' | 'prefix',
  ) => {
    const unit: UnitDefinition = value
    return (
      <dl className={styles.clipboardDefinition}>
        <div>
          <dt>{t('clipboard.symbol')}</dt>
          <dd>{value.symbol}</dd>
        </div>
        <div>
          <dt>{t('clipboard.scale')}</dt>
          <dd>{String(value.scale ?? 1)}</dd>
        </div>
        {kind === 'unit' && (
          <>
            <div>
              <dt>{t('clipboard.derived')}</dt>
              <dd>
                {unit.derived ? expressionLabel(unit.derived, environment) : t('clipboard.atomic')}
              </dd>
            </div>
            <div>
              <dt>{t('clipboard.offset')}</dt>
              <dd>{String(unit.offset ?? 0)}</dd>
            </div>
            <div>
              <dt>{t('clipboard.nativeRate')}</dt>
              <dd>{t(unit.nativeRate ? 'clipboard.nativeRateYes' : 'clipboard.nativeRateNo')}</dd>
            </div>
          </>
        )}
      </dl>
    )
  }
  return (
    <dialog
      ref={ref}
      className={classNames(styles.leaveDialog, styles.clipboardDialog)}
      aria-labelledby="clipboard-paste-title"
      onCancel={handleCancel}
    >
      <h3 id="clipboard-paste-title">{t('clipboard.reviewTitle')}</h3>
      <p>{t('clipboard.reviewDescription')}</p>
      {changed && <p role="status">{t('clipboard.changed')}</p>}
      {plan.tpsChange && (
        <label className={styles.clipboardTps}>
          <input
            type="checkbox"
            checked={Boolean(choices.acceptTargetTps)}
            onChange={event => onChange({ ...choices, acceptTargetTps: event.target.checked })}
          />
          {t('clipboard.targetTps', plan.tpsChange)}
        </label>
      )}
      {plan.conflicts.map(conflict => {
        const field = conflict.kind === 'unit' ? 'units' : 'prefixes'
        return (
          <fieldset key={`${conflict.kind}:${conflict.id}`}>
            <legend>
              {t(conflict.kind === 'unit' ? 'clipboard.unit' : 'clipboard.prefix')} · {conflict.id}
            </legend>
            <div className={styles.clipboardComparison}>
              <section>
                <h4>{t('clipboard.currentDefinition')}</h4>
                {definition(conflict.current, plan.target.environment, conflict.kind)}
              </section>
              <section>
                <h4>{t('clipboard.sourceDefinition')}</h4>
                {definition(conflict.source, plan.document.environment, conflict.kind)}
              </section>
            </div>
            <label>
              {t('clipboard.choose')}
              <select
                value={choices[field]?.[conflict.id] ?? ''}
                onChange={event => {
                  const value = event.target.value as ClipboardConflictChoice
                  onChange({ ...choices, [field]: { ...choices[field], [conflict.id]: value } })
                }}
              >
                <option value="">{t('clipboard.choose')}</option>
                <option value="current">{t('clipboard.keepCurrent')}</option>
                <option value="source">{t('clipboard.useSource')}</option>
                <option value="rename">{t('clipboard.rename')}</option>
              </select>
            </label>
            {choices[field]?.[conflict.id] === 'source' && <p>{t('clipboard.globalOverwrite')}</p>}
          </fieldset>
        )
      })}
      {resolved && (
        <div aria-live="polite">
          {(resolved.addedUnits.length > 0 || resolved.addedPrefixes.length > 0) && (
            <p>
              {t('clipboard.willAdd', {
                units: resolved.addedUnits.join(', ') || '—',
                prefixes: resolved.addedPrefixes.join(', ') || '—',
              })}
            </p>
          )}
          {(resolved.replacedUnits.length > 0 || resolved.replacedPrefixes.length > 0) && (
            <p>
              {t('clipboard.replaced', {
                units: resolved.replacedUnits.join(', ') || '—',
                prefixes: resolved.replacedPrefixes.join(', ') || '—',
              })}
            </p>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button onClick={onCancel}>{t('clipboard.cancel')}</button>
        <button disabled={!resolved || Boolean(error)} onClick={onConfirm}>
          {t('clipboard.paste')}
        </button>
      </footer>
    </dialog>
  )
}
