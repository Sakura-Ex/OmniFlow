import { classNames } from '@/common/components/classNames'
import { useTranslation } from '@/common/i18n'
import { Icon } from '@/common/components/Icon'
import { Combobox } from '@/common/components/Combobox'
import { GT_VOLTAGE_TIERS, computePowerPool } from '@/data/recipeTypes/gtPower'
import type { GtEnergyHatch } from '@/data/recipeTypes/gtPower'
import type { RecipeTypeTraitEditorProps } from '../recipeTypeEditor.types'
import editorStyles from '../../components/RecipeSettings.module.css'

/** Edit GT hardware independently of the generic recipe form.
 * @param props - Current hardware value and draft update callback.
 * @param props.value - Persisted hardware rows.
 * @param props.onChange - Replace the draft hardware rows.
 * @returns The energy hatch editor.
 */
export function EnergyHatchesEditor({ value, onChange }: RecipeTypeTraitEditorProps) {
  const { t } = useTranslation()
  const es = editorStyles
  const hatchRows = value as GtEnergyHatch[]
  const { totalEuPerTick, highestTier } = computePowerPool(hatchRows)

  /**
   * Publish the edited hatch list to the parent recipe form.
   * @param nextRows - Complete ordered list after the edit.
   */
  const updateHatchRows = (nextRows: GtEnergyHatch[]) => {
    onChange(nextRows)
  }

  return (
    <div>
      <span className={es['recipe-settings__utility-label-text']}>{t('canvas.energyHatches')}</span>
      <div className={es['recipe-settings__hatch-table']} style={{ marginTop: 6 }}>
        {hatchRows.map((row, rowIndex) => (
          <div className={es['recipe-settings__hatch-row']} key={`hs-hatch-${rowIndex}`}>
            <Combobox
              aria-label={t('canvas.energyHatches')}
              value={row.tier}
              options={GT_VOLTAGE_TIERS.map(tier => ({
                value: tier.id,
                label: `${tier.id} (${tier.euPerAmp} EU/A)`,
              }))}
              onChange={value => {
                const nextRows = hatchRows.map((entry, idx) =>
                  idx === rowIndex ? { ...entry, tier: value } : entry,
                )
                updateHatchRows(nextRows)
              }}
            />
            <div className={es['recipe-editor__input-wrap']}>
              <input
                type="number"
                min={1}
                step={1}
                value={row.amps}
                onChange={e => {
                  const nextRows = hatchRows.map((entry, idx) =>
                    idx === rowIndex ? { ...entry, amps: Number(e.target.value) || 0 } : entry,
                  )
                  updateHatchRows(nextRows)
                }}
              />
              <span className={es['recipe-editor__input-suffix']}>A</span>
            </div>
            <button
              className={classNames(
                es['recipe-editor__icon-action'],
                es['recipe-editor__icon-action--danger'],
              )}
              type="button"
              onClick={() => {
                const nextRows = hatchRows.filter((_, idx) => idx !== rowIndex)
                updateHatchRows(nextRows.length > 0 ? nextRows : [{ tier: 'LV', amps: 1 }])
              }}
              title={t('canvas.delete_energy_hatch')}
              aria-label={t('canvas.delete_energy_hatch')}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
        <button
          className={classNames(es['recipe-editor__btn'], es['recipe-editor__btn--ghost'])}
          type="button"
          onClick={() => updateHatchRows(hatchRows.concat({ tier: 'LV', amps: 1 }))}
        >
          <Icon name="plus" size={14} /> {t('canvas.add_energy_hatch')}
        </button>
      </div>
      <div className={es['recipe-settings__multiblock-summary']} style={{ marginTop: 6 }}>
        <span>
          <Icon name="bolt" size={14} /> {t('canvas.total_energy_pool')} {totalEuPerTick} EU/t{' '}
          {highestTier !== 'N/A' ? `(${highestTier})` : ''}
        </span>
      </div>
    </div>
  )
}
