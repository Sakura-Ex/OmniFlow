// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { act } from 'react'
import {
  button,
  click,
  change,
  eventually,
  mount,
  required,
  key,
  modal,
} from '../../../tests/helpers/reactDom'
import type { RecipeLibraryEntry } from '@/common/types/recipeLibrary'
import type { RecipeInstantiationPlan } from '@/features/recipe-library/instantiation'
import { createBlankDocument } from '@/features/file-io/createBlankDocument'
import {
  readRecipeLibrary,
  type InspectedRecipeLibrarySnapshot,
} from '@/features/recipe-library/library'
import {
  getRecipeSupplyTarget,
  previewRecipeSupply,
  connectRecipeSupply,
} from '@/features/recipe-library/recipeSupply'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { RecipeSupplyDialog } from './RecipeSupplyDialog'
vi.mock('@/common/i18n', () => ({
  /**
   * Supply a deterministic translator for the rendered fixture.
   * @returns Translation fixture with a stable translation function.
   */
  useTranslation: () => ({
    locale: 'en',
    /**
     * Expose translation keys and fixture substitutions for assertions.
     * @param key - Translation key used by the component.
     * @returns Deterministic text derived from the translation key.
     */
    t: (key: string) => key,
  }),
}))
vi.mock('@/features/recipe-library/library', async original => ({
  ...(await original<typeof import('@/features/recipe-library/library')>()),
  readRecipeLibrary: vi.fn(),
  /**
   * Expose the library entries stored in the fixture snapshot.
   * @param snapshot - Fixture state to load or restore.
   * @returns Entries belonging to the supplied snapshot.
   * @param snapshot.entries - Recipe entries returned by the mock library reader.
   */
  currentLibraryEntries: (snapshot: { entries: RecipeLibraryEntry[] }) => snapshot.entries,
}))
vi.mock('@/features/recipe-library/recipeSupply', () => ({
  getRecipeSupplyTarget: vi.fn(),
  previewRecipeSupply: vi.fn(),
  connectRecipeSupply: vi.fn(),
}))
/**
 * Return the fixed placement used by the recipe supply fixture.
 * @returns Fixed position in canvas coordinates.
 */
const address = { nodeId: 'target', portId: 'in' },
  getPosition = () => ({ x: 100, y: 200 })
const onClose = vi.fn(),
  onInstantiate = vi.fn<(plan: RecipeInstantiationPlan) => Promise<void>>()
/**
 * Mount the recipe supply dialog with the fixture dependencies.
 * @returns Mounted recipe supply dialog.
 */
const render = () =>
  mount(
    <RecipeSupplyDialog
      address={address}
      getPosition={getPosition}
      onClose={onClose}
      onInstantiate={onInstantiate}
    />,
  )
/** Wait for the recipe picker and select the fixture recipe. */
const choose = async () => {
  await eventually(() =>
    expect(required<HTMLInputElement>('[aria-label="supply.candidate"]').disabled).toBe(false),
  )
  const input = required<HTMLInputElement>('[aria-label="supply.candidate"]')
  act(() => input.focus())
  change(input, 'Supplier')
  key(input, 'Enter')
  expect(button('library.previewNodes').disabled).toBe(false)
}
/** Generate a preview and wait for its insertion control to be available. */
const generate = async () => {
  click(button('library.previewNodes'))
  await eventually(() => expect(button('library.previewNodes').disabled).toBe(false))
}
/**
 * Build a minimal library entry whose single output uses the given category.
 * @param category - Resource category of the entry's output.
 * @returns Detached library entry suitable for supply previews.
 */
function entry(category = 'item'): RecipeLibraryEntry {
  return {
    id: category === 'item' ? 'entry' : 'other',
    sourceId: 'source',
    recipeId: category,
    name: 'Supplier',
    tags: [],
    contentKey: category,
    createdAt: '2026-01-01T00:00:00.000Z',
    environment: createBlankDocument().environment,
    registry: createBlankDocument().registry,
    recipe: {
      recipe_id: category,
      machine_name: 'Supplier',
      system: 'custom',
      recipe_type_id: 'custom_generic',
      recipe_type_parameters: {},
      duration_seconds: 1,
      inputs: [],
      outputs: [{ category, id: 'dust', portId: 'out', amount: 1 }],
      metadata: {},
    },
  }
}
/** Prepare a valid detached single-node plan for UI choice and lifetime tests.
 * @param outputs - Matching output identities returned by the domain.
 * @returns Preview with explicit edges, units and global-bus effects.
 */
function preview(outputs = ['out']): ReturnType<typeof previewRecipeSupply> {
  const source = entry()
  return {
    outputs: outputs.map(portId => ({ portId, resourceId: 'item:dust' })),
    plan: {
      id: 'plan',
      baseline: 'baseline',
      libraryReferences: [{ key: 'source:item', entryId: 'entry' }],
      nodes: [
        {
          id: 'new',
          type: 'recipeNode',
          position: getPosition(),
          data: {
            ...source.recipe,
            outputs: outputs.map(portId => ({ category: 'item', id: 'dust', portId, amount: 1 })),
          },
        },
      ],
      edges: [],
      environment: source.environment,
      registry: source.registry,
      globalResources: ['energy:power'],
      addedUnits: ['extra-unit'],
      adoptedTicks: [{ source: 40, target: 20 }],
    },
  }
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(readRecipeLibrary)
    .mockReset()
    .mockResolvedValue({
      entries: [entry(), entry('fluid')],
      heads: [],
      issues: [],
      storage: { entryIds: ['entry', 'other'], sourceKeys: [] },
    })
  vi.mocked(getRecipeSupplyTarget)
    .mockReset()
    .mockReturnValue({
      nodeId: 'target',
      portId: 'in',
      direction: 'input',
      resourceId: 'item:dust',
      port: { category: 'item', id: 'dust', portId: 'in', amount: 1 },
    })
  vi.mocked(previewRecipeSupply).mockReset().mockReturnValue(preview())
  vi.mocked(connectRecipeSupply)
    .mockReset()
    .mockImplementation(plan => ({
      ...plan,
      edges: [
        { id: 'edge', source: 'new', sourceHandle: 'out', target: 'target', targetHandle: 'in' },
      ],
    }))
  onInstantiate.mockReset().mockResolvedValue(undefined)
})
it('filters exact candidates, previews without writes and applies one connected plan', async () => {
  const before = useCanvasStore.getState()
  render()
  await choose()
  expect(document.querySelector('[role=listbox]')).toBeNull()
  await generate()
  expect(previewRecipeSupply).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'entry' }),
    address,
    getPosition(),
    false,
  )
  for (const message of ['library.globalBus', 'library.addedUnits', 'library.tickChange'])
    expect(document.body.textContent).toContain(message)
  expect(useCanvasStore.getState()).toBe(before)
  expect(onInstantiate).not.toHaveBeenCalled()
  click(button('supply.addConnect'))
  await eventually(() => expect(onClose).toHaveBeenCalledOnce())
  expect(connectRecipeSupply).toHaveBeenCalledWith(
    expect.objectContaining({ edges: [] }),
    address,
    'out',
  )
  expect(onInstantiate).toHaveBeenCalledOnce()
  expect(fixtureValue(onInstantiate.mock.calls[0])[0].edges).toHaveLength(1)
})
it('requires a choice for ambiguous output ports and rejects empty previews', async () => {
  vi.mocked(previewRecipeSupply).mockReturnValue(preview(['first', 'second']))
  render()
  await choose()
  await generate()
  expect(button('supply.addConnect').disabled).toBe(true)
  change(required<HTMLSelectElement>('[aria-label="supply.output"]'), 'second')
  expect(button('supply.addConnect').disabled).toBe(false)
  vi.mocked(previewRecipeSupply).mockReturnValue(preview([]))
  await generate()
  expect(button('supply.addConnect').disabled).toBe(true)
  expect(onInstantiate).not.toHaveBeenCalled()
})
it('retains preview failures, re-previews TPS adoption and preserves target/library errors', async () => {
  render()
  await choose()
  vi.mocked(previewRecipeSupply).mockImplementationOnce(() => {
    throw new Error('TPS differs')
  })
  await generate()
  expect(required('[role=alert]').textContent).toBe('TPS differs')
  click(required<HTMLInputElement>('input[type=checkbox]'))
  await generate()
  expect(previewRecipeSupply).toHaveBeenLastCalledWith(
    expect.anything(),
    address,
    getPosition(),
    true,
  )
  vi.mocked(connectRecipeSupply).mockImplementationOnce(() => {
    throw new Error('Target changed')
  })
  click(button('supply.addConnect'))
  await eventually(() => expect(required('[role=alert]').textContent).toBe('Target changed'))
  expect(onInstantiate).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
  onInstantiate.mockRejectedValueOnce(new Error('Library head changed'))
  click(button('supply.addConnect'))
  await eventually(() => expect(required('[role=alert]').textContent).toBe('Library head changed'))
  expect(onClose).not.toHaveBeenCalled()
})
it.each(['initial', 'preview'] as const)(
  'ignores delayed %s reads after unmount and blocks duplicate generation',
  async phase => {
    let resolve!: (value: InspectedRecipeLibrarySnapshot) => void
    const read = new Promise<InspectedRecipeLibrarySnapshot>(done => {
      resolve = done
    })
    if (phase === 'initial') vi.mocked(readRecipeLibrary).mockReturnValueOnce(read)
    const root = render()
    if (phase === 'preview') {
      await choose()
      vi.mocked(readRecipeLibrary).mockReturnValueOnce(read)
      click(button('library.previewNodes'))
      click(button('library.previewNodes'))
      expect(readRecipeLibrary).toHaveBeenCalledTimes(2)
    }
    void act(() => required('dialog').dispatchEvent(new Event('cancel', { cancelable: true })))
    expect(onClose).toHaveBeenCalledTimes(phase === 'initial' ? 1 : 0)
    root.unmount()
    await act(async () => {
      resolve({
        entries: [entry()],
        heads: [],
        issues: [],
        storage: { entryIds: ['entry'], sourceKeys: [] },
      })
      await read
    })
    expect(previewRecipeSupply).not.toHaveBeenCalled()
    expect(modal.close).toHaveBeenCalledOnce()
  },
)
it.each(['preview', 'apply'] as const)(
  'rejects synchronous %s cancellation, then permits dismissal after failure',
  async phase => {
    const root = render()
    await choose()
    /** Dispatch a native cancellation event on the supply dialog. */
    const cancel = () => {
      const event = new Event('cancel', { cancelable: true })
      required('dialog').dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(onClose).not.toHaveBeenCalled()
    }
    let reject!: (failure: Error) => void
    const pending = new Promise<never>((_resolve, fail) => {
      reject = fail
    })
    if (phase === 'preview') {
      vi.mocked(readRecipeLibrary).mockImplementationOnce(() => {
        cancel()
        return pending
      })
      click(button('library.previewNodes'))
    } else {
      await generate()
      onInstantiate.mockImplementationOnce(() => {
        cancel()
        return pending
      })
      click(button('supply.addConnect'))
    }
    expect(required<HTMLDialogElement>('dialog').open).toBe(true)
    await act(async () => {
      reject(new Error('owner failed'))
      await pending.catch(() => {})
    })
    expect(required('[role=alert]').textContent).toBe('owner failed')
    expect(modal.show).toHaveBeenCalledOnce()
    act(() => {
      required('dialog').dispatchEvent(new Event('cancel', { cancelable: true }))
    })
    expect(onClose).toHaveBeenCalledOnce()
    root.unmount()
    expect(modal.close).toHaveBeenCalledOnce()
  },
)

it.each(['resolve', 'reject'] as const)(
  'isolates late insertion %s after owner cleanup without another close request',
  async settlement => {
    let resolve!: () => void, reject!: (failure: Error) => void
    const pending = new Promise<void>((done, fail) => {
      resolve = done
      reject = fail
    })
    onInstantiate.mockReturnValueOnce(pending)
    const root = render()
    await choose()
    await generate()
    click(button('supply.addConnect'))
    root.unmount()
    await act(async () => {
      if (settlement === 'resolve') resolve()
      else reject(new Error('late insertion failure'))
      await pending.catch(() => {})
    })
    expect(onClose).not.toHaveBeenCalled()
    expect(onInstantiate).toHaveBeenCalledOnce()
    expect(modal.close).toHaveBeenCalledOnce()
  },
)
it('renders preview quantity units without exposing generated identities', async () => {
  const planned = preview(),
    node = fixtureValue(planned.plan.nodes[0])
  node.id = 'generated-node-id-that-should-not-be-visible'
  node.data.outputs = [
    {
      category: 'item',
      id: 'dust',
      amount: 2,
      time_base: 'rate_per_sec',
      portId: 'out',
      unit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }],
    },
    {
      category: 'item',
      id: 'dust',
      amount: 3,
      time_base: 'rate_per_sec',
      portId: 'grams',
      unit: [{ baseUnitId: 'g', exponent: 1 }],
    },
    {
      category: 'energy',
      id: 'power',
      amount: 15,
      time_base: 'rate_per_sec',
      portId: 'power',
      unit: [{ baseUnitId: 'W', exponent: 1 }],
    },
  ]
  vi.mocked(previewRecipeSupply).mockReturnValue(planned)
  render()
  await choose()
  await generate()
  const text = document.body.textContent
  expect(text).toContain('2 kg/s')
  expect(text).toContain('3 g/s')
  expect(text).toContain('15 W')
  expect(text).not.toContain('W/s')
  expect(text).not.toContain(node.id)
})
