import type { ReactNode } from 'react'
import { Icon } from '@/common/components/Icon'
import { useDocumentEdit } from '@/common/components/DocumentEditContext'
import { t } from '@/common/i18n'
import type { ActiveModifier } from '@/common/types/recipe'
import { usePlanningEditor } from '@/features/calculation/contexts/PlanningEditorContext'
import { useRecipeEditor } from '@/features/recipe/contexts/RecipeEditorContext'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { ModifierBadges } from './ModifierBadges'
import { NodeHeader } from './nodes/NodeFrame'
import { NodeDetails } from './nodes/NodePresentation'
import styles from './RecipeNode.module.css'

/** Display the recipe title, configured modifiers and actions for its node.
 * @param props - Recipe identity, current header values and detail content.
 * @param props.id - Recipe node addressed by the editor and planning actions.
 * @param props.title - Localized machine title.
 * @param props.implemented - Whether the recipe is marked as built.
 * @param props.modifiers - Configured modifiers in pipeline order.
 * @param props.children - Contents of the recipe detail dialog.
 * @returns The card header with its action buttons and detail dialog.
 */
export function RecipeHeader({
  id,
  title,
  implemented,
  modifiers,
  children,
}: {
  id: string
  title: string
  implemented: boolean
  modifiers: ActiveModifier[]
  children: ReactNode
}) {
  const commitEdit = useDocumentEdit()
  const { onEdit, onAutoFill } = useRecipeEditor()
  const openPlanning = usePlanningEditor()
  return (
    <NodeHeader
      title={title}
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
          <NodeDetails title={title}>{children}</NodeDetails>
        </>
      }
    />
  )
}
