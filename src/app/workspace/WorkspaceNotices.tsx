import type { ComponentProps } from 'react'
import { Icon } from '@/common/components/Icon'
import { useTranslation } from '@/common/i18n'
import type { LayoutFailure } from '@/features/canvas/manualLayout'
import type { ResolvedClipboardPaste } from '@/features/file-io/clipboardPastePlan'
import { ProblemBrowser } from './ProblemBrowser'
import styles from './Workspace.module.css'

/** Presentation data and event capabilities supplied by the existing application owners. */
type NoticeProps = Pick<ComponentProps<typeof ProblemBrowser>, 'onLocate' | 'onTrial'> & {
  pasteNotice: Pick<ResolvedClipboardPaste, 'addedUnits' | 'addedPrefixes'> | null
  /** Dismiss the clipboard paste notice. */
  onDismissPasteNotice: () => void
  recoveryError: string | null
  /** Retry writing the current document recovery snapshot. */
  onRetryRecovery: () => void
  layoutFailure: LayoutFailure | null
  /** Dismiss the layout failure notice. */
  onClearLayoutFailure: () => void
  hasProblemLocation: boolean
  locatedNodeCount: number
  locatedEdgeCount: number
  /** Remove the active problem location highlight. */
  onClearProblemLocation: () => void
  canReturn: boolean
  /** Return to the viewport saved before inspection. */
  onReturnView: () => void
  problemBrowserRequest: number
}

/** Compose canvas feedback while each application owner retains its state and actions.
 * @param props - Current feedback, navigation availability and explicit event capabilities.
 * @returns The measured notification region and its existing evidence browser.
 */
export function WorkspaceNotices(props: NoticeProps) {
  const { t } = useTranslation()
  return (
    <div className="canvas-notices">
      {props.pasteNotice && (
        <div className={styles.clipboardNotice} role="status">
          <span>
            {t('clipboard.added', {
              units: props.pasteNotice.addedUnits.join(', ') || '—',
              prefixes: props.pasteNotice.addedPrefixes.join(', ') || '—',
            })}
          </span>
          <button aria-label={t('clipboard.dismiss')} onClick={props.onDismissPasteNotice}>
            <Icon name="close" />
          </button>
        </div>
      )}
      {props.recoveryError && (
        <div className="toast-error" role="alert">
          <span>
            {t('recovery.autoFailed')} {props.recoveryError}
          </span>
          <button onClick={props.onRetryRecovery}>{t('recovery.retry')}</button>
        </div>
      )}
      {props.layoutFailure && (
        <div className="toast-error" role="status">
          {t(`layout.failure.${props.layoutFailure}`)}
          <button aria-label={t('canvas.close')} onClick={props.onClearLayoutFailure}>
            <Icon name="close" />
          </button>
        </div>
      )}
      {props.hasProblemLocation && (
        <div className="problem-location" role="status">
          <span>
            {t('problem.highlightCount', {
              nodes: props.locatedNodeCount,
              edges: props.locatedEdgeCount,
            })}
          </span>
          <button onClick={props.onClearProblemLocation}>{t('problem.clearHighlight')}</button>
          <button disabled={!props.canReturn} onClick={props.onReturnView}>
            {t('action.returnView')}
          </button>
        </div>
      )}
      <ProblemBrowser
        key={props.problemBrowserRequest}
        openRequest={props.problemBrowserRequest}
        onLocate={props.onLocate}
        onTrial={props.onTrial}
      />
    </div>
  )
}
