import { fixtureValue } from '../../../../fixtures/assertions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { useCanvasStore } from '../canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { MachineLimit } from './MachineLimit'

const hooks = vi.hoisted(() => ({
  draft: null as string | null,
  cancel: { current: false },
  /**
   * Run the supplied mutation immediately in the test.
   * @param action - Action issued by the component through the injected callback.
   * @returns {void}
   */
  commit: vi.fn((action: () => void) => action()),
}))
vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  /**
   * Bind draft edits to the controlled test state.
   * @returns The controlled draft value and its fixture setter.
   */
  useState: () => [
    hooks.draft,
    (next: string | null) => {
      hooks.draft = next
    },
  ],
  /**
   * Return the shared cancellation ref.
   * @returns The ref shared with the test's cancellation state.
   */
  useRef: () => hooks.cancel,
}))
vi.mock('@/common/i18n', () => ({
  /**
   * Expose translation keys as test labels.
   * @returns The translation stub used by machine limit assertions.
   */
  useTranslation: () => ({
    /**
     * Use the translation key as visible text.
     * @param key - Requested translation key.
     * @returns The key unchanged.
     */
    t: (key: string) => key,
  }),
}))
vi.mock('@/common/components/DocumentEditContext', () => ({
  /**
   * Provide the test transaction callback.
   * @returns The transaction callback under test.
   */
  useDocumentEdit: () => hooks.commit,
}))
vi.mock('../canvas.store', async original => {
  const actual = await original<typeof import('../canvas.store')>()
  return {
    ...actual,
    useCanvasStore: Object.assign(
      (selector: (state: ReturnType<typeof actual.useCanvasStore.getState>) => unknown) =>
        selector(actual.useCanvasStore.getState()),
      actual.useCanvasStore,
    ),
  }
})

const initial = { canvas: useCanvasStore.getState(), recipes: useRecipeStore.getState() }
beforeEach(() => {
  hooks.draft = null
  hooks.cancel.current = false
  hooks.commit.mockClear()
  useCanvasStore.getState().resetCanvas()
  useCanvasStore
    .getState()
    .setNodes([{ id: 'r', type: 'recipeNode', position: { x: 0, y: 0 }, data: {} }])
  useRecipeStore.setState({
    recipes: {
      r: {
        recipe_id: 'r',
        machine_name: 'Fixed',
        system: 'custom',
        recipe_type_id: 'custom_generic',
        duration_seconds: 1,
        inputs: [],
        outputs: [],
        metadata: {},
        mode: 'limit',
        manual_machines: 4,
      },
    },
  })
})
afterEach(() => {
  useCanvasStore.setState(initial.canvas, true)
  useRecipeStore.setState(initial.recipes, true)
})

/**
 * Locate the machine limit input in the rendered element tree.
 * @returns The input element for the current limit draft.
 */
const field = () => {
  const container = MachineLimit({ id: 'r' }).props as { children: ReactElement[] }
  const input = fixtureValue(container.children[1])
  return input.props as {
    onChange: (event: { target: { value: string } }) => void
    onBlur: () => void
  }
}

it('keeps the existing fixed installation when a first inline operating bound is committed', () => {
  field().onChange({ target: { value: '2' } })
  field().onBlur()
  expect(useCanvasStore.getState().networkConfiguration.machines.r).toEqual({
    installed: 4,
    operatingUpper: 2,
  })
  expect(hooks.commit).toHaveBeenCalledOnce()
})

it('keeps explicit automatic installation and zero inventory, while blank unlimited edits are no-ops', () => {
  field().onChange({ target: { value: '' } })
  field().onBlur()
  expect(useCanvasStore.getState().networkConfiguration.machines).toEqual({})
  expect(hooks.commit).not.toHaveBeenCalled()
  useCanvasStore.getState().setNetworkConfiguration({
    version: 1,
    ports: {},
    machines: { r: { installed: null, existing: 0, operatingUpper: 2 } },
  })
  field().onChange({ target: { value: '0' } })
  field().onBlur()
  expect(useCanvasStore.getState().networkConfiguration.machines.r).toEqual({
    installed: null,
    existing: 0,
    operatingUpper: 0,
  })
})
