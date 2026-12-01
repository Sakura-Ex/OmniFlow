import type { GraphNode } from '@/common/types/graphNode'
import type { ManualLayoutAction } from '@/features/canvas/manualLayout'
import type { NodeGroup } from '@/features/canvas/nodeGroups'
import type { ProductionLayoutDirection } from '@/features/canvas/productionLayout'
import type { Command } from './command'

/** Menu group intents use the same captured-target owner as the object browser. */
export type MenuGroupAction = 'create' | 'rename' | 'ungroup'

/** Find the nonempty group exactly covered by the current node selection.
 * @param nodes - Current document nodes and their selection.
 * @param groups - Current document groups.
 * @returns The complete selected group, if any.
 */
export function selectedArrangeGroup(nodes: readonly GraphNode[], groups: readonly NodeGroup[]) {
  const ids = nodes.filter(node => node.selected).map(node => node.id)
  return groups.find(
    group =>
      group.nodeIds.length > 0 &&
      group.nodeIds.length === ids.length &&
      group.nodeIds.every(id => ids.includes(id)),
  )
}

/** Pure presentation inputs; owning actions already implement their entry policies. */
interface ArrangeBindings {
  nodes: readonly GraphNode[]
  groups: readonly NodeGroup[]
  /**
   * Apply an alignment or distribution action.
   * @param action - Requested manual arrangement.
   */
  onManualLayout?: (action: ManualLayoutAction) => void
  /**
   * Lay out the production graph along the specified axis.
   * @param direction - Flow direction.
   * @param byGroup - Whether to use the document groups in layout.
   */
  onProductionLayout?: (direction: ProductionLayoutDirection, byGroup?: boolean) => void
  /**
   * Run a group command against the current selection.
   * @param action - Requested group action.
   */
  onGroup?: (action: MenuGroupAction) => void
}

/** Bind Arrange metadata and availability without adding authorization or shortcuts.
 * @param bindings - Current selection and existing layout/group owners.
 * @returns Fifteen commands in the existing menu groups.
 */
export function createArrangeCommands(bindings: ArrangeBindings) {
  const count = bindings.nodes.filter(node => node.selected).length
  const hasGroup = Boolean(selectedArrangeGroup(bindings.nodes, bindings.groups))
  /**
   * Build a production layout command with graph availability checks.
   * @param direction - Flow direction.
   * @param labelKey - Translation key for the menu item.
   * @param byGroup - Whether to use the document groups in layout.
   * @returns Menu command for the selected layout mode.
   */
  const production = (
    direction: ProductionLayoutDirection,
    labelKey: Command['labelKey'],
    byGroup = false,
  ): Command => ({
    id: `arrange.production.${byGroup ? 'grouped.' : ''}${direction}`,
    labelKey,
    icon: byGroup ? 'folder' : 'wand',
    enabled: count >= 2,
    run: bindings.onProductionLayout
      ? () =>
          byGroup
            ? bindings.onProductionLayout?.(direction, true)
            : bindings.onProductionLayout?.(direction)
      : undefined,
  })
  /**
   * Build a manual layout command with a selection availability check.
   * @param action - Requested alignment or distribution.
   * @param labelKey - Translation key for the menu item.
   * @returns Menu command for the selected arrangement.
   */
  const manual = (action: ManualLayoutAction, labelKey: Command['labelKey']): Command => ({
    id: `arrange.${action}`,
    labelKey,
    icon: 'selectAll',
    enabled: count >= (action === 'horizontal' || action === 'vertical' ? 3 : 2),
    run: bindings.onManualLayout ? () => bindings.onManualLayout?.(action) : undefined,
  })
  /**
   * Build a group command with a selection availability check.
   * @param action - Requested group action.
   * @param labelKey - Translation key for the menu item.
   * @returns Menu command for the selected group action.
   */
  const group = (action: MenuGroupAction, labelKey: Command['labelKey']): Command => ({
    id: `arrange.${action}`,
    labelKey,
    icon: action === 'ungroup' ? 'unlink' : 'folder',
    enabled: action === 'create' ? count >= 1 : hasGroup,
    run: bindings.onGroup ? () => bindings.onGroup?.(action) : undefined,
  })
  return {
    productionHorizontal: production('horizontal', 'action.arrangeLeftToRight'),
    productionVertical: production('vertical', 'action.arrangeTopToBottom'),
    groupedHorizontal: production('horizontal', 'action.arrangeGroupsLeftToRight', true),
    groupedVertical: production('vertical', 'action.arrangeGroupsTopToBottom', true),
    left: manual('left', 'action.alignLeft'),
    center: manual('center', 'action.alignCenter'),
    right: manual('right', 'action.alignRight'),
    top: manual('top', 'action.alignTop'),
    middle: manual('middle', 'action.alignMiddle'),
    bottom: manual('bottom', 'action.alignBottom'),
    horizontal: manual('horizontal', 'action.distributeHorizontally'),
    vertical: manual('vertical', 'action.distributeVertically'),
    create: group('create', 'action.groupSelection'),
    rename: group('rename', 'action.renameGroup'),
    ungroup: group('ungroup', 'action.ungroup'),
  }
}

/** Bound Arrange menu actions; no existing keyboard bindings. */
export type ArrangeCommands = ReturnType<typeof createArrangeCommands>
