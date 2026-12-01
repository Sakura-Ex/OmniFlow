import { fixtureValue } from '../../../../fixtures/assertions'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { RecipeModifierDefinition } from '@/features/modifier/modifier.types'
import { INVALID_MODIFIER_OPTION } from '@/features/modifier/modifierValueText'
import { Combobox } from '@/common/components/Combobox'
import { ModifierCardShell } from './ModifierCardShell'

vi.mock('@/common/i18n', async original => {
  const actual = await original<typeof import('@/common/i18n')>()
  return {
    ...actual,
    /**
     * Pin the mocked translation hook to Simplified Chinese for card assertions.
     * @returns The test locale and translation helpers.
     */
    useTranslation: () => ({
      locale: 'zh-CN' as const,
      setLocale: actual.setLocale,
      /**
       * Delegate translation to the real dictionary using the test locale.
       * @param key - Translation key.
       * @param params - Optional interpolation values.
       * @returns The localized Simplified Chinese label.
       */
      t: (key: Parameters<typeof actual.t>[0], params?: Parameters<typeof actual.t>[1]) =>
        actual.t(key, params, 'zh-CN'),
    }),
  }
})

/** Props inspected on modifier card elements without rendering their hooks. */
interface ElementProps {
  children?: ReactNode
  label?: string
  value?: string
  options?: readonly { value: string; label: string; disabled?: boolean }[]
  onChange?: (value: string) => void
  invalidLabel?: string
  'aria-invalid'?: boolean
}

/** Flatten a card element tree while keeping component props accessible.
 * @param node - Card element or nested child nodes.
 * @returns All public card elements in render order.
 */
function elements(node: ReactNode): ReactElement<ElementProps>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<ElementProps>(node)) return []
  return [node, ...elements(node.props.children)]
}

/**
 * Create a test modifier that exposes the supplied controls in the card.
 * @param controls - Control schemas to render.
 * @returns A display fixture whose evaluation makes no recipe changes.
 */
const definition = (controls: RecipeModifierDefinition['ui_schema']): RecipeModifierDefinition => ({
  id: 'test_controls',
  apiVersion: 2,
  version: 1,
  name: 'Test controls',
  ui_schema: controls,
  /**
   * Return an empty recipe patch for tests focused on the card's controls.
   * @returns A patch with no recipe changes.
   */
  evaluate: () => ({}),
})

/**
 * Assemble editable or read-only card props with a removal spy.
 * @param modifier - Modifier definition to display.
 * @param state - Current settings passed to its controls.
 * @param onChange - Change handler to spy on.
 * @param readOnly - Whether editors should be disabled.
 * @returns Props for rendering the modifier card.
 */
const props = (
  modifier: RecipeModifierDefinition,
  state: Record<string, unknown>,
  onChange = vi.fn(),
  readOnly = false,
) => ({
  modifier,
  state,
  isFixedModifier: false,
  onRemove: vi.fn(),
  onChange,
  readOnly,
})

describe('modifier card invalid value presentation', () => {
  it('renders localized type placeholders instead of serialized objects or NaN', () => {
    const markup = renderToStaticMarkup(
      <ModifierCardShell
        {...props(
          definition([
            { key: 'flag', label: 'Flag', type: 'toggle', defaultValue: false },
            {
              key: 'choice',
              label: 'Choice',
              type: 'select',
              options: ['legal'],
              defaultValue: 'legal',
            },
            { key: 'amount', label: 'Amount', type: 'number', defaultValue: 1 },
            { key: 'level', label: 'Level', type: 'slider', defaultValue: 0 },
          ]),
          { flag: {}, choice: [], amount: {}, level: true },
          vi.fn(),
          true,
        )}
      />,
    )
    expect(markup.match(/非法值 · 对象/g)).toHaveLength(2)
    expect(markup).toContain('非法值 · 数组')
    expect(markup).toContain('非法值 · 布尔')
    expect(markup).toContain('aria-invalid="true"')
    expect(markup).not.toContain('[object Object]')
    expect(markup).not.toContain('NaN')
  })

  it('keeps an invalid toggle read-only even when the card is editable', () => {
    const markup = renderToStaticMarkup(
      <ModifierCardShell
        {...props(
          definition([{ key: 'flag', label: 'Flag', type: 'toggle', defaultValue: false }]),
          { flag: { enabled: true } },
        )}
      />,
    )
    expect(markup).toContain('非法值 · 对象')
    expect(markup).toContain('aria-invalid="true"')
    expect(markup).not.toContain('type="checkbox"')
  })

  it('selects the invalid sentinel while still offering and applying legal options', () => {
    const onChange = vi.fn()
    const tree = ModifierCardShell(
      props(
        definition([
          {
            key: 'choice',
            label: 'Choice',
            type: 'select',
            options: ['legal', 'other'],
            defaultValue: 'legal',
          },
        ]),
        { choice: { nested: true } },
        onChange,
      ),
    )
    const select = fixtureValue(
      elements(tree).find(element => Array.isArray(element.props.options)),
    )
    expect(select.props.value).toBe(INVALID_MODIFIER_OPTION)
    expect(select.props.options).toEqual(['legal', 'other', INVALID_MODIFIER_OPTION])
    expect(select.props.invalidLabel).toBe('非法值 · 对象')
    expect(select.props['aria-invalid']).toBe(true)

    const selectComponent = select.type as (selectProps: ElementProps) => ReactNode
    const combobox = fixtureValue(
      elements(selectComponent(select.props)).find(element => element.type === Combobox),
    )
    expect(combobox.props.options).toEqual([
      { value: 'legal', label: 'legal' },
      { value: 'other', label: 'other' },
      { value: INVALID_MODIFIER_OPTION, label: '非法值 · 对象', disabled: true },
    ])
    expect(combobox.props['aria-invalid']).toBe(true)
    fixtureValue(combobox.props.onChange)('legal')
    expect(onChange).toHaveBeenCalledWith('choice', 'legal')
  })

  it('keeps a legal select value and its options unchanged', () => {
    const tree = ModifierCardShell(
      props(
        definition([
          {
            key: 'choice',
            label: 'Choice',
            type: 'select',
            options: ['legal', 'other'],
            defaultValue: 'legal',
          },
        ]),
        { choice: 'other' },
      ),
    )
    const select = fixtureValue(
      elements(tree).find(element => Array.isArray(element.props.options)),
    )
    expect(select.props.value).toBe('other')
    expect(select.props.options).toEqual(['legal', 'other'])
    expect(select.props.invalidLabel).toBeUndefined()
    expect(select.props['aria-invalid']).toBeUndefined()
  })

  it('uses the validated number for legal numeric strings and never renders NaN for objects', () => {
    const legal = renderToStaticMarkup(
      <ModifierCardShell
        {...props(
          definition([{ key: 'amount', label: 'Amount', type: 'number', defaultValue: 1 }]),
          { amount: '2.5' },
        )}
      />,
    )
    expect(legal).toContain('type="number"')
    expect(legal).toContain('value="2.5"')

    const invalid = renderToStaticMarkup(
      <ModifierCardShell
        {...props(
          definition([{ key: 'amount', label: 'Amount', type: 'number', defaultValue: 1 }]),
          { amount: {} },
        )}
      />,
    )
    expect(invalid).toContain('非法值 · 对象')
    expect(invalid).not.toContain('type="number"')
    expect(invalid).not.toContain('NaN')
  })
})
