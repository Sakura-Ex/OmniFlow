import { useTranslation } from '@/common/i18n'
import type { ModifierCardRenderProps } from '../../modifier.ui.types'
import { DEFAULT_GT_PARALLEL_LIMIT, GT_PARALLEL_LIMITS } from './gtParallel'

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
  return (
    <>
      <Select
        label={t('editor.parallelLimit')}
        value={String(state.parallelLimit ?? DEFAULT_GT_PARALLEL_LIMIT)}
        options={GT_PARALLEL_LIMITS.map(String)}
        onChange={(v) => onChange('parallelLimit', v)}
      />
    </>
  )
}
