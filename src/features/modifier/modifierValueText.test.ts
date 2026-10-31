import { describe, expect, it } from 'vitest'
import {
  INVALID_MODIFIER_OPTION,
  modifierValueText,
  type ModifierValueKind,
} from './modifierValueText'

const kinds: ModifierValueKind[] = ['boolean', 'string', 'number', 'scalar']

describe('modifier value presentation', () => {
  it('keeps the editable invalid sentinel stable and distinct from legal option text', () => {
    expect(INVALID_MODIFIER_OPTION).toBe('__invalid__')
  })

  it('leaves null and undefined empty for every expected shape', () => {
    for (const expected of kinds) {
      expect(modifierValueText(null, expected)).toEqual({ text: '', invalid: false })
      expect(modifierValueText(undefined, expected)).toEqual({ text: '', invalid: false })
    }
  })

  it('renders toggle booleans with their existing enabled and disabled labels', () => {
    expect(modifierValueText(true, 'boolean')).toEqual({ text: '开启', invalid: false })
    expect(modifierValueText(false, 'boolean')).toEqual({ text: '关闭', invalid: false })
  })

  it('accepts string and numeric identities in a string select', () => {
    expect(modifierValueText('plate', 'string')).toEqual({ text: 'plate', invalid: false })
    expect(modifierValueText('', 'string')).toEqual({ text: '', invalid: false })
    expect(modifierValueText(7, 'string')).toEqual({ text: '7', invalid: false })
    expect(modifierValueText(0, 'string')).toEqual({ text: '0', invalid: false })
    expect(modifierValueText(Number.NaN, 'string')).toEqual({
      text: '非法值 · 数字',
      invalid: true,
    })
    expect(modifierValueText(Number.POSITIVE_INFINITY, 'string')).toEqual({
      text: '非法值 · 数字',
      invalid: true,
    })
  })

  it('accepts finite numbers and nonblank numeric strings in a number control', () => {
    expect(modifierValueText(2.5, 'number')).toEqual({ text: '2.5', invalid: false })
    expect(modifierValueText(0, 'number')).toEqual({ text: '0', invalid: false })
    expect(modifierValueText(' 2.5 ', 'number')).toEqual({ text: ' 2.5 ', invalid: false })
    expect(modifierValueText('1e1', 'number')).toEqual({ text: '1e1', invalid: false })
  })

  it('accepts all scalar shapes including booleans', () => {
    expect(modifierValueText('boost', 'scalar')).toEqual({ text: 'boost', invalid: false })
    expect(modifierValueText(3, 'scalar')).toEqual({ text: '3', invalid: false })
    expect(modifierValueText(true, 'scalar')).toEqual({ text: '开启', invalid: false })
    expect(modifierValueText(false, 'scalar')).toEqual({ text: '关闭', invalid: false })
  })

  it('describes mismatched booleans, objects and arrays by their runtime type', () => {
    expect(modifierValueText({}, 'boolean')).toEqual({ text: '非法值 · 对象', invalid: true })
    expect(modifierValueText([], 'boolean')).toEqual({ text: '非法值 · 数组', invalid: true })
    expect(modifierValueText(1, 'boolean')).toEqual({ text: '非法值 · 数字', invalid: true })
    expect(modifierValueText('yes', 'boolean')).toEqual({
      text: '非法值 · 未知类型',
      invalid: true,
    })
    expect(modifierValueText(true, 'string')).toEqual({ text: '非法值 · 布尔', invalid: true })
    expect(modifierValueText({}, 'string')).toEqual({ text: '非法值 · 对象', invalid: true })
    expect(modifierValueText([], 'string')).toEqual({ text: '非法值 · 数组', invalid: true })
  })

  it('rejects nonfinite numbers, blank strings and other shapes in a number control', () => {
    expect(modifierValueText(Number.NaN, 'number')).toEqual({
      text: '非法值 · 数字',
      invalid: true,
    })
    expect(modifierValueText(Number.POSITIVE_INFINITY, 'number')).toEqual({
      text: '非法值 · 数字',
      invalid: true,
    })
    expect(modifierValueText('', 'number')).toEqual({ text: '非法值 · 未知类型', invalid: true })
    expect(modifierValueText('   ', 'number')).toEqual({ text: '非法值 · 未知类型', invalid: true })
    expect(modifierValueText('bad', 'number')).toEqual({ text: '非法值 · 未知类型', invalid: true })
    expect(modifierValueText(false, 'number')).toEqual({ text: '非法值 · 布尔', invalid: true })
    expect(modifierValueText({}, 'number')).toEqual({ text: '非法值 · 对象', invalid: true })
    expect(modifierValueText([], 'number')).toEqual({ text: '非法值 · 数组', invalid: true })
  })

  it('rejects objects, arrays, nonfinite numbers and opaque shapes in a scalar control', () => {
    expect(modifierValueText({}, 'scalar')).toEqual({ text: '非法值 · 对象', invalid: true })
    expect(modifierValueText([], 'scalar')).toEqual({ text: '非法值 · 数组', invalid: true })
    expect(modifierValueText(Number.NaN, 'scalar')).toEqual({
      text: '非法值 · 数字',
      invalid: true,
    })
    expect(modifierValueText(() => undefined, 'scalar')).toEqual({
      text: '非法值 · 未知类型',
      invalid: true,
    })
  })
})
