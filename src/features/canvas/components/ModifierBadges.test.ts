import { fixtureValue } from '../../../../fixtures/assertions'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ActiveModifier } from '@/common/types/recipe'
import { modifierPresentation } from '@/features/modifier/modifierPresentation'
import { modifierRegistry } from '@/features/modifier/modifier.registry'
import { modifierUIRegistry } from '@/features/modifier/modifier.ui.registry'
import { ModifierBadges, ModifierDetails } from './ModifierBadges'

/**
 * Construct a modifier instance with known identity and UI state.
 * @param id - Instance identity used by the badge.
 * @param definition - Modifier definition ID, defaulting to the time multiplier.
 * @param uiState - Settings displayed by the modifier badge.
 * @returns An active modifier fixture.
 */
const instance = (id: string, definition = 'time_multiplier', uiState = {}): ActiveModifier => ({
  instance_id: id,
  definition_id: definition,
  uiState,
})

describe('modifier inspection', () => {
  it('gives every builtin definition a distinct UI glyph without changing its calculation definition', () => {
    const icons = Object.keys(modifierRegistry).map(id => modifierUIRegistry[id]?.icon)
    expect(icons.every(Boolean)).toBe(true)
    expect(new Set(icons).size).toBe(icons.length)
  })

  it('shows effective schema defaults while preserving explicit false and zero settings', () => {
    const normal = modifierPresentation(instance('oc', 'gt_overclocker'))
    const perfect = modifierPresentation(
      instance('oc', 'gt_overclocker', { perfectOverclock: true }),
    )
    expect(fixtureValue(normal.settings[0]).value).toBe('关闭')
    expect(fixtureValue(perfect.settings[0]).value).toBe('开启')
    expect(
      fixtureValue(
        modifierPresentation(instance('time', 'time_multiplier', { multiplier: 0 })).settings[0],
      ).value,
    ).toBe('0')
  })

  it('retains repeated instances and their own settings in pipeline order, including overflow', () => {
    const modifiers = Array.from({ length: 5 }, (_, index) =>
      instance(`m${index}`, 'time_multiplier', { multiplier: index + 1 }),
    )
    const markup = renderToStaticMarkup(createElement(ModifierBadges, { modifiers }))
    expect(markup).toContain('+2')
    expect(markup).toContain('查看全部 5 项修饰器及配置')
    expect(markup).toContain('第 1 项')
    expect(markup).toContain('第 3 项')
    const details = renderToStaticMarkup(createElement(ModifierDetails, { modifiers }))
    for (const value of [1, 2, 3, 4, 5]) expect(details).toContain(`<dd>${value}</dd>`)
    expect(details.indexOf('<dd>1</dd>')).toBeLessThan(details.indexOf('<dd>5</dd>'))
  })

  it('keeps unknown extension identity and configuration readable and omits an empty strip', () => {
    const unknown = instance('extension', 'vendor:modifier', { strength: 3 })
    expect(modifierPresentation(unknown)).toEqual({
      name: 'vendor:modifier',
      settings: [{ key: 'strength', label: 'strength', value: '3' }],
    })
    expect(renderToStaticMarkup(createElement(ModifierBadges, { modifiers: [unknown] }))).toContain(
      'vendor:modifier',
    )
    expect(renderToStaticMarkup(createElement(ModifierBadges, { modifiers: [] }))).toBe('')
  })
})
