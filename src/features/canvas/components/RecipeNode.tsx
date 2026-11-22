import { translateDiagnostic } from '@/common/i18n/translateDiagnostic'
import { categoryDisplayName } from '@/common/i18n/resourceLabels'
import { t, useTranslation } from '@/common/i18n'
import { useSettingsStore } from '@/features/settings/settings.store'
import { UnitSystem } from '@/common/units/UnitSystem'
import { Fragment, useLayoutEffect, useMemo, type CSSProperties } from 'react'
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from 'reactflow'
import type { RecipeNodeData } from '@/common/types/recipe'
import type { GraphNodeOf } from '@/common/types/graphNode'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { previewModifierPipeline } from '@/features/modifier/modifier.pipeline'
import type { ResourceIo } from '@/common/types/resource'
import { classNames } from '@/common/components/classNames'
import styles from './RecipeNode.module.css'
import { groupPortsByCategory } from '../groupPortsByCategory'
import { resourceGeometrySignature } from '../nodeGeometry'
import { GlobalPortIcon } from './nodes/GlobalPortIcon'
import { NodeDetails } from './nodes/NodePresentation'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { NodeFrame, NodeHeader, NodeResourceLayout } from './nodes/NodeFrame'
import {
  NodeCategoryHeading,
  NodeQuantity,
  NodeResourceIdentity,
  NodeResourceRow,
} from './NodeResource'
import { PortPolicyBadge } from './PortPolicyBadge'
import { PortSupplyStatus } from './nodes/PortSupplyStatus'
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
        const {
          port,
          portId,
          definition: category,
          resourceName,
          actual,
          policy,
          presentation,
          formatRate,
          probabilityLabel,
        } = entry
        const inventory = port.consumable === false || port.probability === 0
        const input = direction === 'input'
        const previous = grouped[index - 1]
        const startsCategory = previous && previous.category !== entry.category
        const details = `${presentation.amount} · ${probabilityLabel}`
        return (
          <Fragment key={portId}>
            {(!previous || startsCategory) && (
              <NodeCategoryHeading
                label={categoryDisplayName(category.id, category.displayName)}
                color={category.themeColor}
                separated={Boolean(startsCategory)}
              />
            )}
            <NodeResourceRow
              mode={mode}
              className={styles.port}
              style={{ '--port-color': category.themeColor } as CSSProperties}
              identity={
                <NodeResourceIdentity
                  name={resourceName || t('canvas.unnamed_resource')}
                  title={`${resourceName} (${port.id})`}
                >
                  {inventory && (
                    <span className={styles.inventoryTag}>{t('canvas.inventory')}</span>
                  )}
                  <PortSupplyStatus
                    name={resourceName || t('canvas.this_input')}
                    policy={input && !inventory ? policy : undefined}
                    formatAmount={formatRate}
                  />
                </NodeResourceIdentity>
              }
              actual={
                <NodeQuantity
                  value={presentation.rateNumber}
                  unit={presentation.rateUnit}
                  title={actual === undefined ? t('shell.idle') : presentation.rate}
                />
              }
              policy={
                <PortPolicyBadge
                  presentation={mode === 'detailed' ? 'detailed' : 'summary'}
                  policy={policy}
                  formatQuantity={presentation.formatQuantity}
                  formatAmount={formatRate}
                />
              }
              details={details}
              detailsTitle={details}
              auxiliaryAction={
                mode === 'detailed' && (
                  <NodeDetails
                    inline
                    title={resourceName || port.id}
                    label={`${resourceName || port.id} · ${t('canvas.nodeDetails')}`}
                  >
                    <p>{details}</p>
                    <p>{actual === undefined ? t('shell.idle') : presentation.rate}</p>
                    <PortPolicyBadge
                      policy={policy}
                      formatQuantity={presentation.formatQuantity}
                      formatAmount={formatRate}
                    />
                  </NodeDetails>
                )
              }
              port={
                port.routing_mode === 'global' ? (
                  <GlobalPortIcon portId={portId} direction={input ? 'input' : 'output'} />
                ) : (
                  <Handle
                    id={portId}
                    type={input ? 'target' : 'source'}
                    position={input ? Position.Left : Position.Right}
                    className={classNames(styles.handle, input ? styles.left : styles.right)}
                  />
                )
              }
            />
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
