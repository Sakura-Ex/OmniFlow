import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from '@/common/i18n'
import { translateDiagnostic } from '@/common/i18n/translateDiagnostic'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { selectNonGeometryNodes } from '@/features/canvas/flowNodeAdapter'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { inspectNetworkTopology } from '@/features/calculation/networkTopology'
import {
  resolveProblemLocation,
  type ProblemLocation,
} from '@/features/calculation/problemLocation'
import { GraphIssuesPanel } from '@/features/canvas/components/panels/GraphIssuesPanel'
import { DiagnosticsPanel } from '@/features/calculation/components/DiagnosticsPanel'
import styles from './ProblemBrowser.module.css'

/** Browse current evidence without selecting objects or replacing editor drafts.
 * @param props - Explicit menu-open requests and read-only location action.
 * @param props.openRequest - Incremented when the user opens the browser from the menu.
 * @param props.onLocate - Highlight evidence and focus the canvas.
 * @param props.onTrial - Open a separate expansion trial for an optional constraint.
 * @returns A collapsible, nonmodal evidence browser.
 */
export function ProblemBrowser({
  openRequest,
  onLocate,
  onTrial,
}: {
  openRequest: number
  /**
   * Locate the canvas elements described by a diagnostic.
   * @param evidence - Evidence attached to the diagnostic.
   */
  onLocate: (evidence: Partial<ProblemLocation>) => void
  /**
   * Open a constraint trial from an eligible diagnostic.
   * @param id - Identifier of the diagnostic’s target.
   */
  onTrial?: (id?: string) => void
}) {
  const { t } = useTranslation()
  const nodes = useCanvasStore(selectNonGeometryNodes),
    edges = useCanvasStore(s => s.edges)
  const configuration = useCanvasStore(s => s.networkConfiguration)
  const recipes = useRecipeStore(s => s.recipes),
    environment = useSettingsStore(s => s.units)
  const report = useCanvasStore(s => s.diagnosticReport),
    limits = useCanvasStore(s => s.activeLimits)
  const status = useCanvasStore(s => s.calculationStatus),
    error = useCanvasStore(s => s.error)
  const calculationIssues = useCanvasStore(s => s.calculationIssues)
  const issues = useMemo(
    () => inspectNetworkTopology({ nodes, edges, recipes, environment, configuration }).issues,
    [nodes, edges, recipes, environment, configuration],
  )
  const [expanded, setExpanded] = useState(true)
  const [filter, setFilter] = useState('all')
  const summary = useRef<HTMLElement>(null)
  const currentLimits = ['success', 'feasible'].includes(status) ? limits : []
  const hasCalculation = Boolean(error || calculationIssues.length)
  const hasEvidence = Boolean(issues.length || hasCalculation || report || currentLimits.length)
  useEffect(() => {
    if (openRequest) {
      summary.current?.focus({ preventScroll: true })
    }
  }, [openRequest])
  if (!hasEvidence && !openRequest) return null
  /**
   * Check whether the current filter includes a diagnostic category.
   * @param kind - Diagnostic category to test.
   * @returns Whether the filter matches the category or shows every category.
   */
  const shown = (kind: string) => filter === 'all' || filter === kind
  const hasFiltered =
    (shown('structure') && issues.length) ||
    (shown('calculation') && hasCalculation) ||
    (shown('diagnostics') && report) ||
    (shown('limits') && currentLimits.length)
  return (
    <details
      className={styles.panel}
      open={expanded}
      onToggle={event => setExpanded(event.currentTarget.open)}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.key === 'Escape') {
          event.preventDefault()
          setExpanded(false)
          summary.current?.focus()
        }
      }}
    >
      <summary ref={summary}>{t('problem.browser')}</summary>
      {onTrial && <button onClick={() => onTrial()}>{t('trial.open')}</button>}
      <label>
        {t('problem.category')}{' '}
        <select value={filter} onChange={event => setFilter(event.target.value)}>
          {(['all', 'structure', 'calculation', 'diagnostics', 'limits'] as const).map(kind => (
            <option key={kind} value={kind}>
              {t(`problem.category.${kind}`)}
            </option>
          ))}
        </select>
      </label>
      {!hasFiltered && <p role="status">{t('problem.noEvidence')}</p>}
      {shown('structure') && <GraphIssuesPanel issues={issues} onLocate={onLocate} />}
      {shown('calculation') && hasCalculation && (
        <section aria-label={t('problem.category.calculation')}>
          <h3>{t('problem.category.calculation')}</h3>
          {error && <p role="alert">{translateDiagnostic(error)}</p>}
          {calculationIssues.map((issue, index) => {
            const evidence = resolveProblemLocation(nodes, edges, {
              nodeIds: issue.node_id ? [issue.node_id] : [],
              portKeys: issue.path.map(String),
            })
            return evidence.nodeIds.length ? (
              <button key={index} onClick={() => onLocate(evidence)}>
                {issue.node_id} {issue.path.join(' / ')}: {translateDiagnostic(issue.message)}
              </button>
            ) : (
              <p key={index}>{translateDiagnostic(issue.message)}</p>
            )
          })}
        </section>
      )}
      <DiagnosticsPanel
        report={shown('diagnostics') ? report : undefined}
        limits={shown('limits') ? currentLimits : []}
        onTrial={onTrial}
        onLocate={(nodeIds, portKeys) => onLocate({ nodeIds, portKeys })}
      />
    </details>
  )
}
