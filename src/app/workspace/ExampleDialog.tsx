import { useState } from 'react'
import { useModalDialog } from '@/common/components/useModalDialog'
import { useTranslation } from '@/common/i18n'
import { EXAMPLE_DOCUMENTS } from '@/features/file-io/exampleDocuments'
import styles from './ConstraintTrialDialog.module.css'

/** Choose an example before asking the application to replace the active document.
 * @param props - Synchronous document replacement and dismissal callbacks.
 * @param props.onLoad - Return true only after the selected example was loaded successfully.
 * @param props.onClose - Close the chooser and restore its originating focus.
 * @returns A native modal retaining selection when replacement is declined or fails.
 */
export function ExampleDialog({
  onClose,
  onLoad,
}: {
  /** Close the example picker. */
  onClose: () => void
  /**
   * Load the requested example document.
   * @param id - Identifier of an example document.
   * @returns Whether the example loaded successfully.
   */
  onLoad: (id: string) => boolean
}) {
  const { t } = useTranslation()
  const dialog = useModalDialog({ onRequestClose: onClose })
  const [selectedId, setSelectedId] = useState<string>(EXAMPLE_DOCUMENTS[0]?.id ?? '')
  const [error, setError] = useState('')
  const selected = EXAMPLE_DOCUMENTS.find(example => example.id === selectedId)
  /** Load the selected example and close the dialog after a successful load. */
  const load = () => {
    if (!selected) return
    setError('')
    try {
      if (onLoad(selected.id)) onClose()
    } catch (failure) {
      setError(String(failure))
    }
  }
  return (
    <dialog {...dialog} className={styles.dialog} aria-labelledby="example-title">
      <h2 id="example-title">{t('example.title')}</h2>
      <p>{t('example.scope')}</p>
      <label>
        {t('example.choose')}
        <select
          autoFocus
          value={selectedId}
          aria-describedby="example-description"
          onChange={event => {
            setSelectedId(event.target.value)
            setError('')
          }}
        >
          {EXAMPLE_DOCUMENTS.map(example => (
            <option key={example.id} value={example.id}>
              {t(example.nameKey)}
            </option>
          ))}
        </select>
      </label>
      <p id="example-description">{selected ? t(selected.descriptionKey) : ''}</p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button onClick={onClose}>{t('common.close')}</button>
        <button disabled={!selected} onClick={load}>
          {t('example.open')}
        </button>
      </footer>
    </dialog>
  )
}
