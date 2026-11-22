import { t, useTranslation } from '@/common/i18n'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { resolveCategoryDef } from '@/features/recipe/recipe.endpointNorm'
import { useEffect, useMemo } from 'react'
import { useUpdateNodeInternals, type NodeProps } from 'reactflow'
import { useNodeData } from '@/features/canvas/contexts/NodeDataContext'
import styles from './SplitterNode.module.css'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { splitterGeometrySignature } from '../nodeGeometry'
import { NodeFrame, NodeHeader } from './nodes/NodeFrame'
import { useSettingsStore } from '@/features/settings/settings.store'
import { UnitSystem } from '@/common/units/UnitSystem'
import { defaultResourceUnit } from '@/common/units/defaults'
import { buildUnitSuffix } from '@/features/resource-registry/registry.units'
import { buildResourceId } from '@/common/utils/resourceId'
import { formatOpExRate } from '@/common/utils/format'
import { SplitterAdvancedEditor } from './SplitterAdvancedEditor'
import { SplitterPortSections } from './SplitterPortSections'
import { SplitterNodeDetails } from './SplitterNodeDetails'
import { useSplitterDraft, type SplitterNodeDataWithThroughputs } from './useSplitterDraft'

/**
 * Edit branch ratios together while retaining the last valid allocation on the canvas.
 * @param props - React Flow node properties.
 * @param props.id - Persistent splitter identity.
 * @param props.data - Serializable allocation and verified port throughputs.
 * @returns Compact allocation card with an atomic, schema-validated draft.
 */
export function SplitterNode({ id, data }: NodeProps<SplitterNodeDataWithThroughputs>) {
  useTranslation()
  const displayMode = useNodeDisplayStore(state => state.mode)
  const { updateNodeData } = useNodeData()
  const updateNodeInternals = useUpdateNodeInternals()
  const categories = useGlobalResourceTable(state => state.categories)
  const overrides = useGlobalResourceTable(state => state.overrides)
  const entries = useGlobalResourceTable(state => state.entries)
  const environment = useSettingsStore(state => state.units)
  const units = useMemo(() => new UnitSystem(environment), [environment])
  const draft = useSplitterDraft({ id, data, updateNodeData })
  const category = resolveCategoryDef(draft.shown.input.category, categories, overrides)
  const handleSignature = splitterGeometrySignature(
    draft.shown.input.portId,
    draft.shown.outputs.map(output => output.portId),
    data.outputs.map(output => output.portId),
  )
  useEffect(() => updateNodeInternals(id), [id, handleSignature, updateNodeInternals])
  const shown = draft.shown
  const resourceName =
    entries[buildResourceId(shown.input.category, shown.input.id)]?.displayName || shown.input.id
  const expression =
    shown.input.displayUnit ??
    shown.input.unit ??
    defaultResourceUnit(shown.input.category, shown.input.id)
  const suffix = buildUnitSuffix(expression, 'rate_per_sec', units)
  /**
   * Format an available branch rate in the selected units.
   * @param value - Canonical branch rate per second, or undefined when unavailable.
   * @returns Formatted numeric rate or an unavailable placeholder.
   */
  const rate = (value: number | undefined) =>
    value === undefined ? '—' : formatOpExRate(units.fromRate(value, expression, 'rate_per_sec'))
  return (
    <NodeFrame className={styles.node} mode={displayMode}>
      <NodeHeader
        title={t('canvas.splitter')}
        actions={
          <SplitterNodeDetails
            id={id}
            data={data}
            shown={shown}
            resourceName={resourceName}
            suffix={suffix}
            rate={rate}
            advanced={draft.advanced}
            onToggleAdvanced={draft.toggleAdvanced}
          />
        }
      />
      <SplitterPortSections
        data={data}
        draft={draft}
        category={category}
        displayMode={displayMode}
        resourceName={resourceName}
        suffix={suffix}
        rate={rate}
      >
        {draft.advanced && (
          <SplitterAdvancedEditor
            shown={shown}
            change={draft.change}
            setResource={draft.setResource}
          />
        )}
      </SplitterPortSections>
    </NodeFrame>
  )
}
