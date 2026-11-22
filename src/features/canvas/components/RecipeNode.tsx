import { InspectNetworkButton } from '@/features/calculation/components/InspectNetworkButton'
import { translateDiagnostic } from '@/common/i18n/translateDiagnostic'
import { categoryDisplayName } from '@/common/i18n/resourceLabels'
import { t, useTranslation } from '@/common/i18n'
import { Icon } from '@/common/components/Icon'
import { useDocumentEdit } from '@/common/components/DocumentEditContext'
import { usePlanningEditor } from '@/features/calculation/contexts/PlanningEditorContext'
import { portKey } from '@/common/utils/portAddress'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { buildResourceId } from '@/common/utils/resourceId'
import { useSettingsStore } from '@/features/settings/settings.store'
import { UnitSystem } from '@/common/units/UnitSystem'
import { portIdentity } from '@/common/utils/ports'
import { Fragment, useLayoutEffect, useMemo, type CSSProperties } from 'react'
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from 'reactflow'
import type { RecipeNodeData } from '@/common/types/recipe'
import type { GraphNodeOf } from '@/common/types/graphNode'
import { useRecipeEditor } from '@/features/recipe/contexts/RecipeEditorContext'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { previewModifierPipeline } from '@/features/modifier/modifier.pipeline'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { resolveCategoryDef } from '@/features/recipe/recipe.endpointNorm'
import { recipePortPresentation } from '@/features/canvas/recipePortPresentation'
import { formatProbability, formatMachineExact, formatCapEx } from '@/common/utils/format'
import type { ResourceIo, NormalizedResource } from '@/common/types/resource'
import { classNames } from '@/common/components/classNames'
import styles from './RecipeNode.module.css'
import { groupPortsByCategory } from '../groupPortsByCategory'
import { resourceGeometrySignature } from '../nodeGeometry'
import { GlobalPortIcon } from './nodes/GlobalPortIcon'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { NodeDetails } from './nodes/NodePresentation'
import { NodeFrame, NodeHeader, NodeResourceLayout } from './nodes/NodeFrame'
import {
  NodeCategoryHeading,
  NodeQuantity,
  NodeResourceIdentity,
  NodeResourceRow,
} from './NodeResource'
import { PortPolicyBadge } from './PortPolicyBadge'
import { PortSupplyStatus } from './nodes/PortSupplyStatus'
import { MachineLimit } from './MachineLimit'
import { ModifierBadges, ModifierDetails } from './ModifierBadges'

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
  const commitEdit = useDocumentEdit()
  useTranslation()
  const { onEdit, onAutoFill } = useRecipeEditor()
  const openPlanning = usePlanningEditor()
  const portPolicies = useCanvasStore(state => state.networkConfiguration.ports)
  const categories = useGlobalResourceTable(state => state.categories)
  const resourceEntries = useGlobalResourceTable(state => state.entries)
  const overrides = useGlobalResourceTable(state => state.overrides)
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
  const machineName = recipe.machine_name
  const implemented = recipe?.is_implemented ?? false
  const modifiers = recipe.active_modifiers ?? []
  const allPorts = [
    ...payload.recipe_inputs,
    ...payload.recipe_outputs,
    ...payload.utility_inputs,
    ...payload.utility_outputs,
  ]
  const hasUtilities = payload.utility_inputs.length > 0 || payload.utility_outputs.length > 0

  /**
   * Render resource ports with their category grouping and handles.
   * @param resources - Normalized inputs or outputs for the recipe.
   * @param direction - Direction controlling the presentation and connection handles.
   * @returns Grouped port list for that direction.
   */
  const renderPorts = (resources: NormalizedResource[], direction: ResourceIo) => (
    <ul className={styles.ports}>
      {groupPortsByCategory(resources).map((port, index, grouped) => {
        const portId = portIdentity(port)
        const category = resolveCategoryDef(
          port.utility_type ?? port.category,
          categories,
          overrides,
        )
        const resourceName =
          resourceEntries[buildResourceId(port.category, port.id)]?.displayName || port.id
        const actual = data.port_throughputs?.[portId]
        const policy = portPolicies[portKey(id, portId)]
        const presentation = recipePortPresentation(
          port,
          payload,
          actual,
          units,
          category,
          policy?.semantics,
        )
        const inventory = port.consumable === false || port.probability === 0
        const input = direction === 'input'
        /** Format policy and supply amounts in the port's display unit.
         * @param amount - Canonical amount for this port.
         * @returns Formatted rate for the current recipe and unit environment.
         */
        const formatRate = (amount: number) =>
          recipePortPresentation(port, payload, amount, units, category).rateValue
        const previous = grouped[index - 1]
        const startsCategory =
          previous &&
          (previous.utility_type ?? previous.category) !== (port.utility_type ?? port.category)
        const details = `${presentation.amount} · ${t('recipeDisplay.probability', { value: formatProbability(port.probability ?? 1) })}`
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
      <NodeHeader
        title={machineName || t('canvas.unnamed_machine')}
        titleAccessory={<ModifierBadges modifiers={modifiers} />}
        actions={
          <>
            <button
              className={styles.editButton}
              onClick={() =>
                commitEdit(() =>
                  useRecipeStore.getState().updateRecipe(id, { is_implemented: !implemented }),
                )
              }
              aria-label={t('canvas.toggle_built_status')}
              aria-pressed={implemented}
              title={implemented ? t('canvas.remove_built_mark') : t('canvas.mark_built')}
            >
              <Icon name="check" size={15} />
            </button>
            <button
              className={styles.editButton}
              onClick={() => onAutoFill(id)}
              aria-label={t('canvas.fill_ports')}
              title={t('canvas.fill_unconnected_ports')}
            >
              <Icon name="wand" size={15} />
            </button>
            <button
              className={styles.editButton}
              onClick={() => openPlanning(id)}
              aria-label={t('canvas.supplyAndBoundaries')}
              title={t('canvas.supplyAndBoundaries')}
            >
              <Icon name="boundary" size={15} />
            </button>
            <button
              className={styles.editButton}
              onClick={() => onEdit(id)}
              aria-label={t('canvas.edit_recipe')}
              title={t('canvas.edit_recipe')}
            >
              <Icon name="settings" />
            </button>
            <NodeDetails title={machineName || t('canvas.unnamed_machine')}>
              <p>
                {t('recipeDisplay.cycle', { value: formatMachineExact(payload.duration_seconds) })}
              </p>
              <p>
                {t('canvas.running_machines_installed_machines_utilization', {
                  p0:
                    data.operating_equivalent === undefined
                      ? '—'
                      : formatMachineExact(data.operating_equivalent),
                  p1:
                    data.planned_installed === undefined
                      ? '—'
                      : formatCapEx(data.planned_installed),
                  p2: data.utilization == null ? '—' : formatProbability(data.utilization),
                })}
              </p>
              <dl className={styles.equipment}>
                <div>
                  <dt>{t('canvas.recommended_installation')}</dt>
                  <dd>{data.recommended_installed ?? '—'}</dd>
                </div>
                <div>
                  <dt>{t('canvas.existing_equipment')}</dt>
                  <dd>{data.existing_installed ?? t('canvas.unconfirmed')}</dd>
                </div>
                <div>
                  <dt>{t('canvas.additional_equipment')}</dt>
                  <dd>{data.additional_installed ?? t('canvas.unconfirmed')}</dd>
                </div>
              </dl>
              <ul className={styles.coefficients}>
                {allPorts.map(port => {
                  const category = resolveCategoryDef(
                    port.utility_type ?? port.category,
                    categories,
                    overrides,
                  )
                  const policy = portPolicies[portKey(id, portIdentity(port))]
                  const presentation = recipePortPresentation(
                    port,
                    payload,
                    data.port_throughputs?.[portIdentity(port)],
                    units,
                    category,
                    policy?.semantics,
                  )
                  return (
                    <li key={portIdentity(port)}>
                      <span>
                        {port.id}
                        <InspectNetworkButton nodeId={id} portId={portIdentity(port)} />
                        <small>
                          {port.routing_mode === 'global'
                            ? `${t('canvas.global_bus')}: ${policy?.scopeId ?? 'document'} / ${policy?.busId ?? 'default'}`
                            : portIdentity(port)}
                        </small>
                      </span>
                      <span>
                        {presentation.amount}
                        <small>
                          {data.port_throughputs?.[portIdentity(port)] === undefined
                            ? t('shell.idle')
                            : presentation.rate}
                        </small>
                        <small>
                          {t('recipeDisplay.probability', {
                            value: formatProbability(port.probability ?? 1),
                          })}
                        </small>
                        <PortPolicyBadge
                          policy={policy}
                          formatQuantity={presentation.formatQuantity}
                          formatAmount={amount =>
                            recipePortPresentation(port, payload, amount, units, category).rateValue
                          }
                        />
                      </span>
                    </li>
                  )
                })}
              </ul>
              <p>{t('recipeDisplay.modifiers', { count: modifiers.length })}</p>
              <ModifierDetails modifiers={modifiers} />
            </NodeDetails>
          </>
        }
      />
      <section className={styles.machineOverview} data-density={mode}>
        <div className={styles.machineSummary}>
          <div className={styles.primaryCount}>
            <span>
              {data.planned_installed === undefined && data.operating_equivalent !== undefined
                ? t('canvas.running')
                : t('recipeDisplay.installed')}
            </span>
            <strong>
              {data.planned_installed !== undefined
                ? formatCapEx(data.planned_installed)
                : data.operating_equivalent !== undefined
                  ? formatMachineExact(data.operating_equivalent)
                  : '—'}
            </strong>
            <small>{t('canvas.machines')}</small>
          </div>
          {mode !== 'compact' && (
            <div className={styles.auxiliaryCount}>
              {t('canvas.running')}{' '}
              <strong>
                {data.operating_equivalent === undefined
                  ? '—'
                  : formatMachineExact(data.operating_equivalent)}
              </strong>
              {mode === 'detailed' && (
                <span>
                  {' '}
                  · {t('canvas.utilization')}{' '}
                  {data.utilization == null ? '—' : formatProbability(data.utilization)}
                </span>
              )}
            </div>
          )}
          <MachineLimit id={id} />
        </div>
      </section>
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
          {renderPorts(payload.recipe_inputs, 'input')}
        </section>
        <section className={styles.outputSection}>
          <h3>{t('canvas.outputs')}</h3>
          {renderPorts(payload.recipe_outputs, 'output')}
        </section>
      </NodeResourceLayout>
      {hasUtilities && (
        <NodeResourceLayout className={classNames(styles.flowGroup, styles.utilities)}>
          <section className={styles.inputSection}>
            <h3>{t('canvas.utility_inputs')}</h3>
            {renderPorts(payload.utility_inputs, 'input')}
          </section>
          <section className={styles.outputSection}>
            <h3>{t('canvas.utility_outputs')}</h3>
            {renderPorts(payload.utility_outputs, 'output')}
          </section>
        </NodeResourceLayout>
      )}
    </NodeFrame>
  )
}
