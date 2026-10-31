import { buildResourceId, isResourceCategory } from '@/common/utils/resourceId'
import { useTranslation } from '@/common/i18n'
import { categoryDisplayName } from '@/common/i18n/resourceLabels'
import type { ModifierCardRenderProps } from '../../modifier.ui.types'
import type { Resource } from '@/common/types/resource'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'

const BOOST_KEY_PREFIX = 'boost:'

/**
 * Build a boost-state key for a resource identifier.
 * @param id - The fully qualified resource ID.
 * @returns The boost key used to look up the probability boost value in UI state.
 */
function getBoostKey(id: string): string {
  return `${BOOST_KEY_PREFIX}${id}`
}

const READONLY_BASE: React.CSSProperties = {
  cursor: 'default',
  opacity: 0.7,
  minWidth: 0,
}

/**
 * Card body for the GT Probability Output modifier.
 * Displays per-resource probability boost inputs for chance-based outputs.
 *
 * @param root0 - Render props from the card shell.
 * @param root0.state - Current modifier UI state.
 * @param root0.onChange - Callback to update a state key.
 * @param root0.readOnly - Whether the card is in read-only mode.
 * @param root0.recipeOutputs - The recipe's output resources.
 * @param root0.Field - Field wrapper component from the card shell.
 * @returns Rendered JSX for the probability output card body.
 */
export function GtProbabilityOutputCardBody({
  state,
  onChange,
  readOnly,
  recipeOutputs,
  Field,
}: ModifierCardRenderProps) {
  const { t } = useTranslation()
  const categories = useGlobalResourceTable(s => s.categories)
  const outputs: Resource[] = recipeOutputs ?? []

  const chanceOutputs = outputs.filter(o => {
    const p = o.probability
    return typeof p === 'number' && p > 0 && p < 1
  })

  if (chanceOutputs.length === 0) {
    return (
      <Field label={t('editor.chanceOutput')}>
        <span style={{ color: 'var(--text-muted)', fontFamily: 'var(--mono)', fontSize: 12 }}>
          {t('editor.chanceHint')}
        </span>
      </Field>
    )
  }

  return (
    <>
      {chanceOutputs.map(o => {
        const catDisplayName = categoryDisplayName(
          o.category,
          categories[o.category]?.displayName ?? o.category,
        )
        const boostKey = isResourceCategory(o.category)
          ? getBoostKey(buildResourceId(o.category, o.id))
          : undefined
        const boostValue = Number((boostKey ? state[boostKey] : undefined) ?? 0)

        return (
          <Field key={JSON.stringify([o.category, o.id])} label={t('editor.chanceBoost')}>
            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <input
                value={catDisplayName}
                readOnly
                style={{ ...READONLY_BASE, flex: '0 0 60px' }}
              />
              <input value={o.id} readOnly style={{ ...READONLY_BASE, flex: '1 1 auto' }} />
              <input
                type="number"
                value={boostValue}
                min={0}
                step={0.01}
                readOnly={readOnly || !boostKey}
                onChange={e => {
                  if (boostKey) onChange(boostKey, Number(e.target.value))
                }}
                style={{ flex: '0 0 80px', minWidth: 0 }}
              />
            </div>
          </Field>
        )
      })}
    </>
  )
}
