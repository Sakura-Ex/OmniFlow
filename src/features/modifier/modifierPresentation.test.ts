import { describe, expect, it } from 'vitest'
import type { ActiveModifier } from '@/common/types/recipe'
import { modifierPresentation } from './modifierPresentation'

/**
 * Create a modifier instance for display and status assertions.
 * @param definition_id - ID of the modifier definition under test.
 * @param uiState - Settings to show in the modifier presentation.
 * @returns A stable-ID modifier instance.
 */
const instance = (
  definition_id: string,
  uiState: Record<string, unknown> = {},
): ActiveModifier => ({ instance_id: 'settings', definition_id, uiState })

/** Read one rendered setting value by its stable key.
 * @param definition_id - Registered modifier definition ID.
 * @param uiState - Persisted state supplied to the modifier instance.
 * @param key - Control key to locate in the presentation settings.
 * @returns Displayed text, or undefined when the key is absent.
 */
const valueOf = (definition_id: string, uiState: Record<string, unknown>, key: string) =>
  modifierPresentation(instance(definition_id, uiState)).settings.find(
    setting => setting.key === key,
  )?.value

describe('modifier presentation values', () => {
  it('keeps boolean toggles as enabled or disabled labels', () => {
    expect(valueOf('gt_overclocker', {}, 'perfectOverclock')).toBe('关闭')
    expect(valueOf('gt_overclocker', { perfectOverclock: true }, 'perfectOverclock')).toBe('开启')
  })

  it('keeps legal numbers, numeric strings and select identities unchanged', () => {
    expect(valueOf('time_multiplier', { multiplier: 2 }, 'multiplier')).toBe('2')
    expect(valueOf('time_multiplier', { multiplier: ' 2 ' }, 'multiplier')).toBe(' 2 ')
    expect(valueOf('chance_output', { targetResourceId: 7 }, 'targetResourceId')).toBe('7')
    expect(valueOf('chance_output', { targetResourceId: 'plate' }, 'targetResourceId')).toBe(
      'plate',
    )
  })

  it('shows an em dash for missing values instead of a placeholder', () => {
    expect(valueOf('time_multiplier', { multiplier: null }, 'multiplier')).toBe('—')
    expect(valueOf('chance_output', { targetResourceId: undefined }, 'targetResourceId')).toBe('—')
  })

  it('uses type placeholders rather than object serialization or coercion', () => {
    expect(valueOf('gt_overclocker', { perfectOverclock: {} }, 'perfectOverclock')).toBe(
      '非法值 · 对象',
    )
    expect(valueOf('gt_overclocker', { perfectOverclock: 'true' }, 'perfectOverclock')).toBe(
      '非法值 · 未知类型',
    )
    expect(valueOf('time_multiplier', { multiplier: [] }, 'multiplier')).toBe('非法值 · 数组')
    expect(valueOf('time_multiplier', { multiplier: {} }, 'multiplier')).toBe('非法值 · 对象')
    expect(valueOf('chance_output', { targetResourceId: {} }, 'targetResourceId')).toBe(
      '非法值 · 对象',
    )
    expect(valueOf('chance_output', { targetResourceId: [] }, 'targetResourceId')).toBe(
      '非法值 · 数组',
    )
  })

  it('presents additional keys without a control as scalars', () => {
    expect(valueOf('time_multiplier', { extra: 'keep' }, 'extra')).toBe('keep')
    expect(valueOf('time_multiplier', { extra: true }, 'extra')).toBe('开启')
    expect(valueOf('time_multiplier', { extra: {} }, 'extra')).toBe('非法值 · 对象')
    expect(valueOf('time_multiplier', { extra: [] }, 'extra')).toBe('非法值 · 数组')
  })
})
