import { afterEach, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { WorkspaceProperties } from './WorkspaceProperties'
import { BatchSelectionEditor } from './BatchSelectionEditor'
import { useCanvasStore } from '@/features/canvas/canvas.store'

vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  /**
   * Supply a stable ID for properties control assertions.
   * @returns Fixed properties control identifier.
   */
  useId: () => 'properties',
}))
vi.mock('@/common/i18n', () => ({
  /**
   * Supply a deterministic translator for the rendered fixture.
   * @returns Translation fixture with a stable translation function.
   */
  useTranslation: () => ({
    /**
     * Expose translation keys and fixture substitutions for assertions.
     * @param key - Translation key used by the component.
     * @returns Deterministic text derived from the translation key.
     */
    t: (key: string) => key,
  }),
}))
vi.mock('@/features/recipe/recipe.store', async original => {
  const module = await original<typeof import('@/features/recipe/recipe.store')>()
  return {
    ...module,
    useRecipeStore: Object.assign(
      (select: (state: ReturnType<typeof module.useRecipeStore.getState>) => unknown) =>
        select(module.useRecipeStore.getState()),
      module.useRecipeStore,
    ),
  }
})
vi.mock('@/features/resource-registry/registry.store', async original => {
  const module = await original<typeof import('@/features/resource-registry/registry.store')>()
  return {
    ...module,
    useGlobalResourceTable: Object.assign(
      (select: (state: ReturnType<typeof module.useGlobalResourceTable.getState>) => unknown) =>
        select(module.useGlobalResourceTable.getState()),
      module.useGlobalResourceTable,
    ),
  }
})

/** Inspect which editor remains mounted before the parent's selection effect runs.
 * @param node - Property-panel tree.
 * @returns All React element identities.
 */
function elements(node: ReactNode): ReactElement<{ children?: ReactNode; selection?: string }>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<{ children?: ReactNode; selection?: string }>(node)) return []
  return [node, ...elements(node.props.children)]
}
const initial = useCanvasStore.getState()
afterEach(() => useCanvasStore.setState(initial, true))

it.each(['c', ''] as const)(
  'keeps the accepted batch editor mounted while live selection changes to %s',
  selected => {
    const selection = JSON.stringify([['a', 'b'], []])
    const nodes: Node[] = ['a', 'b', 'c'].map(id => ({
      id,
      type: 'sourceNode',
      selected: id === selected,
      position: { x: 0, y: 0 },
      data: { ports: [] },
    }))
    const noop = vi.fn()
    const tree = WorkspaceProperties({
      workspace: {
        properties: true,
        expanded: false,
        recipeWindow: false,
        target: { id: null, section: 'boundaries', selection },
        setRecipeWindow: noop,
        setExpanded: noop,
        closeProperties: noop,
        openProperties: noop,
        locate: noop,
      },
      nodes,
      edges: [],
      recipe: null,
      endpoint: null,
      onSaveRecipe: noop,
      onSaveEndpoint: noop,
      registerDraft: noop,
      error: null,
      /**
       * Expose the current mocked document identity.
       * @returns Current identity token.
       */
      getDocumentIdentity: () => 'document',
      requestEdit: noop,
    })
    const editor = elements(tree).find(element => element.type === BatchSelectionEditor)
    expect(editor?.key).toBe(selection)
    expect(editor?.props.selection).toBe(selection)
  },
)
