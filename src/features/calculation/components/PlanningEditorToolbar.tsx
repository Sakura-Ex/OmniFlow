import { t } from '@/common/i18n'
import { Icon } from '@/common/components/Icon'
import styles from './BoundaryEditor.module.css'

/** Planning section selectable in the whole-document editor toolbar. */
export type PlanningSection = 'machines' | 'boundaries' | 'network' | 'optimization'

const sectionLabels = {
  machines: 'settings.machines',
  boundaries: 'settings.boundaries',
  network: 'settings.network',
  optimization: 'settings.optimization',
} as const

/** Switch planning sections and filter their rows in the whole-document view.
 * @param props - Toolbar state and the handlers owned by the editor.
 * @param props.section - Planning section currently displayed.
 * @param props.onSectionChange - Select another planning section.
 * @param props.search - Current node and resource search text.
 * @param props.onSearchChange - Replace the search text.
 * @param props.count - Rows matching the current search in the active section.
 * @returns The section navigation, search field and match status.
 */
export function PlanningEditorToolbar({
  section,
  onSectionChange,
  search,
  onSearchChange,
  count,
}: {
  section: PlanningSection
  onSectionChange: (section: PlanningSection) => void
  search: string
  onSearchChange: (search: string) => void
  count: number
}) {
  return (
    <div className={styles.toolbar}>
      <nav className={styles.sections} aria-label={t('settings.production')}>
        {(['machines', 'boundaries', 'network', 'optimization'] as const).map(item => (
          <button
            key={item}
            aria-current={section === item ? 'page' : undefined}
            onClick={() => onSectionChange(item)}
          >
            {t(sectionLabels[item])}
          </button>
        ))}
      </nav>
      <div className={styles.search}>
        <input
          type="search"
          aria-label={t('settings.search')}
          placeholder={t('settings.search')}
          value={search}
          onChange={event => onSearchChange(event.target.value)}
        />
        {search && (
          <button aria-label={t('settings.clearSearch')} onClick={() => onSearchChange('')}>
            <Icon name="close" />
          </button>
        )}
        <span role="status">{t('settings.matching', { count })}</span>
      </div>
    </div>
  )
}
