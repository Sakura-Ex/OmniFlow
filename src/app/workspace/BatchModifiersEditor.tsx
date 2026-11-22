import { useMemo, useState } from 'react'
import { useTranslation } from '@/common/i18n'
import { modifierNameKeys } from '@/common/i18n/editorMessages'
import { useEditorDraft } from '@/common/components/EditorDraftContext'
import { useDocumentEdit } from '@/common/components/DocumentEditContext'
import { classNames } from '@/common/components/classNames'
import { Combobox } from '@/common/components/Combobox'
import { buildResourceId } from '@/common/utils/resourceId'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { ModifierCardShell } from '@/features/recipe/components/ModifierCardShell'
import {
  captureModifierAdditionBatch,
  type ModifierAdditionAction,
  type ModifierAdditionBatchInput,
  type ModifierAdditionBatchPreview,
} from '@/features/modifier/batchModifierAddition'
import { getModifierById, listModifiers } from '@/features/modifier/modifier.registry'
import {
  createDefaultModifierState,
  patchModifierSchemaWithNodeResources,
} from '@/features/modifier/modifier.state'
import { toResource } from '@/features/modifier/modifier.normalize'
import { commitModifierAddition } from './modifierActions'
import styles from '@/features/calculation/components/BoundaryEditor.module.css'
import batchStyles from './BatchMachineLimitsEditor.module.css'

/** One pending addition owns one accepted input baseline and shared parameter state. */
interface ModifierEdit {
  identity: unknown
  input: ModifierAdditionBatchInput
  action: ModifierAdditionAction
  preview: ModifierAdditionBatchPreview | null
  error: string | null
}

/** Add one configured modifier to reviewed recipes through the existing single-draft workflow.
 * @param props - Accepted workspace selection and current document identity.
 * @param props.selection - Accepted node and edge IDs.
 * @param props.getDocumentIdentity - Read the current application document identity.
 * @returns Shared modifier controls, target review and an atomic apply command.
 */
export function BatchModifiersEditor({
  selection,
  getDocumentIdentity,
}: {
  selection: string
  /** Read the active document session token. */
  getDocumentIdentity: () => unknown
}) {
  const { t } = useTranslation(),
    commit = useDocumentEdit()
  const nodes = useCanvasStore(state => state.nodes),
    edges = useCanvasStore(state => state.edges)
  const recipes = useRecipeStore(state => state.recipes),
    environment = useSettingsStore(state => state.units)
  const input = useMemo<ModifierAdditionBatchInput>(() => {
    const [nodeIds, edgeIds] = JSON.parse(selection || '[[],[]]') as [string[], string[]]
    return {
      nodes: nodes.map(node => ({ ...node, selected: nodeIds.includes(node.id) })),
      edges: edges.map(edge => ({ ...edge, selected: edgeIds.includes(edge.id) })),
      recipes,
      environment,
    }
  }, [selection, nodes, edges, recipes, environment])
  const identity = getDocumentIdentity()
  const [edit, setEdit] = useState<ModifierEdit | null>(null)
  const [failure, setFailure] = useState<{ reason: 'stale' | 'invalid'; message?: string } | null>(
    null,
  )
  const [applied, setApplied] = useState<{ identity: unknown; recipes: typeof recipes } | null>(
    null,
  )
  const dirty = Boolean(edit && (edit.error || edit.preview?.targets.length))
  const matches = useMemo(() => {
    if (!edit || identity !== edit.identity) return false
    if (!edit.preview) return true
    try {
      return (
        captureModifierAdditionBatch(input, edit.preview.action).baseline === edit.preview.baseline
      )
    } catch {
      return false
    }
  }, [input, identity, edit])
  const session = edit && (dirty || matches) ? edit : null
  const preview = session?.preview,
    conflict = dirty && !matches
  const definition = session ? getModifierById(session.action.modifierId) : null
  const outputResources = useMemo(() => {
    if (!session?.preview) return []
    const outputs = session.preview.targets.flatMap(target => {
      const recipe = session.input.recipes[target.nodeId]
      if (!recipe) throw new Error(`Missing previewed recipe: ${target.nodeId}`)
      return [
        ...(recipe.base_outputs ?? recipe.outputs),
        ...(recipe.base_utility_outputs ?? []),
      ].map(toResource)
    })
    // Resource-keyed probability controls must include a probabilistic occurrence even
    // when another recipe produces that same resource with certainty.
    const relevant =
      definition?.id === 'gt_probability_output'
        ? outputs.filter(
            port =>
              typeof port.probability === 'number' && port.probability > 0 && port.probability < 1,
          )
        : outputs
    return [
      ...new Map(relevant.map(port => [buildResourceId(port.category, port.id), port])).values(),
    ]
  }, [session, definition])
  const card =
    definition &&
    patchModifierSchemaWithNodeResources(
      definition,
      definition.id === 'chance_output'
        ? [...new Map(outputResources.map(port => [port.id, port])).values()]
        : outputResources,
    )
  /** Refresh the batch modifier draft from the active selection. */
  const reload = () => {
    setEdit(null)
    setFailure(null)
    setApplied(null)
  }
  /**
   * Apply an edit to the local modifier draft.
   * @param action - Requested modifier edit.
   */
  const change = (action: ModifierAdditionAction) => {
    const captured = session?.input ?? structuredClone(input),
      owner = session?.identity ?? identity
    let next = session?.action.modifierId === action.modifierId ? session.preview : null,
      error: string | null = null
    try {
      next = captureModifierAdditionBatch(captured, action)
    } catch (reason) {
      error = reason instanceof Error ? reason.message : String(reason)
    }
    setEdit({ identity: owner, input: captured, action, preview: next, error })
    setFailure(null)
    setApplied(null)
  }
  /**
   * Commit the modifier changes after revalidating the batch.
   * @returns Whether the modifier changes were accepted.
   */
  const save = () => {
    if (!session?.preview?.targets.length || session.error) {
      setFailure({ reason: 'invalid' })
      return false
    }
    const result = commitModifierAddition(session.preview, {
      identity: session.identity,
      getDocumentIdentity,
      commit,
    })
    if (!result.ok) {
      setFailure(result)
      return false
    }
    setEdit(null)
    setFailure(null)
    setApplied({ identity, recipes: useRecipeStore.getState().recipes })
    return true
  }
  useEditorDraft({ dirty, save, discard: reload })
  /**
   * Resolve the display name shown beside a skipped modifier update.
   * @param id - Skipped node identifier.
   * @returns Recipe machine name, node label, or node identifier in fallback order.
   */
  const skippedName = (id: string) =>
    session?.input.recipes[id]?.machine_name ||
    session?.input.nodes.find(node => node.id === id)?.data.label ||
    id
  return (
    <section
      className={classNames(styles.dialog, styles.sidebar, batchStyles.editor)}
      aria-label={t('batchModifier.title')}
    >
      <form
        onSubmit={event => {
          event.preventDefault()
          save()
        }}
      >
        <div className={classNames(styles.body, batchStyles.body)}>
          <h3>{t('batchModifier.title')}</h3>
          <p className={styles.hint}>{t('batchModifier.scopeHint')}</p>
          <label>
            {t('batchModifier.modifier')}
            <Combobox
              aria-label={t('batchModifier.modifier')}
              value={session?.action.modifierId ?? ''}
              onChange={modifierId => {
                if (!modifierId) {
                  reload()
                  return
                }
                change({
                  modifierId,
                  state: createDefaultModifierState(modifierId),
                  position: session?.action.position ?? 'end',
                })
              }}
              options={[
                { value: '', label: t('batchModifier.choose') },
                ...listModifiers().map(modifier => {
                  const key = modifierNameKeys[modifier.id]
                  return { value: modifier.id, label: key ? t(key) : modifier.name }
                }),
              ]}
            />
          </label>
          {session && (
            <label>
              {t('batchModifier.position')}
              <Combobox
                aria-label={t('batchModifier.position')}
                value={session.action.position}
                onChange={position => {
                  if (position === 'start' || position === 'end')
                    change({ ...session.action, position })
                }}
                options={[
                  { value: 'start', label: t('batchModifier.start') },
                  { value: 'end', label: t('batchModifier.end') },
                ]}
              />
            </label>
          )}
          {card && session && (
            <ModifierCardShell
              modifier={card}
              state={session.action.state}
              isFixedModifier={false}
              onRemove={reload}
              recipeOutputs={outputResources}
              onChange={(key, value) =>
                change({ ...session.action, state: { ...session.action.state, [key]: value } })
              }
            />
          )}
          {preview && (
            <>
              <p>{t('batchModifier.scope', { count: preview.targets.length })}</p>
              <ul>
                {preview.targets.map(target => (
                  <li key={target.nodeId}>
                    <strong>{target.name}</strong> <small>{target.nodeId}</small>
                  </li>
                ))}
              </ul>
              <p>{t('batchModifier.skipped', { count: preview.skipped.length })}</p>
              <ul>
                {preview.skipped.map(item => (
                  <li key={item.nodeId}>
                    <strong>{skippedName(item.nodeId)}</strong>
                    {skippedName(item.nodeId) !== item.nodeId && (
                      <>
                        {' '}
                        <small>{item.nodeId}</small>
                      </>
                    )}{' '}
                    · {t(`batchModifier.skip.${item.reason}`)}
                  </li>
                ))}
              </ul>
              <p>{t('batchModifier.selectedEdges', { count: preview.selectedEdgeIds.length })}</p>
            </>
          )}
          {(conflict || failure?.reason === 'stale') && (
            <p role="alert">{t('workspace.conflict')}</p>
          )}
          {(session?.error || failure?.reason === 'invalid') && (
            <p role="alert">
              {t('batchModifier.invalid')} {session?.error || failure?.message}
            </p>
          )}
          {applied && applied.identity === identity && applied.recipes === recipes && !edit && (
            <p role="status">{t('batchModifier.applied')}</p>
          )}
        </div>
        <footer className={styles.footer}>
          <button type="button" onClick={reload}>
            {t('workspace.reload')}
          </button>
          <button
            className={styles.primary}
            type="submit"
            disabled={!preview?.targets.length || !dirty || conflict || Boolean(session?.error)}
          >
            {t('batchModifier.apply', { count: preview?.targets.length ?? 0 })}
          </button>
        </footer>
      </form>
    </section>
  )
}
