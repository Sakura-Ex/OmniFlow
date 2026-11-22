import { translateDiagnostic } from '@/common/i18n/translateDiagnostic'
import { t, useTranslation } from '@/common/i18n'
import type { TopologyIssue } from '@/features/calculation/networkTopology'
import type { ProblemLocation } from '@/features/calculation/problemLocation'
import styles from './GraphIssuesPanel.module.css'

/**
 * Retain broken edges as editable data and make missing/dynamic handles visible.
 * @param props - Application-owned read-only navigation.
 * @param props.issues - Current structural evidence.
 * @param props.onLocate - Highlight and locate evidence without replacing selection.
 * @returns Repairable edge issue controls, or null.
 */
export function GraphIssuesPanel({
  issues,
  onLocate,
}: {
  issues: TopologyIssue[]
  onLocate: (evidence: Partial<ProblemLocation>) => void
}) {
  useTranslation()
  if (!issues.length) return null
  return (
    <aside
      className={styles.panel}
      aria-label={t('problem.structureCount', { count: issues.length })}
    >
      <strong>{t('problem.structureCount', { count: issues.length })}</strong>
      <p>{t('problem.structureHint')}</p>
      {issues.map((issue, index) => (
        <button
          className={styles.issue}
          key={`${String(issue.edgeId ?? issue.nodeId ?? issue.portKey)}:${index}`}
          onClick={() =>
            onLocate({
              nodeIds: issue.nodeId ? [issue.nodeId] : [],
              edgeIds: issue.edgeId ? [issue.edgeId] : [],
              portKeys: issue.portKey ? [issue.portKey] : [],
            })
          }
        >
          {issue.edgeId ?? issue.nodeId ?? issue.portKey ?? ''} {translateDiagnostic(issue.message)}
        </button>
      ))}
    </aside>
  )
}
