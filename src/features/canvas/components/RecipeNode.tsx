import { translateDiagnostic } from '@/common/i18n/translateDiagnostic'
import { categoryDisplayName } from '@/common/i18n/resourceLabels'
import { t, useTranslation } from '@/common/i18n'
import { useSettingsStore } from '@/features/settings/settings.store'
import { UnitSystem } from '@/common/units/UnitSystem'
import { Fragment, useLayoutEffect, useMemo } from 'react'
import { useUpdateNodeInternals, type NodeProps } from 'reactflow'
import type { RecipeNodeData } from '@/common/types/recipe'
import type { GraphNodeOf } from '@/common/types/graphNode'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { previewModifierPipeline } from '@/features/modifier/modifier.pipeline'
import type { ResourceIo } from '@/common/types/resource'
import { classNames } from '@/common/components/classNames'
import styles from './RecipeNode.module.css'
import { groupPortsByCategory } from '../groupPortsByCategory'
import { resourceGeometrySignature } from '../nodeGeometry'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { NodeFrame, NodeHeader, NodeResourceLayout } from './nodes/NodeFrame'
import { NodeCategoryHeading } from './NodeResource'
import { RecipePortRow } from './RecipePortRow'
import { useRecipeCardPorts, type RecipeCardPort } from './useRecipeCardPorts'
import { RecipeCoefficients } from './RecipeCoefficients'
import { RecipeEquipmentDetails } from './RecipeEquipmentDetails'
import { RecipeMachineSummary } from './RecipeMachineSummary'
import { RecipeHeader } from './RecipeHeader'
import { ModifierDetails } from './ModifierBadges'

/**
 * Present one recipe with readable resource flows and a compact installation summary.
 * @param props - React Flow node props.
 * @param props.id - Persistent node identity.
 * @param props.data - Editable recipe and verified presentation values.
 * @returns Recipe card with independent persistent resource handles.
 */
export function RecipeNode(props: NodeProps<GraphNodeOf<'recipeNode'>['data']>) {
  const recipe = useRecipeStore(state => state.recipes[props.id])
  const mode = useNodeDisplayStore(state => state.mode)
  useTranslation()
  if (!recipe)
    return (
      <NodeFrame mode={mode} className={styles.card}>
        <NodeHeader title={props.data.label ?? props.id} actions={null} />
        <p role="status">{t('canvas.missing_recipe')}</p>
      </NodeFrame>
    )
  return <AvailableRecipeNode {...props} recipe={recipe} />
}

/** Render a recipe card only after its authoritative record has been resolved.
 * @param props - Renderer values and the recipe owned by the recipe store.
 * @param props.id - Persistent node identity.
 * @param props.data - Presentation projection.
 * @param props.recipe - Authoritative recipe inputs.
 * @returns A fully interactive recipe card.
 */
function AvailableRecipeNode({
  id,
  data,
  recipe,
}: NodeProps<GraphNodeOf<'recipeNode'>['data']> & { recipe: RecipeNodeData }) {
  const mode = useNodeDisplayStore(state => state.mode)
  useTranslation()
  const storedPayload = useRecipeStore(state => state.getPayload(id))
  const environment = useSettingsStore(state => state.units)
  const units = useMemo(() => new UnitSystem(environment), [environment])
  const payload = useMemo(
    () => storedPayload ?? previewModifierPipeline(recipe, environment),
    [storedPayload, recipe, environment],
  )
  const updateNodeInternals = useUpdateNodeInternals()
  const handleSignature = resourceGeometrySignature([
    payload.recipe_inputs,
    payload.recipe_outputs,
    payload.utility_inputs,
    payload.utility_outputs,
  ])
  const blocked = !payload.eligibility.eligible
  useLayoutEffect(() => {
    updateNodeInternals(id)
  }, [id, handleSignature, blocked, updateNodeInternals])
  const modifiers = recipe.active_modifiers ?? []
  const ports = useRecipeCardPorts(id, payload, data.port_throughputs, units)
  const allPorts = [
    ...ports.inputs,
    ...ports.outputs,
    ...ports.utilityInputs,
    ...ports.utilityOutputs,
  ]
  const hasUtilities = payload.utility_inputs.length > 0 || payload.utility_outputs.length > 0

  /**
   * Render resource ports with their category grouping and handles.
   * @param resources - Normalized inputs or outputs for the recipe.
   * @param direction - Direction controlling the presentation and connection handles.
   * @returns Grouped port list for that direction.
   */
  const renderPorts = (resources: RecipeCardPort[], direction: ResourceIo) => (
    <ul className={styles.ports}>
      {groupPortsByCategory(resources).map((entry, index, grouped) => {
        const { portId, definition: category } = entry
        const previous = grouped[index - 1]
        const startsCategory = previous && previous.category !== entry.category
        return (
          <Fragment key={portId}>
            {(!previous || startsCategory) && (
              <NodeCategoryHeading
                label={categoryDisplayName(category.id, category.displayName)}
                color={category.themeColor}
                separated={Boolean(startsCategory)}
              />
            )}
            <RecipePortRow entry={entry} mode={mode} direction={direction} />
          </Fragment>
        )
      })}
      {!resources.length && <li className={styles.empty}>{t('canvas.none')}</li>}
    </ul>
  )

  return (
    <NodeFrame className={classNames(styles.card, blocked && styles.blocked)} mode={mode}>
      <RecipeHeader
        id={id}
        title={recipe.machine_name || t('canvas.unnamed_machine')}
        implemented={recipe.is_implemented ?? false}
        modifiers={modifiers}
      >
        <RecipeEquipmentDetails durationSeconds={payload.duration_seconds} result={data} />
        <RecipeCoefficients nodeId={id} ports={allPorts} />
        <p>{t('recipeDisplay.modifiers', { count: modifiers.length })}</p>
        <ModifierDetails modifiers={modifiers} />
      </RecipeHeader>
      <RecipeMachineSummary
        id={id}
        mode={mode}
        plannedInstalled={data.planned_installed}
        operatingEquivalent={data.operating_equivalent}
        utilization={data.utilization}
      />
      {!payload.eligibility.eligible && (
        <div
          className={styles.warning}
          title={payload.eligibility.reasons.map(reason => translateDiagnostic(reason)).join('; ')}
        >
          {t('canvas.cannot_run')}{' '}
          {translateDiagnostic(payload.eligibility.reasons[0] ?? t('canvas.check_recipe_settings'))}
        </div>
      )}
      <NodeResourceLayout className={styles.flowGroup}>
        <section className={styles.inputSection}>
          <h3>{t('canvas.inputs')}</h3>
          {renderPorts(ports.inputs, 'input')}
        </section>
        <section className={styles.outputSection}>
          <h3>{t('canvas.outputs')}</h3>
          {renderPorts(ports.outputs, 'output')}
        </section>
      </NodeResourceLayout>
      {hasUtilities && (
        <NodeResourceLayout className={classNames(styles.flowGroup, styles.utilities)}>
          <section className={styles.inputSection}>
            <h3>{t('canvas.utility_inputs')}</h3>
            {renderPorts(ports.utilityInputs, 'input')}
          </section>
          <section className={styles.outputSection}>
            <h3>{t('canvas.utility_outputs')}</h3>
            {renderPorts(ports.utilityOutputs, 'output')}
          </section>
        </NodeResourceLayout>
      )}
    </NodeFrame>
  )
}
