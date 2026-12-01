// @vitest-environment jsdom
import { fixtureValue } from '../../../fixtures/assertions'
import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { ReactFlowProvider } from 'reactflow'
import { mount, click, required } from '../../../tests/helpers/reactDom'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { captureNodes } from '@/features/canvas/hooks/useUndoRedo'
import { RecipeEditorProvider } from '@/features/recipe/contexts/RecipeEditorContext'
import { DocumentEditProvider } from '@/common/components/DocumentEditContext'
import { PlanningEditorProvider } from '@/features/calculation/contexts/PlanningEditorContext'
import { captureNodeEditor, commitRecipeEditor } from '@/app/editors/editorCommit'
import { t } from '@/common/i18n'
import { RecipeNode } from '@/features/canvas/components/nodes/RecipeNode'

const recipes = useRecipeStore.getState(),
  canvas = useCanvasStore.getState()
afterEach(() =>
  act(() => {
    useRecipeStore.setState(recipes, true)
    useCanvasStore.setState(canvas, true)
  }),
)

it('shows missing authority without promoting a complete view, then recovers when the recipe owner is restored', () => {
  const recipe = fixtureValue(compilerFixture().recipes.r)
  const staleView = { ...recipe, machine_name: 'Stale view machine' }
  useRecipeStore.setState({ recipes: {} })
  useCanvasStore.setState({
    nodes: [{ id: 'r', type: 'recipeNode', position: { x: 0, y: 0 }, data: staleView }],
  })
  const onEdit = vi.fn()
  mount(
    <ReactFlowProvider>
      <DocumentEditProvider value={action => action()}>
        <RecipeEditorProvider value={{ onEdit, onAutoFill: vi.fn() }}>
          <RecipeNode
            id="r"
            data={staleView}
            selected={false}
            isConnectable={true}
            xPos={0}
            yPos={0}
            zIndex={0}
            dragging={false}
            type="recipeNode"
          />
        </RecipeEditorProvider>
      </DocumentEditProvider>
    </ReactFlowProvider>,
  )
  expect(required('[role="status"]').textContent).toBe(t('canvas.missing_recipe'))
  expect(document.querySelector('button')).toBeNull()
  expect(captureNodeEditor('r')?.baseline ?? null).toBeNull()
  expect(
    commitRecipeEditor(
      'r',
      staleView,
      null,
      action => action(),
      nodes => useCanvasStore.getState().setNodes(nodes),
    ),
  ).toEqual({ ok: false, reason: 'missing' })
  expect(() => captureNodes(useCanvasStore.getState().nodes)).toThrow('Missing recipe: r')
  expect(useRecipeStore.getState().recipes.r).toBeUndefined()

  act(() => {
    void useRecipeStore
      .getState()
      .setRecipe('r', { ...recipe, machine_name: 'Authoritative machine' })
  })
  expect(document.querySelector('[role="status"]')).toBeNull()
  expect(document.body.textContent).toContain('Authoritative machine')
  expect(document.body.textContent).not.toContain('Stale view machine')
  click(required<HTMLButtonElement>(`button[aria-label="${t('canvas.edit_recipe')}"]`))
  expect(onEdit).toHaveBeenCalledWith('r')
  expect(fixtureValue(captureNodes(useCanvasStore.getState().nodes)[0]).data).toMatchObject({
    machine_name: 'Authoritative machine',
  })
})

it('routes card actions through their owners and toggles construction without changing the view projection', () => {
  const recipe = fixtureValue(compilerFixture().recipes.r)
  const view = { label: 'View only', is_implemented: true }
  // A restored authoritative recipe can precede its computed cache.
  useRecipeStore.setState({ recipes: { r: { ...recipe, _computed: undefined } } })
  /**
   * Run the supplied mutation immediately in the test.
   * @param action - Action issued by the component through the injected callback.
   * @returns {void}
   */
  const commit = vi.fn((action: () => void) => action())
  const onEdit = vi.fn(),
    onAutoFill = vi.fn(),
    onPlanning = vi.fn()
  mount(
    <ReactFlowProvider>
      <DocumentEditProvider value={commit}>
        <PlanningEditorProvider value={onPlanning}>
          <RecipeEditorProvider value={{ onEdit, onAutoFill }}>
            <RecipeNode
              id="r"
              data={view}
              selected={false}
              isConnectable={true}
              xPos={0}
              yPos={0}
              zIndex={0}
              dragging={false}
              type="recipeNode"
            />
          </RecipeEditorProvider>
        </PlanningEditorProvider>
      </DocumentEditProvider>
    </ReactFlowProvider>,
  )
  const built = required<HTMLButtonElement>(
    `button[aria-label="${t('canvas.toggle_built_status')}"]`,
  )
  expect(built.getAttribute('aria-pressed')).toBe('false')
  for (const expected of [true, false]) {
    click(built)
    expect(built.getAttribute('aria-pressed')).toBe(String(expected))
    expect(useRecipeStore.getState().recipes.r?.is_implemented).toBe(expected)
  }
  expect(commit).toHaveBeenCalledTimes(2)
  expect(view.is_implemented).toBe(true)
  for (const [key, callback] of [
    ['canvas.edit_recipe', onEdit],
    ['canvas.fill_ports', onAutoFill],
    ['canvas.supplyAndBoundaries', onPlanning],
  ] as const) {
    click(required<HTMLButtonElement>(`button[aria-label="${t(key)}"]`))
    expect(callback).toHaveBeenCalledExactlyOnceWith('r')
  }
  expect(commit).toHaveBeenCalledTimes(2)
})

it('keeps distinct persistent identities for same-resource global ports in both recipe directions', () => {
  /**
   * Build labeled recipe ports with distinct identities and a wired port.
   * @param prefix - Text prefix for fixture matching or label generation.
   * @returns Recipe input ports with generated identities.
   */
  const ports = (prefix: string) =>
    ['a', 'b', 'wired'].map(suffix => ({
      portId: `${prefix}-${suffix}`,
      category: 'item',
      id: 'ore',
      amount: 1,
      routing_mode: suffix === 'wired' ? ('wired' as const) : ('global' as const),
    }))
  const recipe = {
    ...fixtureValue(compilerFixture().recipes.r),
    inputs: ports('in'),
    outputs: ports('out'),
  }
  useRecipeStore.setState({ recipes: { r: recipe } })
  mount(
    <ReactFlowProvider>
      <DocumentEditProvider value={action => action()}>
        <RecipeEditorProvider value={{ onEdit: vi.fn(), onAutoFill: vi.fn() }}>
          <RecipeNode
            id="r"
            data={{}}
            selected={false}
            isConnectable={true}
            xPos={0}
            yPos={0}
            zIndex={0}
            dragging={false}
            type="recipeNode"
          />
        </RecipeEditorProvider>
      </DocumentEditProvider>
    </ReactFlowProvider>,
  )
  expect(document.querySelectorAll('svg[data-port-id]')).toHaveLength(4)
  for (const [prefix, direction, path, handleType] of [
    ['in', 'input', 'M-1 8 A 13 13 0 0 1 12 -5', 'target'],
    ['out', 'output', 'M25 8 A 13 13 0 0 0 12 -5', 'source'],
  ] as const) {
    for (const suffix of ['a', 'b']) {
      const id = `${prefix}-${suffix}`
      const icon = required<SVGSVGElement>(`svg[data-port-id="${id}"]`)
      expect(icon.getAttribute('data-port-direction')).toBe(direction)
      expect(icon.querySelector('path')?.getAttribute('d')).toBe(path)
      expect(icon.parentElement?.hasAttribute('data-mode')).toBe(true)
      expect(document.querySelector(`[data-handleid="${id}"]`)).toBeNull()
    }
    const handle = required(`[data-handleid="${prefix}-wired"]`)
    expect(handle.classList.contains(handleType)).toBe(true)
    expect(document.querySelector(`svg[data-port-id="${prefix}-wired"]`)).toBeNull()
  }
  expect(document.querySelectorAll('.react-flow__handle')).toHaveLength(2)
})
