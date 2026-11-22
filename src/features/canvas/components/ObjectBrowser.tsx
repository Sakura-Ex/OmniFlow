import { useEffect, useMemo, useRef, useState } from 'react'
import type { GroupAction } from '../groupCommands'
import { Icon } from '@/common/components/Icon'
import { Combobox } from '@/common/components/Combobox'
import { parseResourceId } from '@/common/utils/resourceId'
import { useTranslation, type UiTranslationKey } from '@/common/i18n'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useCanvasStore } from '../canvas.store'
import { deriveBrowserObjects, filterBrowserObjects, type BrowserObject } from '../objectBrowser'
import styles from './ObjectBrowser.module.css'

const typeLabels = {
  recipeNode: 'workspace.recipeNode',
  sourceNode: 'workspace.sourceNode',
  targetNode: 'workspace.targetNode',
  splitterNode: 'workspace.splitterNode',
  otherNode: 'workspace.otherNode',
} satisfies Record<BrowserObject['type'], UiTranslationKey>

/** Selection and view navigation remain owned by the workspace coordinator. */
interface ObjectBrowserProps {
  onGroup: (action: GroupAction, onApplied?: () => void) => void
  onSelectMany: (ids: string[]) => void
  onLocateMany: (ids: string[]) => void
  onSelect: (id: string) => void
  onLocate: (id: string) => void
  onReturn: () => void
  canReturn: boolean
}

/** Browse and find real graph objects while keeping selection and navigation explicit.
 * @param props - Application-owned selection and viewport actions.
 * @param props.onGroup - Resolve drafts and commit one shared organization command.
 * @param props.onSelectMany - Guard and replace the real node selection.
 * @param props.onLocateMany - Navigate to all supplied nodes.
 * @param props.onSelect - Select a node without moving the viewport.
 * @param props.onLocate - Explicitly navigate to a node.
 * @param props.onReturn - Restore the view preceding navigation.
 * @param props.canReturn - Whether a return view is available.
 * @returns Searchable group tree; it does not own the graph or edit commands.
 */
export function ObjectBrowser({
  onGroup,
  onSelectMany,
  onLocateMany,
  onSelect,
  onLocate,
  onReturn,
  canReturn,
}: ObjectBrowserProps) {
  const { t } = useTranslation()
  const nodes = useCanvasStore(state => state.nodes)
  const edges = useCanvasStore(state => state.edges)
  const issues = useCanvasStore(state => state.calculationIssues)
  const diagnostics = useCanvasStore(state => state.diagnosticReport)
  const acceptedResult = useCanvasStore(state => state.lastCalculationResult)
  const calculationStatus = useCanvasStore(state => state.calculationStatus)
  const recipes = useRecipeStore(state => state.recipes)
  const environment = useSettingsStore(state => state.units)
  const entries = useGlobalResourceTable(state => state.entries)
  const groups = useCanvasStore(state => state.groups)
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<
    'all' | 'recipeNode' | 'sourceNode' | 'targetNode' | 'splitterNode' | 'issues'
  >('all')
  const [sort, setSort] = useState<'document' | 'name' | 'type'>('document')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [resourceId, setResourceId] = useState('')
  const [status, setStatus] = useState<'all' | 'running' | 'idle' | 'unknown'>('all')
  const [organizing, setOrganizing] = useState(false)
  const nameInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (editing && organizing) nameInput.current?.focus()
  }, [editing, organizing])
  /** Submit the trimmed group name as a create or rename request. */
  const saveName = () => {
    if (!name.trim()) return
    onGroup(editing ? { kind: 'rename', groupId: editing, name } : { kind: 'create', name }, () => {
      setName('')
      setEditing(null)
    })
  }

  const objects = useMemo(
    () =>
      deriveBrowserObjects({
        nodes,
        edges,
        issues,
        diagnostics,
        recipes,
        environment,
        entries,
        acceptedResult,
        calculationStatus,
      }),
    [
      nodes,
      edges,
      issues,
      diagnostics,
      recipes,
      environment,
      entries,
      acceptedResult,
      calculationStatus,
    ],
  )
  const resourceIds = useMemo(
    () => [...new Set(objects.flatMap(object => object.resourceIds))].sort(),
    [objects],
  )
  const resourceMissing = resourceId !== '' && !resourceIds.includes(resourceId)
  const resourceOptions = [
    { value: '', label: t('workspace.allResources') },
    ...resourceIds.map(id => ({
      value: id,
      label: `${entries[id]?.displayName || parseResourceId(id).id} · ${id}`,
    })),
    ...(resourceMissing
      ? [
          {
            value: resourceId,
            label: `${entries[resourceId]?.displayName || parseResourceId(resourceId).id} · ${resourceId}`,
            disabled: true,
          },
        ]
      : []),
  ]
  const visible = useMemo(() => {
    const matched = new Set(filterBrowserObjects(objects, query).map(object => object.id))
    const groupMatches = new Set(
      groups
        .filter(group => group.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
        .flatMap(group => group.nodeIds),
    )
    return filterBrowserObjects(objects, '', { kind, sort, resourceId, status }).filter(
      object => matched.has(object.id) || groupMatches.has(object.id),
    )
  }, [objects, groups, query, kind, sort, resourceId, status])
  const filtering = Boolean(query.trim() || kind !== 'all' || resourceId || status !== 'all')
  const currentOperationEvidence =
    acceptedResult !== null && (calculationStatus === 'success' || calculationStatus === 'feasible')
  const selected = new Set(nodes.filter(node => node.selected).map(node => node.id))
  const assigned = new Set(groups.flatMap(group => group.nodeIds))
  const sections = [
    ...groups.map(group => ({
      ...group,
      members: visible
        .filter(object => group.nodeIds.includes(object.id))
        .sort((a, b) =>
          sort === 'document' ? group.nodeIds.indexOf(a.id) - group.nodeIds.indexOf(b.id) : 0,
        ),
    })),
    {
      id: '',
      name: t('workspace.ungrouped'),
      nodeIds: objects.filter(object => !assigned.has(object.id)).map(object => object.id),
      members: visible.filter(object => !assigned.has(object.id)),
    },
  ]
  return (
    <section className={styles.browser} aria-label={t('workspace.objects')}>
      <div className={styles.toolbar}>
        <input
          className={styles.search}
          type="search"
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder={t('workspace.searchObjects')}
          aria-label={t('workspace.searchObjects')}
        />
        <button
          className={styles.returnButton}
          type="button"
          onClick={onReturn}
          disabled={!canReturn}
          title={t('workspace.returnView')}
          aria-label={t('workspace.returnView')}
        >
          <Icon name="undo" />
        </button>
      </div>
      <div className={styles.filters}>
        <div className={styles.resourceFilter}>
          <Combobox
            aria-label={t('workspace.filterResource')}
            className={styles.search}
            value={resourceId}
            onChange={setResourceId}
            options={resourceOptions}
          />
        </div>
        <select
          className={styles.search}
          aria-label={t('workspace.filterObjects')}
          value={kind}
          onChange={event => setKind(event.target.value as typeof kind)}
        >
          <option value="all">{t('workspace.allObjects')}</option>
          <option value="recipeNode">{t('workspace.recipeNode')}</option>
          <option value="sourceNode">{t('workspace.sourceNode')}</option>
          <option value="targetNode">{t('workspace.targetNode')}</option>
          <option value="splitterNode">{t('workspace.splitterNode')}</option>
          <option value="issues">{t('workspace.issueObjects')}</option>
        </select>
        <select
          className={styles.search}
          aria-label={t('workspace.filterOperation')}
          value={status}
          onChange={event => setStatus(event.target.value as typeof status)}
        >
          <option value="all">{t('workspace.allOperationStates')}</option>
          <option value="running">{t('workspace.runningMachines')}</option>
          <option value="idle">{t('workspace.idleMachines')}</option>
          <option value="unknown">{t('workspace.unknownMachines')}</option>
        </select>
        <select
          className={styles.search}
          aria-label={t('workspace.sortObjects')}
          value={sort}
          onChange={event => setSort(event.target.value as typeof sort)}
        >
          <option value="document">{t('workspace.documentOrder')}</option>
          <option value="name">{t('workspace.nameOrder')}</option>
          <option value="type">{t('workspace.typeOrder')}</option>
        </select>
        <button
          className={styles.clearFilters}
          type="button"
          disabled={!filtering}
          onClick={() => {
            setQuery('')
            setKind('all')
            setResourceId('')
            setStatus('all')
          }}
        >
          {t('workspace.clearFilters')}
        </button>
      </div>
      {resourceMissing && (
        <p className={styles.filterHint} role="status">
          {t('workspace.missingFilterResource')}
        </p>
      )}
      {status !== 'all' && !currentOperationEvidence && (
        <p className={styles.filterHint}>{t('workspace.operationEvidenceHint')}</p>
      )}
      <details
        className={styles.organization}
        open={organizing}
        onToggle={event => setOrganizing(event.currentTarget.open)}
      >
        <summary>{t('workspace.groupActions')}</summary>
        <form
          className={styles.groupForm}
          onSubmit={event => {
            event.preventDefault()
            saveName()
          }}
        >
          <input
            ref={nameInput}
            className={styles.search}
            aria-label={t('workspace.groupName')}
            placeholder={t('workspace.groupName')}
            value={name}
            onChange={event => setName(event.target.value)}
          />
          <button type="submit" disabled={!name.trim() || (!editing && !selected.size)}>
            {t(editing ? 'workspace.saveGroupName' : 'workspace.createGroup')}
          </button>
          {editing && (
            <button
              type="button"
              onClick={() => {
                setEditing(null)
                setName('')
              }}
            >
              {t('workspace.cancelGroupName')}
            </button>
          )}
        </form>
        <div className={styles.toolbar}>
          <select
            className={styles.search}
            value=""
            aria-label={t('workspace.moveToGroup')}
            disabled={!selected.size}
            onChange={event => {
              const target = event.target.value
              onGroup({ kind: 'move', target: JSON.parse(target) as string | null })
            }}
          >
            <option value="" disabled>
              {t('workspace.moveToGroup')}
            </option>
            <option value="null">{t('workspace.removeFromGroup')}</option>
            {groups.map(group => (
              <option key={group.id} value={JSON.stringify(group.id)}>
                {group.name}
              </option>
            ))}
          </select>
        </div>
      </details>
      <div className={styles.matchActions}>
        <button
          type="button"
          disabled={!visible.length}
          onClick={() => onSelectMany(visible.map(object => object.id))}
        >
          {t('workspace.selectMatches', { count: visible.length })}
        </button>
        <span title={t('workspace.toggleSelectionHint')}>
          {t('workspace.selectedNodes', { count: selected.size })}
        </span>
      </div>
      <p className={styles.filterHint}>
        {t('workspace.objectCount', { shown: visible.length, total: objects.length })} ·{' '}
        {t('workspace.filtersKeepSelection')}
      </p>
      <ul className={styles.list}>
        {sections
          .filter(section => section.members.length || !filtering)
          .map(section => (
            <li key={JSON.stringify(['section', section.id])}>
              <div className={styles.groupHeader}>
                <button
                  type="button"
                  aria-expanded={Boolean(query) || !collapsed.has(section.id)}
                  onClick={() =>
                    setCollapsed(current => {
                      const next = new Set(current)
                      if (next.has(section.id)) next.delete(section.id)
                      else next.add(section.id)
                      return next
                    })
                  }
                >
                  <Icon
                    name={collapsed.has(section.id) && !query ? 'chevronRight' : 'chevronDown'}
                    size={14}
                  />
                  <span>{section.name}</span>
                </button>
                <button
                  type="button"
                  title={t('workspace.selectGroup', { count: section.nodeIds.length })}
                  aria-label={t('workspace.selectGroup', { count: section.nodeIds.length })}
                  onClick={() => onSelectMany(section.nodeIds)}
                  disabled={!section.nodeIds.length}
                >
                  <Icon name="selectAll" size={14} />
                </button>
                <button
                  type="button"
                  title={t('workspace.locateGroup')}
                  aria-label={t('workspace.locateGroup')}
                  onClick={() => onLocateMany(section.nodeIds)}
                  disabled={!section.nodeIds.length}
                >
                  <Icon name="fitView" size={14} />
                </button>
              </div>
              <p className={styles.count}>
                {t('workspace.groupSummary', {
                  count: section.nodeIds.length,
                  issues: objects.filter(
                    object => section.nodeIds.includes(object.id) && object.hasIssue,
                  ).length,
                })}
              </p>
              {section.id && (
                <div className={styles.groupActions}>
                  <button
                    type="button"
                    onClick={() => {
                      setOrganizing(true)
                      setEditing(section.id)
                      setName(section.name)
                      nameInput.current?.focus()
                    }}
                  >
                    {t('workspace.renameGroup')}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onGroup({ kind: 'ungroup', groupId: section.id }, () => {
                        if (editing === section.id) {
                          setEditing(null)
                          setName('')
                        }
                      })
                    }
                  >
                    {t('workspace.ungroup')}
                  </button>
                </div>
              )}
              {(Boolean(query) || !collapsed.has(section.id)) && (
                <ul className={styles.members}>
                  {section.members.map(object => {
                    const typeName = t(typeLabels[object.type])
                    const name = object.name || typeName
                    return (
                      <li
                        className={styles.row}
                        key={object.id}
                        data-selected={selected.has(object.id) || undefined}
                      >
                        <button
                          type="button"
                          className={styles.select}
                          aria-pressed={selected.has(object.id)}
                          onClick={event => {
                            if (event.ctrlKey || event.metaKey) {
                              const ids = new Set(
                                useCanvasStore
                                  .getState()
                                  .nodes.filter(node => node.selected)
                                  .map(node => node.id),
                              )
                              if (ids.has(object.id)) ids.delete(object.id)
                              else ids.add(object.id)
                              onSelectMany([...ids])
                            } else onSelect(object.id)
                          }}
                          title={`${name}\n${object.id}\n${t('workspace.toggleSelectionHint')}`}
                        >
                          <span className={styles.name}>{name}</span>
                          <span className={styles.identity}>
                            <span className={styles.kind}>{typeName}</span>
                            <span className={styles.id}>{object.id}</span>
                          </span>
                        </button>
                        {object.hasIssue && (
                          <span
                            className={styles.issue}
                            role="img"
                            title={t('workspace.objectIssue')}
                            aria-label={t('workspace.objectIssue')}
                          >
                            <Icon name="warning" size={14} />
                          </span>
                        )}
                        <button
                          type="button"
                          className={styles.locate}
                          onClick={() => onLocate(object.id)}
                          title={t('workspace.locateObject', { name })}
                          aria-label={t('workspace.locateObject', { name })}
                        >
                          <Icon name="fitView" size={15} />
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </li>
          ))}
      </ul>
      {!visible.length && (
        <p className={styles.empty}>
          {t(objects.length ? 'workspace.noMatches' : 'workspace.emptyObjects')}
        </p>
      )}
    </section>
  )
}
