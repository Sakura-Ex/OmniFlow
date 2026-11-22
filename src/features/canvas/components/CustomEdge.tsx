import { t, useTranslation } from '@/common/i18n'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useEdgeDisplayStore } from '@/features/settings/edgeDisplay.store'
import { edgePresentation } from '../edgePresentation'
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from 'reactflow'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { FALLBACK_CATEGORY } from '@/features/resource-registry/registry.defaults'
import type { ResourceCategoryDef } from '@/common/types/registry'
import { getCategory } from '@/common/utils/resourceId'
import { classNames } from '@/common/components/classNames'
import styles from './CustomEdge.module.css'

/**
 * Resolve the edge colour based on the resource category of the connected handle.
 * @param categories - Map of resource category definitions.
 * @param handleId - The source or target handle identifier, or null.
 * @returns The hex colour string for the edge.
 */
function resolveEdgeColor(
  categories: Record<string, ResourceCategoryDef>,
  handleId?: string | null,
): string {
  if (!handleId) return FALLBACK_CATEGORY.themeColor
  const categoryId = getCategory(handleId)
  const exact = categories[categoryId]
  if (exact) return exact.themeColor
  const colonIdx = categoryId.indexOf(':')
  if (colonIdx > 0) {
    const ns = categoryId.slice(0, colonIdx)
    const nsMatch = categories[ns]
    if (nsMatch) return nsMatch.themeColor
  }
  return FALLBACK_CATEGORY.themeColor
}

/**
 * Custom edge component for ReactFlow.
 * Renders a bezier-styled edge colored by the resource category of the connected handle,
 * with optional resource labels and verified endpoint connection descriptions.
 *
 * @param props - Edge props from ReactFlow
 * @param props.id - Unique edge identifier
 * @param props.sourceX - Source node X coordinate
 * @param props.sourceY - Source node Y coordinate
 * @param props.targetX - Target node X coordinate
 * @param props.targetY - Target node Y coordinate
 * @param props.sourcePosition - Source handle position
 * @param props.targetPosition - Target handle position
 * @param props.sourceHandleId - Source handle identifier
 * @param props.targetHandleId - Target handle identifier
 * @param props.markerEnd - End marker definition for the edge arrow
 * @returns Rendered JSX element for the custom edge.
 */
export function CustomEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  sourceHandleId,
  targetHandleId,
  markerEnd,
}: EdgeProps) {
  useTranslation()
  const categories = useGlobalResourceTable(state => state.categories)
  const entries = useGlobalResourceTable(state => state.entries)
  const showLabels = useEdgeDisplayStore(state => state.showLabels)
  const edge = useCanvasStore(s => s.edges.find(e => e.id === id))
  const source = useCanvasStore(s => s.nodes.find(n => n.id === edge?.source))
  const target = useCanvasStore(s => s.nodes.find(n => n.id === edge?.target))
  const sourceRecipe = useRecipeStore(s => s.recipes[edge?.source ?? ''])
  const targetRecipe = useRecipeStore(s => s.recipes[edge?.target ?? ''])
  const presentation = edgePresentation(
    { sourceHandle: sourceHandleId, targetHandle: targetHandleId },
    source,
    target,
    sourceRecipe,
    targetRecipe,
  )
  const resourceId = presentation.resourceId
  const label = resourceId
    ? entries[resourceId]?.displayName || resourceId
    : t('edge.resourceUnknown')
  /**
   * Choose the machine name, node label or ID for the edge description.
   * @param node - Endpoint node, if present in the graph.
   * @param machineName - Authoritative recipe machine name, when available.
   * @returns Accessible endpoint name or an unknown placeholder.
   */
  const nodeName = (node: typeof source, machineName?: string) =>
    machineName || (typeof node?.data.label === 'string' && node.data.label) || node?.id || '?'
  const connection = t('edge.connection', {
    source: nodeName(source, sourceRecipe?.machine_name),
    target: nodeName(target, targetRecipe?.machine_name),
  })
  const identity = `${edge?.source ?? '?'} [${sourceHandleId ?? '?'}] → ${edge?.target ?? '?'} [${targetHandleId ?? '?'}]`
  const resources =
    resourceId ??
    `${presentation.source?.resourceId ?? '?'} → ${presentation.target?.resourceId ?? '?'}`
  const description = [
    label,
    resources,
    connection,
    identity,
    presentation.reason ? t(`edge.${presentation.reason}`) : '',
  ]
    .filter(Boolean)
    .join('\n')
  const color = `color-mix(in srgb, ${resolveEdgeColor(categories, resourceId)} var(--resource-ink-weight), var(--text-strong))`

  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  })

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{ stroke: color, strokeWidth: 2 }}
        markerEnd={markerEnd}
      />
      {showLabels && (
        <EdgeLabelRenderer>
          <div
            title={description}
            aria-label={description}
            role="note"
            tabIndex={0}
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              color,
            }}
            className={classNames(styles.label, 'nodrag nopan')}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
