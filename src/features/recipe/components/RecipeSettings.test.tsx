import { fixtureValue } from '../../../../fixtures/assertions'
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, useEffect } from 'react'
import { FormProvider, useFieldArray, useForm, useWatch } from 'react-hook-form'
import { change, key, mount, required } from '../../../../tests/helpers/reactDom'
import { setLocale, t } from '@/common/i18n'
import type { ActiveModifier } from '@/common/types/recipe'
import type { Resource } from '@/common/types/resource'
import type { RecipeFormData } from './RecipeEditor'
import { RecipeSettings } from './RecipeSettings'

const initial: ActiveModifier[] = [
  { instance_id: 'clock', definition_id: 'gt_overclocker', uiState: { perfect: true } },
  { instance_id: 'time', definition_id: 'time_multiplier', uiState: { multiplier: 2.5 } },
]
let current: ActiveModifier[]
let latest: RecipeFormData
/**
 * Mount the settings against a real React Hook Form instance.
 * @param root0 - Test fixture props.
 * @param root0.inputs - Initial recipe inputs.
 * @param root0.utilities - Initial utility inputs.
 * @param root0.utilityOutputs - Initial utility outputs.
 * @param root0.recipeTypeId - Recipe type under test.
 * @param root0.typeConfiguration - Initial recipe type hardware configuration.
 * @returns Settings wrapped by the owning form provider.
 */
function Harness({
  inputs = [],
  utilities = [],
  utilityOutputs = [],
  recipeTypeId = 'gt_electric',
  typeConfiguration = {},
}: {
  inputs?: Resource[]
  utilities?: Resource[]
  utilityOutputs?: Resource[]
  recipeTypeId?: string
  typeConfiguration?: Record<string, unknown>
}) {
  const form = useForm<RecipeFormData>({
    defaultValues: {
      machine_name: 'Keyboard recipe',
      base_duration_seconds: 1,
      recipe_type_id: recipeTypeId,
      base_inputs: inputs,
      base_outputs: [],
      base_utility_inputs: utilities,
      base_utility_outputs: utilityOutputs,
      recipe_type_parameters: {},
      recipe_type_configuration: typeConfiguration,
      active_modifiers: initial,
    },
  })
  const machineName = useWatch({ control: form.control, name: 'machine_name' })
  const baseDuration = useWatch({ control: form.control, name: 'base_duration_seconds' })
  const watchedRecipeTypeId = useWatch({ control: form.control, name: 'recipe_type_id' })
  const baseInputs = useWatch({ control: form.control, name: 'base_inputs' })
  const baseOutputs = useWatch({ control: form.control, name: 'base_outputs' })
  const baseUtilityInputs = useWatch({ control: form.control, name: 'base_utility_inputs' })
  const baseUtilityOutputs = useWatch({ control: form.control, name: 'base_utility_outputs' })
  const recipeTypeParameters = useWatch({ control: form.control, name: 'recipe_type_parameters' })
  const recipeTypeConfiguration = useWatch({
    control: form.control,
    name: 'recipe_type_configuration',
  })
  const activeModifiers = useWatch({ control: form.control, name: 'active_modifiers' })
  useEffect(() => {
    latest = {
      machine_name: machineName,
      base_duration_seconds: baseDuration,
      recipe_type_id: watchedRecipeTypeId,
      base_inputs: baseInputs,
      base_outputs: baseOutputs,
      base_utility_inputs: baseUtilityInputs,
      base_utility_outputs: baseUtilityOutputs,
      recipe_type_parameters: recipeTypeParameters,
      recipe_type_configuration: recipeTypeConfiguration,
      active_modifiers: activeModifiers,
    }
    current = activeModifiers
  }, [
    activeModifiers,
    baseDuration,
    baseInputs,
    baseOutputs,
    baseUtilityInputs,
    baseUtilityOutputs,
    machineName,
    recipeTypeConfiguration,
    recipeTypeParameters,
    watchedRecipeTypeId,
  ])
  const inputFields = useFieldArray({ control: form.control, name: 'base_inputs' })
  const outputFields = useFieldArray({ control: form.control, name: 'base_outputs' })
  const utilityInputFields = useFieldArray({ control: form.control, name: 'base_utility_inputs' })
  const utilityOutputFields = useFieldArray({ control: form.control, name: 'base_utility_outputs' })
  return (
    <FormProvider {...form}>
      <button onClick={() => utilityInputFields.move(0, 1)}>Reorder utilities</button>
      <RecipeSettings
        {...{ inputFields, outputFields, utilityInputFields, utilityOutputFields }}
        previewDurationSeconds={1}
        previewInputRates={[]}
        previewOutputRates={[]}
      />
    </FormProvider>
  )
}

beforeEach(() => {
  setLocale('en')
  // jsdom has no layout: provide card rectangles while retaining the real sensors,
  // collision detection, sortable coordinates, React tree and form state.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const cards = Array.from(document.querySelectorAll('[class*=modifier-drag-handle]')).map(
      handle => handle.parentElement,
    )
    const index = cards.indexOf(this)
    return new DOMRect(0, Math.max(index, 0) * 150, 300, 120)
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  setLocale('zh-CN')
})

it.each([
  {
    recipeTypeId: 'gt_electric',
    uid: 'utility-gt_energy',
    category: 'energy',
    id: 'gt_eu',
    routingLocked: true,
    timeBaseLocked: false,
  },
  {
    recipeTypeId: 'fluid_networked',
    uid: 'utility-cooling_water',
    category: 'fluid',
    id: 'water',
    routingLocked: false,
    timeBaseLocked: true,
  },
])(
  'keeps $recipeTypeId utility permissions attached to resources after reordering',
  async ({ recipeTypeId, uid, category, id, routingLocked, timeBaseLocked }) => {
    mount(
      <Harness
        recipeTypeId={recipeTypeId}
        utilities={[
          { _uid: uid, category, id, amount: 4, is_utility: true },
          { _uid: 'custom-utility', category: 'item', id: 'custom', amount: 2, is_utility: true },
        ]}
      />,
    )
    const expectedFixed = {
      category: true,
      id: true,
      amount: false,
      time_base: timeBaseLocked,
      probability: true,
      routing: routingLocked,
      delete: true,
      io_toggle: true,
    }
    /** Check editing restrictions for generated and custom resource rows. */
    const checkPermissions = () => {
      for (const resourceId of [id, 'custom']) {
        const input = Array.from(
          document.querySelectorAll<HTMLInputElement>('[data-column="id"] input'),
        ).find(element => element.value === resourceId)
        expect(input).toBeDefined()
        const columnCell = fixtureValue(input).closest('[data-column="id"]')
        const row = columnCell?.parentElement
        if (row === undefined || row === null) throw new Error('Expected resource row')
        for (const [column, locked] of Object.entries(expectedFixed)) {
          const control = row.querySelector<HTMLInputElement | HTMLButtonElement>(
            `[data-column="${column}"] input, [data-column="${column}"] button`,
          )
          expect(control, `${resourceId} ${column}`).not.toBeNull()
          if (control === null) throw new Error('Expected control in resource row')
          expect(control.disabled, `${resourceId} ${column}`).toBe(resourceId === id && locked)
        }
      }
    }
    checkPermissions()
    await act<undefined>(() => {
      required<HTMLButtonElement>('button').click()
    })
    expect(
      Array.from(document.querySelectorAll<HTMLInputElement>('[data-column="id"] input')).map(
        input => input.value,
      ),
    ).toEqual(['custom', id])
    checkPermissions()
  },
)

it.each(['input', 'output'] as const)(
  'moves a middle utility %s through its row button, preserving every field and array order',
  async direction => {
    const input: Resource = {
      category: 'fluid',
      id: 'custom-steam',
      amount: 4.125,
      portId: 'steam-port',
      _uid: 'steam-uid',
      unit: [{ baseUnitId: 'L', exponent: 1 }],
      displayUnit: [{ baseUnitId: 'mB', exponent: 1 }],
      time_base: 'per_cycle',
      occupancy_basis: 'per_parallel_slot',
      scaling: 'per_running_machine',
      consumable: true,
      probability: 0.75,
      routing_mode: 'global',
      routing_locked: false,
      is_utility: true,
      utility_type: 'custom-steam',
      amount_mutable: true,
      extension: { retained: ['custom', 3] },
    }
    const output: Resource = {
      ...input,
      id: 'custom-condensate',
      portId: 'condensate-port',
      _uid: 'condensate-uid',
      is_utility_output: true,
    }
    const inputBefore: Resource = {
      category: 'item',
      id: 'input-before',
      amount: 1,
      _uid: 'input-before',
    }
    const inputAfter: Resource = {
      category: 'item',
      id: 'input-after',
      amount: 2,
      _uid: 'input-after',
    }
    const outputBefore: Resource = {
      category: 'item',
      id: 'output-before',
      amount: 3,
      _uid: 'output-before',
    }
    const outputAfter: Resource = {
      category: 'item',
      id: 'output-after',
      amount: 4,
      _uid: 'output-after',
    }
    const inputs = [inputBefore, input, inputAfter]
    const outputs = [outputBefore, output, outputAfter]
    mount(<Harness utilities={inputs} utilityOutputs={outputs} />)
    const before = structuredClone(latest)
    const moved = direction === 'input' ? input : output
    /** Find the moved resource row and click its input or output toggle. */
    const toggleRow = async () => {
      const idControl = Array.from(
        document.querySelectorAll<HTMLInputElement>('[data-column="id"] input'),
      ).find(element => element.value === moved.id)
      const row = idControl?.closest('[data-column="id"]')?.parentElement
      const toggle = row?.querySelector<HTMLButtonElement>('[data-column="io_toggle"] button')
      if (!toggle) throw new Error('Missing utility direction button')
      expect(toggle.disabled).toBe(false)
      await act<undefined>(() => {
        toggle.click()
      })
    }
    await toggleRow()
    expect(latest).toEqual({
      ...before,
      base_utility_inputs: direction === 'input' ? [inputBefore, inputAfter] : [...inputs, output],
      base_utility_outputs:
        direction === 'input' ? [...outputs, input] : [outputBefore, outputAfter],
    })
    await toggleRow()
    expect(latest).toEqual({
      ...before,
      base_utility_inputs: direction === 'input' ? [inputBefore, inputAfter, input] : inputs,
      base_utility_outputs: direction === 'input' ? outputs : [outputBefore, outputAfter, output],
    })
  },
)

it('moves fixed modifiers through native buttons without changing instance state', async () => {
  mount(<Harness />)
  /**
   * Find a reorder button for the overclocker by its accessible name.
   * @param direction - Translation key for the reorder direction.
   * @returns The requested button.
   */
  const button = (direction: 'editor.moveModifierUp' | 'editor.moveModifierDown') =>
    required<HTMLButtonElement>(
      `button[aria-label="${t(direction, { name: t('editor.gtOverclocker') })}"]`,
    )
  const down = button('editor.moveModifierDown')
  const up = button('editor.moveModifierUp')
  expect(up.disabled).toBe(true)
  expect(down.type).toBe('button')
  expect(
    Array.from(document.querySelectorAll('button')).find(
      item => item.getAttribute('aria-label') === t('editor.fixedModifier'),
    )?.disabled,
  ).toBe(true)
  await act<undefined>(() => {
    down.click()
  })
  expect(current).toEqual([initial[1], initial[0]])
  expect(down.disabled).toBe(true)
  expect(up.disabled).toBe(false)
  await act<undefined>(() => {
    up.click()
  })
  expect(current).toEqual(initial)
  expect(document.querySelector('[class*=dragPreview]')).toBeNull()
})

it('retains pointer sorting through the same handle and form update', async () => {
  mount(<Harness />)
  const handle = required<HTMLElement>('[class*=modifier-drag-handle]')
  /**
   * Dispatch a primary pointer event at the requested drag position within React act.
   * @param target - Element that receives the event.
   * @param type - Pointer event name.
   * @param y - Vertical coordinate in viewport pixels.
   * @returns A promise that settles after React applies the update.
   */
  const pointer = async (target: EventTarget, type: string, y: number) => {
    await act<undefined>(() => {
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 1,
          isPrimary: true,
          button: 0,
          clientX: 10,
          clientY: y,
        }),
      )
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

it('applies a category time-basis default when the input category changes', () => {
  mount(
    <Harness
      inputs={[
        {
          _uid: 'input',
          portId: 'input',
          category: 'item',
          id: 'ore',
          amount: 1,
          time_base: 'per_cycle',
        },
      ]}
    />,
  )
  const inputSection = `section[aria-label="${t('canvas.inputs')}"]`
  const category = required<HTMLInputElement>(
    `${inputSection} input[aria-label="${t('editor.category')}"]`,
  )
  change(category, 'energy')
  key(category, 'ArrowDown')
  key(category, 'Enter')
  expect(latest.base_inputs[0]).toMatchObject({
    category: 'energy',
    time_base: 'rate_per_tick',
  })
})

it('merges a hardware parameter update into the existing recipe type configuration', () => {
  mount(
    <Harness
      typeConfiguration={{
        energyHatches: [{ tier: 'LV', amps: 1 }],
        retainedSetting: 'keep',
      }}
    />,
  )
  const amps = required<HTMLInputElement>('[class*=hatch-row] input[type="number"]')
  change(amps, '3')
  expect(latest.recipe_type_configuration).toEqual({
    energyHatches: [{ tier: 'LV', amps: 3 }],
    retainedSetting: 'keep',
  })
})

it('updates machine main data through the owning form', () => {
  mount(<Harness />)
  const label = Array.from(document.querySelectorAll('label')).find(
    element => element.textContent === t('canvas.machine_name'),
  )
  const input = label?.querySelector<HTMLInputElement>('input[type="text"]')
  if (!input) throw new Error('Missing machine name input')
  change(input, 'Renamed machine')
  expect(latest.machine_name).toBe('Renamed machine')
})

it('rerenders section labels when the locale changes', () => {
  mount(<Harness />)
  expect(required(`section[aria-label="${t('canvas.modifiers')}"]`)).toBeDefined()
  act(() => setLocale('zh-CN'))
  expect(required(`section[aria-label="${t('canvas.modifiers')}"]`)).toBeDefined()
})
