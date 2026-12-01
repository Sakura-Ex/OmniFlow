import { useMemo, useState } from 'react'
import { Combobox } from '@/common/components/Combobox'
import { useTranslation } from '@/common/i18n'
import {
  currentLibraryEntries,
  libraryEntryHistory,
  orphanedLibraryEntries,
  type InspectedRecipeLibrarySnapshot,
} from './library'
import { LibraryRecipeComparison } from './LibraryRecipeComparison'
import { buildRecipeProducerCatalog, filterRecipeProducers } from './recipeProducers'
import styles from './RecipeLibraryPanel.module.css'

/** Catalog browsing inputs and events owned by the enclosing library panel. */
interface LibraryRecipeListProps {
  library: InspectedRecipeLibrarySnapshot
  selected: string[]
  onToggleSelection: (id: string, checked: boolean) => void
  onPreviewHistory: (id: string) => void
  onReload: () => void
}

/** Browse current entries and retained history using local search filters.
 * @param props - Inspected catalog and actions for selection, reload and history review.
 * @returns Catalog filters and recipe cards.
 */
export function LibraryRecipeList(props: LibraryRecipeListProps) {
  const { t, locale } = useTranslation()
  const { library, selected, onToggleSelection, onPreviewHistory, onReload } = props
  const [search, setSearch] = useState('')
  const [outputResource, setOutputResource] = useState('')
  const entries = useMemo(() => currentLibraryEntries(library), [library])
  const producers = useMemo(() => buildRecipeProducerCatalog(entries), [entries])
  const visible = filterRecipeProducers(entries, producers, search, outputResource)
  return (
    <>
      <label>
        {t('library.search')}
        <input type="search" value={search} onChange={event => setSearch(event.target.value)} />
      </label>
      <label>
        {t('library.produces')}
        <Combobox
          aria-label={t('library.produces')}
          value={outputResource}
          onChange={setOutputResource}
          allowCustom
          options={[
            { value: '', label: t('library.allOutputs') },
            ...producers.resources.map(resource => ({
              value: resource.id,
              label:
                resource.name === resource.id ? resource.id : `${resource.name} · ${resource.id}`,
            })),
          ]}
        />
      </label>
      {outputResource && <p>{t('library.producerScope')}</p>}
      {outputResource && producers.unavailable.length > 0 && (
        <details>
          <summary>
            {t('library.unavailableProducers', { count: producers.unavailable.length })}
          </summary>
          <ul>
            {producers.unavailable.map(entry => (
              <li key={entry.entryId}>
                {entry.name}: {entry.reasons.join('; ')}
              </li>
            ))}
          </ul>
        </details>
      )}
      <button
        type="button"
        disabled={!search && !outputResource}
        onClick={() => {
          setSearch('')
          setOutputResource('')
        }}
      >
        {t('library.clearFilters')}
      </button>
      <button type="button" onClick={onReload}>
        {t('library.reload')}
      </button>
      {!visible.length && <p>{t(entries.length ? 'library.noMatches' : 'library.empty')}</p>}
      {orphanedLibraryEntries(library).length > 0 && (
        <details>
          <summary>{t('library.orphanHistory')}</summary>
          <p>{t('library.repairHint')}</p>
          {orphanedLibraryEntries(library).map(entry => (
            <div className={styles.card} key={entry.id}>
              <strong>{entry.name}</strong>
              <code>{entry.id}</code>
              <LibraryRecipeComparison incoming={entry} />
              <button type="button" onClick={() => onPreviewHistory(entry.id)}>
                {t('library.previewHistory')}
              </button>
            </div>
          ))}
        </details>
      )}
      {visible.map(entry => (
        <div className={styles.card} key={entry.id}>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={selected.includes(entry.id)}
              onChange={event => onToggleSelection(entry.id, event.target.checked)}
            />
            <strong>{entry.name}</strong>
          </label>
          <span>{t('library.source', { source: entry.sourceName ?? entry.sourceId })}</span>
          {entry.tags.length > 0 && <span>{entry.tags.join(' · ')}</span>}
          {libraryEntryHistory(entry, library).length > 0 && (
            <details>
              <summary>
                {t('library.history', { count: libraryEntryHistory(entry, library).length })}
              </summary>
              {libraryEntryHistory(entry, library).map(previous => (
                <div key={previous.id}>
                  <strong>{previous.name}</strong>
                  <p>
                    {t('library.importedAt', {
                      time: new Date(previous.createdAt).toLocaleString(locale),
                    })}
                  </p>
                  <p>
                    {t('library.cycle', {
                      seconds:
                        previous.recipe.base_duration_seconds ?? previous.recipe.duration_seconds,
                    })}
                  </p>
                  <button type="button" onClick={() => onPreviewHistory(previous.id)}>
                    {t('library.previewHistory')}
                  </button>
                </div>
              ))}
            </details>
          )}
        </div>
      ))}
    </>
  )
}
