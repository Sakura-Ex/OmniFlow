import { classNames } from '@/common/components/classNames'
import { modifierNameKeys } from '@/common/i18n/editorMessages'
import { t, useTranslation } from '@/common/i18n'
import { Icon } from '@/common/components/Icon'
import { generateId } from '@/common/utils/id'
import { useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useClickOutside } from '@/hooks/useClickOutside'
import type { ActiveModifier } from '@/common/types/recipe'
import type { Resource } from '@/common/types/resource'
import type { RecipeModifierDefinition } from '@/features/modifier/modifier.types'
import { createDefaultModifierState } from '@/features/modifier/modifier.state'
import { modifierPlacementIssue } from '@/features/modifier/modifier.validation'
import { ModifierCardShell } from './ModifierCardShell'
import {
  DndContext,
  DragOverlay,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import editorStyles from './RecipeSettings.module.css'
import layoutStyles from './RecipeEditor.module.css'

/** Inputs required to render and reorder a recipe's modifier sequence. */
type RecipeModifierSectionProps = {
  activeModifiers: ActiveModifier[]
  modifiers: RecipeModifierDefinition[]
  availableModifiers: RecipeModifierDefinition[]
  defaultModifierSet: Set<string>
  recipeTypeId: string
  recipeInputs: Resource[]
  recipeOutputs: Resource[]
  typeConfiguration?: Record<string, unknown>
  onChange: (update: (current: ActiveModifier[]) => ActiveModifier[]) => void
}

/** Identity, accessible label and content for a sortable modifier wrapper. */
type SortableModifierCardProps = {
  id: string
  name: string
  children: ReactNode
}

/**
 * Wrap a modifier card with its drag handle and sortable transform.
 * @param props - Sortable identity, accessible name and card content.
 * @returns The sortable modifier wrapper.
 */
function SortableModifierCard(props: SortableModifierCardProps) {
  const { id, name, children } = props
  useTranslation()
  const {
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
    listeners,
    attributes,
  } = useSortable({ id })
  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0 : 1,
    position: 'relative',
    width: '100%',
  }

  return (
    <div ref={setNodeRef} style={style}>
      <button
        type="button"
        ref={setActivatorNodeRef}
        className={editorStyles['recipe-settings__modifier-drag-handle']}
        {...attributes}
        {...listeners}
        aria-label={t('editor.reorderModifier', { name })}
      >
        <Icon name="more" size={16} />
      </button>
      {children}
    </div>
  )
}

/**
 * Render modifier selection, pointer sorting and native keyboard ordering.
 * @param props - Active definitions, form state and change callback.
 * @returns The modifier editing panel.
 */
export function RecipeModifierSection(props: RecipeModifierSectionProps) {
  const {
    activeModifiers,
    modifiers,
    availableModifiers,
    defaultModifierSet,
    recipeTypeId,
    recipeInputs,
    recipeOutputs,
    typeConfiguration,
    onChange,
  } = props
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [activeDragId, setActiveDragId] = useState<string | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  useClickOutside(popoverRef, () => setPopoverOpen(false), popoverOpen)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))

  /**
   * Resolve the display label for the current language.
   * @param modifier - Modifier definition whose label is shown.
   * @returns The localized label or the definition's name.
   */
  const modifierLabel = (modifier: RecipeModifierDefinition) => {
    const key = modifierNameKeys[modifier.id]
    return key ? t(key) : modifier.name
  }

  /**
   * Append a default modifier instance when the recipe's placement rules allow it.
   * @param modifierId - Modifier definition ID selected by the user.
   */
  const addModifier = (modifierId: string) => {
    const count = activeModifiers.filter(item => item.definition_id === modifierId).length
    if (modifierPlacementIssue(recipeTypeId, modifierId, count)) return
    onChange(current => [
      ...current,
      {
        instance_id: generateId(),
        definition_id: modifierId,
        uiState: createDefaultModifierState(modifierId),
      },
    ])
    setPopoverOpen(false)
  }

  /**
   * Reorder instances because modifier order affects recipe evaluation.
   * @param fromIndex - Current zero-based position.
   * @param toIndex - Destination zero-based position.
   */
  const moveModifier = (fromIndex: number, toIndex: number) => {
    onChange(current => arrayMove(current, fromIndex, toIndex))
  }

  /**
   * Record the dragged modifier so its preview can be rendered.
   * @param event - Drag event containing the active instance.
   */
  const handleDragStart = (event: DragStartEvent) => {
    setActiveDragId(String(event.active.id))
  }

  /**
   * Clear the drag preview and move the modifier on a valid drop target.
   * @param event - Drag event identifying the source and target instances.
   */
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    setActiveDragId(null)
    if (!over || active.id === over.id) return
    const oldIndex = activeModifiers.findIndex(item => item.instance_id === active.id)
    const newIndex = activeModifiers.findIndex(item => item.instance_id === over.id)
    if (oldIndex !== -1 && newIndex !== -1) moveModifier(oldIndex, newIndex)
  }

  /**
   * Update one setting on one modifier instance.
   * @param instanceId - ID of the modifier instance to edit.
   * @param key - Field in that instance's UI state.
   * @param value - New field value.
   */
  const setModifierValue = (instanceId: string, key: string, value: unknown) => {
    onChange(current =>
      current.map(item =>
        item.instance_id === instanceId
          ? { ...item, uiState: { ...item.uiState, [key]: value } }
          : item,
      ),
    )
  }

  /**
   * Delete the selected instance from the recipe's ordered modifier list.
   * @param instanceId - ID of the instance to remove.
   */
  const removeModifier = (instanceId: string) => {
    onChange(current => current.filter(item => item.instance_id !== instanceId))
  }

  return (
    <section
      className={classNames(editorStyles['recipe-settings__column'], layoutStyles.settingsSection)}
      aria-label={t('canvas.modifiers')}
    >
      <h4>{t('canvas.modifiers')}</h4>
      <div className={editorStyles.modifierControls}>
        <div className={editorStyles['recipe-settings__modifier-adder']}>
          <button
            className={classNames(
              editorStyles['recipe-editor__btn'],
              editorStyles['recipe-editor__btn--ghost'],
              editorStyles['recipe-editor__btn--full'],
            )}
            type="button"
            disabled={availableModifiers.length === 0}
            onClick={() => setPopoverOpen(open => !open)}
          >
            <Icon name="plus" size={14} /> {t('canvas.add_modifier')}
          </button>
          {popoverOpen && availableModifiers.length > 0 && (
            <div className={editorStyles['recipe-settings__modifier-popover']} ref={popoverRef}>
              {availableModifiers.map(modifier => (
                <button
                  key={modifier.id}
                  className={editorStyles['recipe-settings__modifier-popover-item']}
                  type="button"
                  onClick={() => addModifier(modifier.id)}
                >
                  {modifierLabel(modifier)}
                </button>
              ))}
            </div>
          )}
        </div>
        {activeModifiers.length === 0 && !popoverOpen && (
          <p className={editorStyles['recipe-editor__empty']}>
            {t('canvas.no_modifiers_installed')}
          </p>
        )}
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setActiveDragId(null)}
      >
        <SortableContext
          items={activeModifiers.map(item => item.instance_id)}
          strategy={verticalListSortingStrategy}
        >
          {activeModifiers.map((active, index) => {
            const modifier = modifiers.find(item => item.id === active.definition_id)
            if (!modifier) return null
            const name = modifierLabel(modifier)
            const state = {
              ...createDefaultModifierState(active.definition_id),
              ...(active.uiState ?? {}),
            }
            return (
              <SortableModifierCard key={active.instance_id} id={active.instance_id} name={name}>
                <div className={editorStyles['recipe-settings__modifier-order']}>
                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={() => moveModifier(index, index - 1)}
                    aria-label={t('editor.moveModifierUp', { name })}
                  >
                    {t('editor.moveUp')}
                  </button>
                  <button
                    type="button"
                    disabled={index === activeModifiers.length - 1}
                    onClick={() => moveModifier(index, index + 1)}
                    aria-label={t('editor.moveModifierDown', { name })}
                  >
                    {t('editor.moveDown')}
                  </button>
                </div>
                <ModifierCardShell
                  modifier={modifier}
                  state={state}
                  isFixedModifier={defaultModifierSet.has(active.definition_id)}
                  onRemove={() => removeModifier(active.instance_id)}
                  onChange={(key, value) => setModifierValue(active.instance_id, key, value)}
                  recipeInputs={recipeInputs}
                  recipeOutputs={recipeOutputs}
                  typeConfiguration={typeConfiguration}
                />
              </SortableModifierCard>
            )
          })}
        </SortableContext>
        <DragOverlay dropAnimation={null}>
          {activeDragId &&
            (() => {
              const dragInstance = activeModifiers.find(item => item.instance_id === activeDragId)
              if (!dragInstance) return null
              const modifier = modifiers.find(item => item.id === dragInstance.definition_id)
              if (!modifier) return null
              const state = {
                ...createDefaultModifierState(dragInstance.definition_id),
                ...(dragInstance.uiState ?? {}),
              }
              return (
                <div className={editorStyles.dragPreview}>
                  <ModifierCardShell
                    modifier={modifier}
                    state={state}
                    isFixedModifier={defaultModifierSet.has(dragInstance.definition_id)}
                    onRemove={() => {}}
                    onChange={() => {}}
                    readOnly
                    recipeInputs={recipeInputs}
                    recipeOutputs={recipeOutputs}
                    typeConfiguration={typeConfiguration}
                  />
                </div>
              )
            })()}
        </DragOverlay>
      </DndContext>
    </section>
  )
}
