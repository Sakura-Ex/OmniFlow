import { useEffect, useRef, useState } from 'react'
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
  onClose: () => void
  onLoad: (id: string) => boolean
}) {
  const { t } = useTranslation()
  const dialog = useRef<HTMLDialogElement>(null)
  const [selectedId, setSelectedId] = useState<string>(EXAMPLE_DOCUMENTS[0]?.id ?? '')
  const [error, setError] = useState('')
  const selected = EXAMPLE_DOCUMENTS.find(example => example.id === selectedId)
  useEffect(() => {
    const element = dialog.current,
      focus = document.activeElement
    element?.showModal()
    return () => {
      element?.close()
      if (focus instanceof HTMLElement && focus.isConnected) focus.focus({ preventScroll: true })
    }
  }, [])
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
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="example-title"
      onCancel={event => {
        event.preventDefault()
        onClose()
      }}
    >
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
