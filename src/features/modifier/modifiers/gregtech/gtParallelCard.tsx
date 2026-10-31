import { useTranslation } from '@/common/i18n'
import type { ModifierCardRenderProps } from '../../modifier.ui.types'
import { DEFAULT_GT_PARALLEL_LIMIT, GT_PARALLEL_LIMITS } from './gtParallel'
import { INVALID_MODIFIER_OPTION, modifierValueText } from '../../modifierValueText'

/**
 * Card body for the GT Parallel modifier.
 * Renders a select dropdown for the parallel processing limit.
 *
 * @param root0 - Render props from the card shell.
 * @param root0.state - Current modifier UI state.
 * @param root0.onChange - Callback to update a state key.
 * @param root0.Select - Select UI component from the card shell.
 * @returns Rendered JSX for the parallel card body.
 */
export function ParallelCardBody({ state, onChange, Select }: ModifierCardRenderProps) {
  const { t } = useTranslation()
  const raw = modifierValueText(state.parallelLimit ?? DEFAULT_GT_PARALLEL_LIMIT, 'string')
  const options = GT_PARALLEL_LIMITS.map(String)
  return (
    <>
      <Select
        label={t('editor.parallelLimit')}
        value={raw.invalid ? INVALID_MODIFIER_OPTION : raw.text}
        options={raw.invalid ? [...options, INVALID_MODIFIER_OPTION] : options}
        invalidLabel={raw.invalid ? raw.text : undefined}
        aria-invalid={raw.invalid || undefined}
        onChange={(v) => onChange('parallelLimit', v)}
      />
    </>
  )
}
