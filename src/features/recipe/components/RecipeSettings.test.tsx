// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { FormProvider, useFieldArray, useForm } from 'react-hook-form'
import { mount, required } from '../../../../tests/helpers/reactDom'
import { setLocale, t } from '@/common/i18n'
import type { ActiveModifier } from '@/common/types/recipe'
import type { RecipeFormData } from './RecipeEditor'
import { RecipeSettings } from './RecipeSettings'

const initial: ActiveModifier[] = [
  { instance_id: 'clock', definition_id: 'gt_overclocker', uiState: { perfect: true } },
  { instance_id: 'time', definition_id: 'time_multiplier', uiState: { multiplier: 2.5 } },
]
let current: ActiveModifier[]
function Harness() {
  const form = useForm<RecipeFormData>({ defaultValues: {
    machine_name: 'Keyboard recipe', base_duration_seconds: 1, recipe_type_id: 'gt_electric',
    base_inputs: [], base_outputs: [], base_utility_inputs: [], base_utility_outputs: [],
    recipe_type_parameters: {}, recipe_type_configuration: {}, active_modifiers: initial,
  } })
  current = form.watch('active_modifiers')
  const inputFields = useFieldArray({ control: form.control, name: 'base_inputs' })
  const outputFields = useFieldArray({ control: form.control, name: 'base_outputs' })
  const utilityInputFields = useFieldArray({ control: form.control, name: 'base_utility_inputs' })
  const utilityOutputFields = useFieldArray({ control: form.control, name: 'base_utility_outputs' })
  return <FormProvider {...form}><RecipeSettings {...{ inputFields, outputFields, utilityInputFields, utilityOutputFields }} previewDurationSeconds={1} previewInputRates={[]} previewOutputRates={[]} /></FormProvider>
}

beforeEach(() => {
  setLocale('en')
  // jsdom has no layout: provide card rectangles while retaining the real sensors,
  // collision detection, sortable coordinates, React tree and form state.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const cards = Array.from(document.querySelectorAll('[class*=modifier-drag-handle]')).map(handle => handle.parentElement)
    const index = cards.indexOf(this)
    return new DOMRect(0, Math.max(index, 0) * 150, 300, 120)
  })
})
afterEach(() => { vi.restoreAllMocks(); setLocale('zh-CN') })

it('moves fixed modifiers through native buttons without changing instance state', async () => {
  mount(<Harness />)
  const button = (direction: 'editor.moveModifierUp' | 'editor.moveModifierDown') => required<HTMLButtonElement>(`button[aria-label="${t(direction, { name: t('editor.gtOverclocker') })}"]`)
  const down = button('editor.moveModifierDown')
  const up = button('editor.moveModifierUp')
  expect(up.disabled).toBe(true)
  expect(down.type).toBe('button')
  expect(Array.from(document.querySelectorAll('button')).find(item => item.getAttribute('aria-label') === t('editor.fixedModifier'))?.disabled).toBe(true)
  await act(async () => down.click())
  expect(current).toEqual([initial[1], initial[0]])
  expect(down.disabled).toBe(true)
  expect(up.disabled).toBe(false)
  await act(async () => up.click())
  expect(current).toEqual(initial)
  expect(document.querySelector('[class*=dragPreview]')).toBeNull()
})

it('retains pointer sorting through the same handle and form update', async () => {
  mount(<Harness />)
  const handle = required<HTMLElement>('[class*=modifier-drag-handle]')
  const pointer = async (target: EventTarget, type: string, y: number) => {
    await act(async () => {
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, button: 0, clientX: 10, clientY: y }))
    })
  }
  await pointer(handle, 'pointerdown', 10)
  await pointer(document, 'pointermove', 20)
  expect(handle.getAttribute('aria-pressed')).toBe('true')
  await pointer(document, 'pointermove', 160)
  await pointer(document, 'pointerup', 160)
  expect(current).toEqual([initial[1], initial[0]])
  expect(document.querySelector('[class*=dragPreview]')).toBeNull()
})
