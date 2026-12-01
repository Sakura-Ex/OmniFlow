import { t } from '@/common/i18n'
import { translateDiagnostic } from '@/common/i18n/translateDiagnostic'
import { edgeRepairWarnings, type ParsedCanvasDocument } from './canvasDocument'

/** Localize complete converter diagnostics with the original endpoint addresses.
 * @param edge - Current edge retaining each unresolved converter handle.
 * @param detail - Raw saved warning detail.
 * @returns Localized diagnostics in endpoint order, or the original opaque detail.
 */
function localizePortIssues(edge: ParsedCanvasDocument['ui']['edges'][number], detail: string) {
  const keys = ['domain.missingPort', 'domain.ambiguousPort'] as const
  const source = { value: `${edge.source}/${String(edge.sourceHandle)}` }
  const target = { value: `${edge.target}/${String(edge.targetHandle)}` }

  for (const key of keys) {
    if (detail === t(key, source, 'en')) return t(key, source)
    if (detail === t(key, target, 'en')) return t(key, target)
    for (const targetKey of keys) {
      if (detail === `${t(key, source, 'en')}; ${t(targetKey, target, 'en')}`)
        return `${t(key, source)}; ${t(targetKey, target)}`
    }
  }
  return detail
}

/** Localize retained repair warnings at the file-open presentation boundary.
 * @param document - Document already validated for replacement.
 * @returns Localized warnings joined in file order.
 */
export function formatFileRepairWarnings(document: ParsedCanvasDocument): string {
  return edgeRepairWarnings(document.ui.edges)
    .map(({ edge, detail }) =>
      translateDiagnostic({
        key: 'domain.migrationEdge',
        value: edge.id,
        detail: localizePortIssues(edge, detail),
      }),
    )
    .join('\n')
}
