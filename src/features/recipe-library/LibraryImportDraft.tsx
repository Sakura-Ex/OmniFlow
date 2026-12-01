import { useTranslation } from '@/common/i18n'
import type { RecipeImportDecision, RecipeImportPreview } from './library'
import { LibraryRecipeComparison } from './LibraryRecipeComparison'
import type { RecipeImportIssue } from './recipePackage'
import styles from './RecipeLibraryPanel.module.css'

/** Display the reviewed import draft and send explicit choices back to its owner. */
interface LibraryImportDraftProps {
  text: string
  issues: RecipeImportIssue[]
  preview: RecipeImportPreview | undefined
  decisions: Record<string, RecipeImportDecision>
  excludeInvalid: boolean
  onChooseFile: (file: File) => void
  onChangeText: (text: string) => void
  onDecisionsChange: (decisions: Record<string, RecipeImportDecision>) => void
  onExcludeInvalidChange: (value: boolean) => void
  onPreview: () => void
  onCommit: () => void
}

/** Render file input, validation evidence and per-recipe import decisions.
 * @param props - The current import draft and its editing actions.
 * @returns Import disclosure and review controls.
 */
export function LibraryImportDraft(props: LibraryImportDraftProps) {
  const { t } = useTranslation()
  const {
    text,
    issues,
    preview,
    decisions,
    excludeInvalid,
    onChooseFile,
    onChangeText,
    onDecisionsChange,
    onExcludeInvalidChange,
    onPreview,
    onCommit,
  } = props
  const packageError = issues.some(issue => !issue.recipeKey)
  return (
    <details>
      <summary>{t('library.import')}</summary>
      <label>
        {t('library.file')}
        <input
          type="file"
          accept=".json,application/json"
          onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) onChooseFile(file)
          }}
        />
      </label>
      <label>
        {t('library.json')}
        <textarea value={text} onChange={event => onChangeText(event.target.value)} rows={7} />
      </label>
      <button type="button" disabled={!text.trim()} onClick={onPreview}>
        {t('library.previewImport')}
      </button>
      {issues.length > 0 && (
        <ul className={styles.issues}>
          {issues.map((issue, index) => (
            <li key={index}>
              <code>
                {issue.recipeKey ?? ''} {issue.path}
              </code>
              : {issue.message} {issue.suggestion}
            </li>
          ))}
        </ul>
      )}
      {packageError && <p>{t('library.packageErrors')}</p>}
      {preview && (
        <div>
          <p>{t('library.summary', { valid: preview.rows.length, errors: issues.length })}</p>
          {preview.rows.map(row => (
            <div className={styles.card} key={row.recipeId}>
              <strong>{row.candidate.name}</strong>
              <span>{t(`library.${row.status}`)}</span>
              {row.status === 'conflict' && row.existing && (
                <LibraryRecipeComparison current={row.existing} incoming={row.candidate} />
              )}
              <select
                aria-label={row.candidate.name}
                value={decisions[row.recipeId] ?? ''}
                onChange={event =>
                  onDecisionsChange({
                    ...decisions,
                    [row.recipeId]: event.target.value as RecipeImportDecision,
                  })
                }
              >
                <option value="" disabled>
                  —
                </option>
                <option value="accept">{t('library.accept')}</option>
                {row.existing && <option value="keep">{t('library.keep')}</option>}
                <option value="exclude">{t('library.exclude')}</option>
              </select>
            </div>
          ))}
          {!packageError && issues.length > 0 && (
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={excludeInvalid}
                onChange={event => onExcludeInvalidChange(event.target.checked)}
              />
              {t('library.excludeInvalid')}
            </label>
          )}
          <button
            type="button"
            disabled={
              packageError ||
              (issues.length > 0 && !excludeInvalid) ||
              preview.rows.some(row => !decisions[row.recipeId]) ||
              !preview.rows.some(row => decisions[row.recipeId] !== 'exclude')
            }
            onClick={onCommit}
          >
            {t('library.save')}
          </button>
        </div>
      )}
    </details>
  )
}
