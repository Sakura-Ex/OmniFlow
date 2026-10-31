import { buildResourceId } from '@/common/utils/resourceId'
import { useTranslation } from '@/common/i18n'
import { recipeTypeDisplayName } from '@/common/i18n/resourceLabels'
import type { RecipeLibraryEntry } from '@/common/types/recipeLibrary'
import { UnitSystem } from '@/common/units/UnitSystem'
import { encodeLibraryRecipeContent } from './libraryRecipeContent'
import { getRecipeTypeDefinition } from '@/data/recipeTypes'

/** Show the quantities behind a conflict before asking which content to activate.
 * @param props - Current and incoming immutable library entries.
 * @param props.current - Current active content.
 * @param props.incoming - Candidate content from a package or backup.
 * @returns Current and incoming summaries with complete definitions available for inspection.
 */
export function LibraryRecipeComparison({
  current,
  incoming,
}: {
  current?: RecipeLibraryEntry
  incoming: RecipeLibraryEntry
}) {
  const { t } = useTranslation()
  return (
    <details>
      <summary>{t('library.compare')}</summary>
      {[
        ...(current ? [{ entry: current, label: 'library.currentContent' as const }] : []),
        { entry: incoming, label: 'library.incomingContent' as const },
      ].map(({ entry, label }) => {
        const recipe = entry.recipe
        const units = new UnitSystem(entry.environment)
        return (
          <details key={label}>
            <summary>
              {t(label)}: {entry.name} ·{' '}
              {t('library.cycle', {
                seconds: recipe.base_duration_seconds ?? recipe.duration_seconds,
              })}
            </summary>
            <p>
              {recipeTypeDisplayName(
                recipe.recipe_type_id!,
                getRecipeTypeDefinition(recipe.recipe_type_id).name,
              )}
            </p>
            {(['base_inputs', 'base_outputs'] as const).map((group, direction) => (
              <div key={group}>
                <strong>{t(direction === 0 ? 'library.inputs' : 'library.outputs')}</strong>
                <ul>
                  {recipe[group]?.map(port => (
                    <li key={port.portId}>
                      {entry.registry.entries[buildResourceId(port.category, port.id)]
                        ?.displayName ?? buildResourceId(port.category, port.id)}{' '}
                      × {port.amount}
                      {port.unit ? ` ${units.expression(port.unit).toString()}` : ''} ·{' '}
                      {t(
                        port.time_base === 'rate_per_tick'
                          ? 'library.perTick'
                          : port.time_base === 'rate_per_sec'
                            ? 'library.perSecond'
                            : 'library.perCycle',
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <details>
              <summary>{t('library.fullDefinition')}</summary>
              <pre>{JSON.stringify(encodeLibraryRecipeContent(entry), null, 2)}</pre>
            </details>
          </details>
        )
      })}
    </details>
  )
}
