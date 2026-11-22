import { classNames } from '@/common/components/classNames'
import { modifierNameKeys, modifierControlKeys } from '@/common/i18n/editorMessages'
import { useTranslation } from '@/common/i18n'
import { Icon } from '@/common/components/Icon'
import type { ReactNode, FC, ComponentProps } from 'react'
import type { RecipeModifierDefinition } from '@/features/modifier/modifier.types'
import type { ModifierCardRenderProps } from '@/features/modifier/modifier.ui.types'
import { modifierUIRegistry } from '@/features/modifier/modifier.ui.registry'
import type { Resource } from '@/common/types/resource'
import styles from './ModifierCardShell.module.css'
import { Combobox } from '@/common/components/Combobox'
import { INVALID_MODIFIER_OPTION, modifierValueText } from '@/features/modifier/modifierValueText'

/** Props for the `ModifierCardShell` component. */
interface ModifierCardShellProps {
  modifier: RecipeModifierDefinition
  state: Record<string, unknown>
  isFixedModifier: boolean
  onRemove: () => void
  onChange: (key: string, value: unknown) => void
  readOnly?: boolean
  recipeInputs?: Resource[]
  recipeOutputs?: Resource[]
  typeConfiguration?: Record<string, unknown>
}

/**
 * Field wrapper component that renders a labelled control row.
 * @param root0 - Component props.
 * @param root0.label - The label text.
 * @param root0.children - The control element(s).
 * @returns Rendered JSX for a labelled field.
 */
const Field: FC<{ label: string; children: ReactNode }> = ({ label, children }) => (
  <label className={styles.control}>
    <span>{label}</span>
    {children}
  </label>
)

/**
 * Render a checkbox that reports the next boolean value.
 * @param props - Label, current check state, and change handler.
 * @param props.label - Text shown next to the checkbox.
 * @param props.checked - Whether the checkbox is selected.
 * @param props.onChange - Receives the next checked value.
 * @returns The labeled checkbox.
 */
const Toggle: ModifierCardRenderProps['Toggle'] = ({ label, checked, onChange }) => (
  <label className={classNames(styles.control, styles.controlInline)}>
    <span>{label}</span>
    <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
  </label>
)

/**
 * Render modifier options with support for an invalid saved selection.
 * @param props - Selection state, labels, options, and change handler.
 * @param props.label - Visible and accessible name for the combobox.
 * @param props.value - Currently selected option.
 * @param props.options - Values offered by the modifier.
 * @param props.onChange - Receives a valid selected value.
 * @param props.emptyLabel - Display label for an empty option.
 * @param props.invalidLabel - Display label for the invalid saved option.
 * @param props.'aria-invalid' - Whether assistive technology should announce an invalid selection.
 * @returns The labeled combobox.
 */
const Select: FC<ComponentProps<ModifierCardRenderProps['Select']> & { emptyLabel?: string }> = ({
  label,
  value,
  options,
  onChange,
  emptyLabel,
  invalidLabel,
  'aria-invalid': ariaInvalid,
}) => (
  <label className={styles.control}>
    <span>{label}</span>
    <Combobox
      value={value}
      onChange={onChange}
      aria-label={label}
      aria-invalid={ariaInvalid}
      options={options.map(option =>
        option === INVALID_MODIFIER_OPTION
          ? { value: option, label: invalidLabel ?? option, disabled: true }
          : { value: option, label: option || emptyLabel || option },
      )}
    />
  </label>
)

/**
 * Render a modifier control with integer steps within the supplied bounds.
 * @param props - Label, current value, bounds, and change handler.
 * @param props.label - Text shown next to the slider.
 * @param props.value - Current slider value.
 * @param props.min - Lower bound of the selectable range.
 * @param props.max - Upper bound of the selectable range.
 * @param props.onChange - Receives the numeric value after a change.
 * @returns The labeled range input.
 */
const Slider: ModifierCardRenderProps['Slider'] = ({ label, value, min, max, onChange }) => (
  <label className={styles.control}>
    <span>{label}</span>
    <input
      type="range"
      min={min}
      max={max}
      step={1}
      value={value}
      onChange={e => onChange(Number(e.target.value))}
    />
  </label>
)

/**
 * Render a numeric modifier field and report edits as numbers.
 * @param props - Label, value, optional bounds and step, and change handler.
 * @param props.label - Text shown next to the number input.
 * @param props.value - Current input value.
 * @param props.onChange - Receives the new numeric value.
 * @param props.min - Optional lower bound for the input.
 * @param props.max - Optional upper bound for the input.
 * @param props.step - Optional increment for the control.
 * @returns The labeled numeric input.
 */
const Input: ModifierCardRenderProps['Input'] = ({ label, value, onChange, min, max, step }) => (
  <label className={styles.control}>
    <span>{label}</span>
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={e => onChange(Number(e.target.value))}
    />
  </label>
)

/**
 * Shell component that renders a modifier card with its UI elements.
 * Delegates body rendering to the registered custom renderer or auto-generates
 * controls from its `ui_schema`.
 *
 * @param root0 - Component props.
 * @param root0.modifier - The modifier definition.
 * @param root0.state - Current modifier UI state.
 * @param root0.isFixedModifier - Whether the modifier is fixed and cannot be removed.
 * @param root0.onRemove - Callback to remove this modifier instance.
 * @param root0.onChange - Callback to update a state key.
 * @param root0.readOnly - Whether the card is in read-only mode.
 * @param root0.recipeInputs - Recipe input resources for context.
 * @param root0.recipeOutputs - Recipe output resources for context.
 * @param root0.typeConfiguration - Hardware specifications from the recipeType.
 * @returns Rendered JSX for the modifier card shell.
 */
export function ModifierCardShell({
  modifier,
  state,
  isFixedModifier,
  onRemove,
  onChange,
  readOnly,
  recipeInputs,
  recipeOutputs,
  typeConfiguration,
}: ModifierCardShellProps) {
  const { t } = useTranslation()
  const modifierNameKey = modifierNameKeys[modifier.id]
  const modifierName = modifierNameKey ? t(modifierNameKey) : modifier.name
  const renderProps: ModifierCardRenderProps = {
    state,
    onChange,
    readOnly,
    Field,
    Toggle,
    Select,
    Slider,
    Input,
    recipeInputs,
    recipeOutputs,
    typeConfiguration,
  }
  const removeTitle = isFixedModifier ? t('editor.fixedModifier') : t('editor.removeModifier')

  const removeButton = !readOnly && (
    <button
      className={classNames(styles.iconAction, !isFixedModifier && styles.iconActionDanger)}
      type="button"
      onClick={onRemove}
      title={removeTitle}
      aria-label={removeTitle}
      disabled={isFixedModifier}
    >
      <Icon name={isFixedModifier ? 'lock' : 'close'} />
    </button>
  )

  const RenderBody = modifierUIRegistry[modifier.id]?.renderBody
  if (RenderBody) {
    return (
      <div className={styles.modifierCard}>
        <div className={styles.modifierCardHeader}>
          <h6>
            <Icon name={modifierUIRegistry[modifier.id]?.icon ?? 'wand'} />
            {modifierName}
          </h6>
          {removeButton}
        </div>
        <RenderBody {...renderProps} />
      </div>
    )
  }

  return (
    <div className={styles.modifierCard}>
      <div className={styles.modifierCardHeader}>
        <h6>
          <Icon name={modifierUIRegistry[modifier.id]?.icon ?? 'wand'} />
          {modifierName}
        </h6>
        {removeButton}
      </div>
      {modifier.ui_schema.map(control => {
        const currentValue = state[control.key]
        const labelKey = modifierControlKeys[`${modifier.id}.${control.key}`]
        const label = labelKey ? t(labelKey) : control.label
        const kind =
          control.type === 'toggle' ? 'boolean' : control.type === 'select' ? 'string' : 'number'
        const { text, invalid } = modifierValueText(currentValue, kind)
        if (control.type === 'toggle') {
          if (invalid) {
            return (
              <Field key={control.key} label={label}>
                <span className={styles.readOnlyValue} aria-invalid="true">
                  {text}
                </span>
              </Field>
            )
          }
          return (
            <Toggle
              key={control.key}
              label={label}
              checked={Boolean(currentValue)}
              onChange={v => {
                if (!readOnly) onChange(control.key, v)
              }}
            />
          )
        }
        if (control.type === 'select') {
          const options = control.options ?? []
          const emptyLabel =
            modifier.id === 'chance_output' && control.key === 'targetResourceId'
              ? t('editor.allOutputs')
              : undefined
          if (readOnly) {
            return (
              <Field key={control.key} label={label}>
                <span className={styles.readOnlyValue}>{text || emptyLabel}</span>
              </Field>
            )
          }
          if (invalid) {
            return (
              <Select
                key={control.key}
                label={label}
                value={INVALID_MODIFIER_OPTION}
                options={[...options, INVALID_MODIFIER_OPTION]}
                emptyLabel={emptyLabel}
                invalidLabel={text}
                aria-invalid
                onChange={v => onChange(control.key, v)}
              />
            )
          }
          return (
            <Select
              key={control.key}
              label={label}
              value={text}
              options={options}
              emptyLabel={emptyLabel}
              onChange={v => onChange(control.key, v)}
            />
          )
        }
        const numeric = Number(text)
        if (invalid) {
          return (
            <Field key={control.key} label={label}>
              <span className={styles.readOnlyValue} aria-invalid="true">
                {text}
              </span>
            </Field>
          )
        }
        if (control.type === 'slider') {
          if (readOnly) {
            return (
              <Field key={control.key} label={label}>
                <span className={styles.readOnlyValue}>{numeric}</span>
              </Field>
            )
          }
          return (
            <Slider
              key={control.key}
              label={label}
              value={numeric}
              min={(control.min as number) ?? 0}
              max={(control.max as number) ?? 8}
              onChange={v => {
                if (!readOnly) onChange(control.key, v)
              }}
            />
          )
        }
        if (readOnly) {
          return (
            <Field key={control.key} label={label}>
              <span className={styles.readOnlyValue}>{numeric}</span>
            </Field>
          )
        }
        return (
          <Input
            key={control.key}
            label={label}
            value={numeric}
            min={control.min}
            max={control.max}
            step={control.step}
            onChange={v => onChange(control.key, v)}
          />
        )
      })}
    </div>
  )
}
