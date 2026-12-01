import { fixtureValue } from '../../../../../fixtures/assertions'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ModifierCardRenderProps } from '../../modifier.ui.types'
import { INVALID_MODIFIER_OPTION } from '../../modifierValueText'
import { DEFAULT_GT_PARALLEL_LIMIT, GT_PARALLEL_LIMITS } from './gtParallel'
import { ParallelCardBody } from './gtParallelCard'

/** Props captured from the injected select control. */
type SelectProps = Parameters<ModifierCardRenderProps['Select']>[0]

/**
 * Render the parallel card with test controls to capture its combobox options and change handler.
 * @param state - State provided to the parallel card.
 * @returns Captured select props and the change spy.
 */
const render = (state: Record<string, unknown>) => {
  let received: SelectProps | undefined
  /**
   * Capture the props passed to the card's select control.
   * @param props - Props assembled by the card.
   * @returns Null so the capture adds no markup.
   */
  const Select: ModifierCardRenderProps['Select'] = props => {
    received = props
    return null
  }
  const onChange = vi.fn()
  renderToStaticMarkup(
    createElement(ParallelCardBody, {
      state,
      onChange,
      /**
       * Omit field wrappers from the select-control fixture.
       * @returns Null to omit wrapper markup.
       */
      Field: () => null,
      /**
       * Omit checkboxes from the select-control fixture.
       * @returns Null to omit checkbox markup.
       */
      Toggle: () => null,
      Select,
      /**
       * Omit sliders from the select-control fixture.
       * @returns Null to omit slider markup.
       */
      Slider: () => null,
      /**
       * Omit numeric inputs from the select-control fixture.
       * @returns Null to omit numeric input markup.
       */
      Input: () => null,
    }),
  )
  return { received: fixtureValue(received), onChange }
}

describe('GT parallel card value presentation', () => {
  it.each([4, '16'])('keeps legal numeric and textual limits unchanged: %s', limit => {
    const { received } = render({ parallelLimit: limit })
    expect(received.value).toBe(String(limit))
    expect(received.options).toEqual(GT_PARALLEL_LIMITS.map(String))
    expect(received.invalidLabel).toBeUndefined()
    expect(received['aria-invalid']).toBeUndefined()
  })

  it('uses the default limit when no value is persisted', () => {
    const { received } = render({})
    expect(received.value).toBe(String(DEFAULT_GT_PARALLEL_LIMIT))
    expect(received.options).toEqual(GT_PARALLEL_LIMITS.map(String))
  })

  it('shows an invalid sentinel for objects without stringifying them', () => {
    const { received } = render({ parallelLimit: { nested: true } })
    expect(received.value).toBe(INVALID_MODIFIER_OPTION)
    expect(received.options).toEqual([...GT_PARALLEL_LIMITS.map(String), INVALID_MODIFIER_OPTION])
    expect(received.invalidLabel).toBe('非法值 · 对象')
    expect(received['aria-invalid']).toBe(true)
  })
})
