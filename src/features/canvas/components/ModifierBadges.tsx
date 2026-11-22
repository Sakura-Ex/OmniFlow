import { useId, useState } from 'react'
import { Icon } from '@/common/components/Icon'
import { t, useTranslation } from '@/common/i18n'
import type { ActiveModifier } from '@/common/types/recipe'
import { modifierPresentation } from '@/features/modifier/modifierPresentation'
import { modifierUIRegistry } from '@/features/modifier/modifier.ui.registry'
import { NodeDetails } from './nodes/NodePresentation'
import { classNames } from '@/common/components/classNames'
import styles from './ModifierBadges.module.css'

/** Full ordered configuration shared by overflow and the node detail dialog.
 * @param props - Configured modifier instances in execution order.
 * @param props.modifiers - Every configured instance, including repeated definitions.
 * @returns Ordered names and configuration values.
 */
export function ModifierDetails({ modifiers }: { modifiers: ActiveModifier[] }) {
  useTranslation()
  return (
    <ol className={styles.details}>
      {modifiers.map(instance => {
        const { name, settings } = modifierPresentation(instance)
        return (
          <li key={instance.instance_id}>
            <strong>{name}</strong>
            <dl>
              {settings.length ? (
                settings.map(setting => (
                  <div key={setting.key}>
                    <dt>{setting.label}</dt>
                    <dd>{setting.value}</dd>
                  </div>
                ))
              ) : (
                <div>{t('canvas.modifierDefaults')}</div>
              )}
            </dl>
          </li>
        )
      })}
    </ol>
  )
}

/** Inspect one configured instance with pointer, keyboard or touch.
 * @param props - Instance and its execution position.
 * @param props.instance - Configured modifier.
 * @param props.position - One-based execution position.
 * @returns A focusable glyph with a dismissible configuration tooltip.
 */
function ModifierBadge({ instance, position }: { instance: ActiveModifier; position: number }) {
  const [open, setOpen] = useState(false)
  const tooltipId = useId()
  const { name, settings } = modifierPresentation(instance)
  const label = t('canvas.modifierPosition', { position, name })
  return (
    <li
      className={styles.item}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className={classNames(styles.badge, 'nodrag nopan')}
        aria-label={label}
        aria-describedby={open ? tooltipId : undefined}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={event => {
          event.stopPropagation()
          setOpen(true)
        }}
        onKeyDown={event => {
          event.stopPropagation()
          if (event.key === 'Escape') setOpen(false)
        }}
      >
        <Icon name={modifierUIRegistry[instance.definition_id]?.icon ?? 'wand'} size={16} />
      </button>
      <span id={tooltipId} role="tooltip" hidden={!open} className={styles.tooltip}>
        <strong>{label}</strong>
        {settings.length ? (
          settings.map(setting => (
            <span key={setting.key}>
              {setting.label}: {setting.value}
            </span>
          ))
        ) : (
          <span>{t('canvas.modifierDefaults')}</span>
        )}
      </span>
    </li>
  )
}

/** Compact ordered glyphs directly after the machine title; overflow retains all settings.
 * @param props - Configured modifiers.
 * @param props.modifiers - Instances in pipeline order.
 * @returns Up to four compact controls, without adding node height.
 */
export function ModifierBadges({ modifiers }: { modifiers: ActiveModifier[] }) {
  useTranslation()
  if (!modifiers.length) return null
  const visible = modifiers.length > 4 ? modifiers.slice(0, 3) : modifiers
  return (
    <ol
      className={styles.badges}
      aria-label={t('recipeDisplay.modifiers', { count: modifiers.length })}
    >
      {visible.map((instance, index) => (
        <ModifierBadge key={instance.instance_id} instance={instance} position={index + 1} />
      ))}
      {visible.length < modifiers.length && (
        <li className={styles.overflow}>
          <NodeDetails
            title={t('recipeDisplay.modifiers', { count: modifiers.length })}
            label={t('canvas.moreModifiers', { count: modifiers.length })}
            triggerContent={`+${modifiers.length - visible.length}`}
          >
            <ModifierDetails modifiers={modifiers} />
          </NodeDetails>
        </li>
      )}
    </ol>
  )
}
