import { useState } from 'react'
import { useTranslation } from '@/common/i18n'
import { Combobox } from '@/common/components/Combobox'
import { BatchMachineLimitsEditor } from './BatchMachineLimitsEditor'
import { BatchEndpointModesEditor } from './BatchEndpointModesEditor'
import { BatchModifiersEditor } from './BatchModifiersEditor'
import styles from './Workspace.module.css'

/** Keep one registered batch draft while switching operations through the editor guard.
 * @param props - Accepted selection, document identity and existing draft arbitration.
 * @param props.selection - Workspace selection retained until navigation is accepted.
 * @param props.getDocumentIdentity - Current document session identity.
 * @param props.request - Resolve the current draft before changing operations.
 * @returns An operation chooser and exactly one batch editor.
 */
export function BatchSelectionEditor({
  selection,
  getDocumentIdentity,
  request,
}: {
  selection: string
  /** Read the active document session token. */
  getDocumentIdentity: () => unknown
  /**
   * Request draft authorization before applying a selection edit.
   * @param action - Action awaiting draft authorization.
   */
  request: (action: () => void) => void
}) {
  const { t } = useTranslation()
  const [operation, setOperation] = useState('machine')
  return (
    <section aria-label={t('batchSelection.title')}>
      <label className={styles.batchChoice}>
        {t('batchSelection.title')}
        <Combobox
          aria-label={t('batchSelection.title')}
          value={operation}
          onChange={next => {
            if (next !== operation) request(() => setOperation(next))
          }}
          options={[
            { value: 'machine', label: t('batchSelection.machine') },
            { value: 'endpoint', label: t('batchSelection.endpoint') },
            { value: 'modifier', label: t('batchSelection.modifier') },
          ]}
        />
      </label>
      {operation === 'machine' ? (
        <BatchMachineLimitsEditor selection={selection} getDocumentIdentity={getDocumentIdentity} />
      ) : operation === 'endpoint' ? (
        <BatchEndpointModesEditor selection={selection} getDocumentIdentity={getDocumentIdentity} />
      ) : (
        <BatchModifiersEditor selection={selection} getDocumentIdentity={getDocumentIdentity} />
      )}
    </section>
  )
}
