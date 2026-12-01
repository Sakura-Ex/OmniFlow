// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { button, change, click, key, mount, required } from '../../../../tests/helpers/reactDom'
import { fixtureValue } from '../../../../fixtures/assertions'
import { compilerFixture } from '../../../../fixtures/compiler/cases'
import { DocumentEditProvider } from '@/common/components/DocumentEditContext'
import { DraftStateContext } from '@/common/components/DraftStateContext'
import { EditorDraftContext, type EditorDraft } from '@/common/components/EditorDraftContext'
import { t } from '@/common/i18n'
import { portKey } from '@/common/utils/portAddress'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { NetworkConfigurationEditor } from './NetworkConfigurationEditor'

const canvas = useCanvasStore.getState()
const recipes = useRecipeStore.getState()
const settings = useSettingsStore.getState()
/**
 * Commit synchronously when the test editor submits an action.
 * @param action - Editor mutation to apply.
 * @returns {void}
 */
const commit = vi.fn((action: () => void) => action())
const close = vi.fn()
const report = vi.fn<(id: string, dirty: boolean) => void>()
const register = vi.fn<(draft: EditorDraft | null) => void>()
let root: ReturnType<typeof mount> | undefined

beforeEach(() => {
  const input = compilerFixture()
  useCanvasStore.getState().resetCanvas()
  useRecipeStore.setState({ recipes: input.recipes })
  useCanvasStore.setState({
    nodes: input.nodes,
    edges: input.edges,
    networkConfiguration: fixtureValue(input.configuration),
  })
  vi.clearAllMocks()
})
afterEach(() => {
  root?.unmount()
  root = undefined
  act(() => {
    useCanvasStore.setState(canvas, true)
    useRecipeStore.setState(recipes, true)
    useSettingsStore.setState(settings, true)
  })
})

/** Mount the actual editor with synchronous document commits and draft ownership.
 * @param host - Host mode whose Apply/close behavior is under test.
 * @param scope - Show the focused recipe or the whole document.
 */
function open(
  host: 'modal' | 'embedded' | 'sidebar' = 'sidebar',
  scope: 'recipe' | 'document' = 'recipe',
) {
  root = mount(
    <DocumentEditProvider value={commit}>
      <DraftStateContext.Provider value={report}>
        <EditorDraftContext.Provider value={register}>
          <NetworkConfigurationEditor
            nodeId={scope === 'recipe' ? 'r' : undefined}
            onClose={close}
            embedded={host === 'embedded'}
            sidebar={host === 'sidebar'}
          />
        </EditorDraftContext.Provider>
      </DraftStateContext.Provider>
    </DocumentEditProvider>,
  )
}

/** Locate the machine field by its visible label rather than CSS structure.
 * @returns The real installed-count input.
 */
function installedInput(): HTMLInputElement {
  const label = Array.from(document.querySelectorAll('label')).find(
    item => item.textContent === t('canvas.planned_installation'),
  )
  const input = label?.querySelector('input')
  if (!input) throw new Error('Installed-count field missing')
  return input
}

it.each(['modal', 'embedded', 'sidebar'] as const)(
  'commits a real draft once and refreshes the %s baseline',
  host => {
    open(host)
    const before = useCanvasStore.getState().networkConfiguration
    change(installedInput(), '3')
    expect(useCanvasStore.getState().networkConfiguration).toBe(before)
    expect(register).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: true }))
    click(button(t('settings.apply')))
    expect(commit).toHaveBeenCalledTimes(1)
    expect(useCanvasStore.getState().networkConfiguration.machines.r?.installed).toBe(3)
    expect(useCanvasStore.getState().networkConfiguration.ports).toEqual(before.ports)
    expect(register).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: false }))
    expect(report).toHaveBeenLastCalledWith(expect.any(String), false)
    expect(close).toHaveBeenCalledTimes(host === 'modal' ? 1 : 0)
    if (host !== 'modal') {
      click(button(t('settings.apply')))
      expect(commit).toHaveBeenCalledTimes(1)
      change(installedInput(), '4')
      click(button(t('settings.apply')))
      expect(commit).toHaveBeenCalledTimes(2)
      expect(useCanvasStore.getState().networkConfiguration.machines.r?.installed).toBe(4)
      expect(document.querySelector('[role="alert"]')).toBeNull()
    }
  },
)

it.each([
  [
    'display unit',
    [{ baseUnitId: 'L', exponent: 1 }],
    [{ baseUnitId: 'L', prefixId: 'milli', exponent: 1 }],
    'mL/s',
    1000,
  ],
  ['declared unit', [{ baseUnitId: 'L', prefixId: 'milli', exponent: 1 }], undefined, 'mL/s', 1000],
  ['resource default', undefined, undefined, 'mB/s', 1],
] as const)(
  'round-trips delivery rates through the %s of a planning port',
  (_name, unit, displayUnit, suffix, factor) => {
    const recipe = fixtureValue(useRecipeStore.getState().recipes.r)
    useRecipeStore.getState().setRecipe('r', {
      ...recipe,
      inputs: [
        {
          portId: 'in',
          category: 'fluid',
          id: 'water',
          amount: 1,
          unit: unit && [...unit],
          displayUnit: displayUnit && [...displayUnit],
        },
      ],
    })
    const address = portKey('r', 'in')
    const original = useCanvasStore.getState().networkConfiguration
    const objective = { priority: 0, weight: 2, scale: 3 }
    useCanvasStore.getState().setNetworkConfiguration({
      ...original,
      ports: {
        ...original.ports,
        [address]: {
          scopeId: 'site',
          busId: 'water',
          semantics: { kind: 'flow' },
          boundary: { kind: 'delivery', mode: 'exact', amount: 1.25, capacity: 2.5, objective },
        },
      },
    })
    open()
    const before = useCanvasStore.getState().networkConfiguration
    const amount = required<HTMLInputElement>(
      `input[aria-label="${t('canvas.target_output')} ${suffix}"]`,
    )
    const capacity = required<HTMLInputElement>(
      `input[aria-label="${t('canvas.acceptance_limit')} ${suffix}"]`,
    )
    expect(Number(amount.value)).toBe(1.25 * factor)
    expect(Number(capacity.value)).toBe(2.5 * factor)
    change(amount, String(0.375 * factor))
    change(capacity, '')
    expect(useCanvasStore.getState().networkConfiguration).toBe(before)
    click(button(t('settings.apply')))
    expect(useCanvasStore.getState().networkConfiguration.ports[address]).toEqual({
      scopeId: 'site',
      busId: 'water',
      semantics: { kind: 'flow' },
      boundary: { kind: 'delivery', mode: 'exact', amount: 0.375, capacity: null, objective },
    })
  },
)

it('edits the document machine objective independently from port objectives', () => {
  open('embedded', 'document')
  click(button(t('settings.optimization')))
  const toggleLabel = t('canvas.customize_the_priority_of_minimizing_machine_operation')
  const label = fixtureValue(
    Array.from(document.querySelectorAll('label')).find(item => item.textContent === toggleLabel),
  )
  const toggle = required<HTMLInputElement>('input[type="checkbox"]')
  expect(toggle.closest('label')).toBe(label)
  const group = fixtureValue(label.closest('section') ?? undefined)
  const before = useCanvasStore.getState().networkConfiguration
  expect(toggle.checked).toBe(true)
  const staleParameter = fixtureValue(
    group.querySelector<HTMLInputElement>('input[type="number"]') ?? undefined,
  )
  act(() => {
    toggle.click()
    change(staleParameter, '8')
  })
  expect(group.querySelector('input[type="number"]')).toBeNull()
  expect(document.querySelector('section[aria-label="plate · t"]')).not.toBeNull()
  expect(useCanvasStore.getState().networkConfiguration).toBe(before)
  click(button(t('settings.apply')))
  expect(useCanvasStore.getState().networkConfiguration.minimizeMachines).toBeUndefined()
  click(toggle)
  const fields = Array.from(group.querySelectorAll<HTMLInputElement>('input[type="number"]'))
  expect(fields.map(input => input.value)).toEqual(['1', '1', '1'])
  change(fixtureValue(fields[0]), '0')
  change(fixtureValue(fields[1]), '0.5')
  change(fixtureValue(fields[2]), '0')
  click(button(t('settings.apply')))
  expect(commit).toHaveBeenCalledTimes(1)
  change(fixtureValue(fields[2]), '3')
  click(button(t('settings.apply')))
  const saved = useCanvasStore.getState().networkConfiguration
  expect(saved.minimizeMachines).toEqual({ priority: 0, weight: 0.5, scale: 3 })
  expect(saved.ports).toEqual(before.ports)
  expect(commit).toHaveBeenCalledTimes(2)
})

it('edits machine counts and a fractional operating limit in the whole document', () => {
  open('embedded', 'document')
  click(button(t('settings.machines')))
  expect(required('h4[title="r"]').textContent).toBe('test · 1')
  const installed = installedInput()
  const existing = required<HTMLInputElement>(`input[placeholder="${t('canvas.not_registered')}"]`)
  const upper = required<HTMLInputElement>(`input[placeholder="${t('canvas.noLimit')}"]`)
  expect([installed.step, existing.step, upper.step]).toEqual(['1', '1', 'any'])
  const original = useCanvasStore.getState().networkConfiguration
  change(installed, '1.5')
  change(existing, '0')
  change(upper, '0.75')
  click(button(t('settings.apply')))
  expect(useCanvasStore.getState().networkConfiguration).toBe(original)
  expect(commit).not.toHaveBeenCalled()
  change(installed, '2')
  click(button(t('settings.apply')))
  expect(useCanvasStore.getState().networkConfiguration.machines.r).toEqual({
    installed: 2,
    existing: 0,
    operatingUpper: 0.75,
  })
  change(installed, '')
  change(existing, '')
  change(upper, '')
  click(button(t('settings.apply')))
  const policy = useCanvasStore.getState().networkConfiguration.machines.r
  expect(policy).toEqual({ installed: null, operatingUpper: null })
  expect(policy?.existing).toBeUndefined()
  expect(commit).toHaveBeenCalledTimes(2)
})

it('supplies only eligible unconnected inputs visible in the boundary groups', () => {
  const recipe = fixtureValue(useRecipeStore.getState().recipes.r)
  useRecipeStore.getState().setRecipe('r', {
    ...recipe,
    inputs: [
      ...recipe.inputs,
      { portId: 'extra', category: 'item', id: 'ore-extra', amount: 2 },
      { portId: 'catalyst', category: 'item', id: 'ore-catalyst', amount: 1, consumable: false },
      { portId: 'hidden', category: 'item', id: 'water', amount: 1 },
    ],
  })
  open('embedded', 'document')
  const before = useCanvasStore.getState().networkConfiguration
  change(required<HTMLInputElement>('input[type="search"]'), 'ore')
  const headings = Array.from(document.querySelectorAll('h3'), heading => heading.textContent)
  expect(headings).toEqual([
    t('canvas.input_supply'),
    t('settings.otherPorts'),
    t('settings.boundaries'),
  ])
  expect(document.querySelector('section[aria-label="water · test"]')).toBeNull()
  click(button(t('settings.supplyVisible')))
  expect(useCanvasStore.getState().networkConfiguration).toBe(before)
  click(button(t('settings.apply')))
  expect(useCanvasStore.getState().networkConfiguration.ports).toEqual({
    ...before.ports,
    [portKey('r', 'extra')]: {
      scopeId: 'document',
      busId: 'default',
      semantics: { kind: 'flow' },
      boundary: { kind: 'source', capacity: null },
    },
  })
})

it('distinguishes equal resources by owner and document order in the full planning view', () => {
  open('modal', 'document')
  expect(required('section[aria-label="ore · test"] small[title="r"]').textContent).toBe('test · 1')
  expect(required('section[aria-label="ore · s"] small[title="s"]').textContent).toBe('s · 2')
})

it('drives the whole-document sections from the toolbar search and status', () => {
  open('embedded', 'document')
  const status = () => required('span[role="status"]')
  expect(required('nav [aria-current="page"]').textContent).toBe(t('settings.boundaries'))
  expect(status().textContent).toBe(t('settings.matching', { count: 4 }))
  const search = required<HTMLInputElement>('input[type="search"]')
  change(search, 'zzz')
  expect(status().textContent).toBe(t('settings.matching', { count: 0 }))
  expect(required('p').textContent).toBe(t('settings.noMatches'))
  click(button(t('settings.network')))
  expect(required('nav [aria-current="page"]').textContent).toBe(t('settings.network'))
  click(required(`button[aria-label="${t('settings.clearSearch')}"]`))
  expect(search.value).toBe('')
  expect(status().textContent).toBe(t('settings.matching', { count: 4 }))
  fixtureValue(root).unmount()
  open('embedded', 'recipe')
  expect(document.querySelector('nav')).toBeNull()
  expect(document.querySelector('input[type="search"]')).toBeNull()
})

it('removes an obsolete port policy from the network view', () => {
  const stale = portKey('old', 'port')
  const original = useCanvasStore.getState().networkConfiguration
  useCanvasStore.getState().setNetworkConfiguration({
    ...original,
    ports: {
      ...original.ports,
      [stale]: { scopeId: 'document', busId: 'default', semantics: { kind: 'flow' } },
    },
  })
  open('embedded', 'document')
  click(button(t('settings.network')))
  const obsolete = fixtureValue(
    Array.from(document.querySelectorAll('p')).find(paragraph =>
      paragraph.textContent.includes(t('canvas.obsolete_configuration')),
    ),
  )
  expect(obsolete.textContent).toContain(stale)
  click(fixtureValue(obsolete.querySelector('button') ?? undefined))
  expect(useCanvasStore.getState().networkConfiguration.ports[stale]).toBeDefined()
  click(button(t('settings.apply')))
  expect(useCanvasStore.getState().networkConfiguration.ports).toEqual(original.ports)
})

it('applies and restores the addressed port policy through the network fields', () => {
  const address = portKey('r', 'in')
  const original = useCanvasStore.getState().networkConfiguration
  useCanvasStore.getState().setNetworkConfiguration({
    ...original,
    ports: {
      ...original.ports,
      [address]: {
        scopeId: 'site',
        busId: 'main',
        semantics: { kind: 'flow' },
        boundary: { kind: 'source', capacity: 4 },
      },
    },
  })
  const before = useCanvasStore.getState().networkConfiguration
  open()
  const purpose = required<HTMLInputElement>(
    `[role="combobox"][aria-label="${t('canvas.resourcePurposeForPort', { p0: 'ore' })}"]`,
  )
  const row = fixtureValue(purpose.closest('section') ?? undefined)
  click(fixtureValue(row.closest('details')?.querySelector('summary') ?? undefined))
  /** Select a purpose using the options presented by the live combobox.
   * @param label - Visible purpose label.
   */
  const choose = (label: string) => {
    click(purpose)
    click(
      fixtureValue(
        Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
          item => item.textContent === label,
        ),
      ),
    )
  }
  /** Resolve an input by its label within this port row.
   * @param label - Visible input label.
   * @returns The labelled field.
   */
  const field = (label: string) =>
    fixtureValue(
      Array.from(row.querySelectorAll('label'))
        .find(item => item.textContent === label)
        ?.querySelector('input') ?? undefined,
    )
  choose(t('canvas.shared_capacity'))
  const capacity = field(t('canvas.available_capacity_standard_units'))
  expect(capacity.value).toBe('0')
  change(capacity, '-1')
  click(button(t('settings.apply')))
  expect(commit).not.toHaveBeenCalled()
  expect(useCanvasStore.getState().networkConfiguration).toBe(before)
  change(capacity, '2.75')
  click(button(t('settings.apply')))
  expect(useCanvasStore.getState().networkConfiguration.ports[address]).toEqual({
    scopeId: 'site',
    busId: 'main',
    semantics: { kind: 'capacity', available: 2.75 },
  })
  choose(t('canvas.fixed_operating_state'))
  change(field(t('canvas.actual_operating_state')), '-0.25')
  change(field(t('canvas.minimum_requirement')), '-2')
  change(field(t('canvas.minimum_requirement')), '')
  change(field(t('canvas.maximum_requirement')), '0')
  change(field(t('canvas.global_scope')), 'floor')
  change(field(t('canvas.global_bus')), 'line')
  click(button(t('settings.apply')))
  expect(useCanvasStore.getState().networkConfiguration.ports[address]).toEqual({
    scopeId: 'floor',
    busId: 'line',
    semantics: { kind: 'state', actual: -0.25, maximum: 0 },
  })
  choose(t('canvas.flow_conserved'))
  click(button(t('settings.apply')))
  expect(useCanvasStore.getState().networkConfiguration.ports[address]).toEqual({
    scopeId: 'floor',
    busId: 'line',
    semantics: { kind: 'flow' },
  })
  click(fixtureValue(row.querySelector('button') ?? undefined))
  expect(purpose.value).toBe(t('canvas.flow_conserved'))
  click(button(t('settings.apply')))
  expect(useCanvasStore.getState().networkConfiguration.ports).toEqual(original.ports)
  expect(commit).toHaveBeenCalledTimes(4)
})

it('merges an authoritative concurrent edit when Apply precedes the next render', () => {
  open()
  change(installedInput(), '3')
  const apply = button(t('settings.apply'))
  const before = useCanvasStore.getState().networkConfiguration
  act(() => {
    useCanvasStore.getState().setNetworkConfiguration({
      ...before,
      machines: { ...before.machines, other: { installed: 7, operatingUpper: null } },
    })
    apply.click()
  })
  expect(commit).toHaveBeenCalledTimes(1)
  expect(useCanvasStore.getState().networkConfiguration.machines).toMatchObject({
    r: { installed: 3 },
    other: { installed: 7 },
  })
  expect(register).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: false }))
  expect(close).not.toHaveBeenCalled()
})

it('rejects a focused conflict before render and reloads a draft that can commit again', () => {
  open()
  change(installedInput(), '3')
  const apply = button(t('settings.apply'))
  const before = useCanvasStore.getState().networkConfiguration
  act(() => {
    useCanvasStore.getState().setNetworkConfiguration({
      ...before,
      machines: { ...before.machines, r: { installed: 7, operatingUpper: null } },
    })
    apply.click()
  })
  expect(commit).not.toHaveBeenCalled()
  expect(useCanvasStore.getState().networkConfiguration.machines.r?.installed).toBe(7)
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(t('workspace.conflict'))
  expect(register).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: true }))
  click(button(t('workspace.reload')))
  expect(register).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: false }))
  change(installedInput(), '8')
  click(button(t('settings.apply')))
  expect(commit).toHaveBeenCalledTimes(1)
  expect(useCanvasStore.getState().networkConfiguration.machines.r?.installed).toBe(8)
  expect(document.querySelector('[role="alert"]')).toBeNull()
})

it('retains a failed registered save for retry and discards to the last accepted baseline', async () => {
  open('sidebar')
  change(installedInput(), '4')
  const before = useCanvasStore.getState().networkConfiguration
  commit.mockImplementationOnce(() => {
    throw new Error('write unavailable')
  })
  const registration = () => fixtureValue(register.mock.lastCall?.[0] ?? undefined)
  await act(async () => {
    expect(await registration().save()).toBe(false)
  })
  expect(useCanvasStore.getState().networkConfiguration).toBe(before)
  expect(required('[role="alert"]').textContent).toContain('write unavailable')
  expect(registration().dirty).toBe(true)
  await act(async () => {
    expect(await registration().save()).toBe(true)
  })
  expect(useCanvasStore.getState().networkConfiguration.machines.r?.installed).toBe(4)
  expect(document.querySelector('[role="alert"]')).toBeNull()
  change(installedInput(), '5')
  act(() => registration().discard())
  expect(installedInput().value).toBe('4')
  expect(registration().dirty).toBe(false)
  expect(close).not.toHaveBeenCalled()
})

it('rejects a registered save when the focused machine has just been removed', async () => {
  open('sidebar')
  change(installedInput(), '3')
  const draft = fixtureValue(register.mock.lastCall?.[0] ?? undefined)
  await act(async () => {
    const nodes = useCanvasStore.getState().nodes.filter(node => node.id !== 'r')
    useCanvasStore.setState({ nodes })
    expect(await draft.save()).toBe(false)
  })
  expect(required('[role="alert"]').textContent).toContain(t('workspace.missing'))
  expect(commit).not.toHaveBeenCalled()
})

it('closes the modal host through Escape, the header button and the cancel button', () => {
  open('modal')
  const dialog = required<HTMLElement>('[role="dialog"]')
  expect(dialog.getAttribute('aria-modal')).toBe('true')
  expect(dialog.getAttribute('aria-labelledby')).toBe('planning-title')
  key(dialog, 'Escape')
  expect(close).toHaveBeenCalledTimes(1)
  click(required(`button[aria-label="${t('canvas.close_settings')}"]`))
  expect(close).toHaveBeenCalledTimes(2)
  click(button(t('canvas.cancel')))
  expect(close).toHaveBeenCalledTimes(3)
})

it('keeps contained hosts open on Escape while announcing the draft status', () => {
  open('sidebar')
  const host = fixtureValue(required('footer').closest('section') ?? undefined)
  key(host, 'Escape')
  expect(close).not.toHaveBeenCalled()
  const status = required('footer [role="status"]')
  expect(status.textContent).toBe('')
  change(installedInput(), '3')
  expect(status.textContent).toBe(t('settings.pending'))
  click(button(t('settings.apply')))
  expect(status.textContent).toBe(t('settings.applied'))
})

it('resets without committing and unregisters draft ownership before restoring stores', () => {
  open('embedded')
  const before = useCanvasStore.getState().networkConfiguration
  change(installedInput(), '3')
  click(button(t('settings.reset')))
  expect(commit).not.toHaveBeenCalled()
  expect(useCanvasStore.getState().networkConfiguration).toBe(before)
  expect(register).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: false }))
  change(installedInput(), '4')
  root?.unmount()
  expect(register).toHaveBeenLastCalledWith(null)
  expect(report).toHaveBeenLastCalledWith(expect.any(String), false)
  const registrations = register.mock.calls.length
  act(() => useSettingsStore.getState().setTps(35))
  expect(register).toHaveBeenCalledTimes(registrations)
  expect(commit).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
})
