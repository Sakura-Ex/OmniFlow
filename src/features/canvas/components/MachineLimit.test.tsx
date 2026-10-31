import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { useCanvasStore } from '../canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { MachineLimit } from './MachineLimit'

const hooks = vi.hoisted(() => ({
  draft: null as string | null,
  cancel: { current: false },
  commit: vi.fn((action: () => void) => action()),
}))
vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  useState: () => [
    hooks.draft,
    (next: string | null) => {
      hooks.draft = next
    },
  ],
  useRef: () => hooks.cancel,
}))
vi.mock('@/common/i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/common/components/DocumentEditContext', () => ({ useDocumentEdit: () => hooks.commit }))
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

const field = () =>
  (MachineLimit({ id: 'r' }).props as { children: ReactElement[] }).children[1].props as {
    onChange: (event: { target: { value: string } }) => void
    onBlur: () => void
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
