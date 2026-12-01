// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DocumentEditProvider } from '@/common/components/DocumentEditContext'
import { getLocale, setLocale, t } from '@/common/i18n'
import { createHistory } from '@/common/utils/history'
import { useSettingsStore } from '@/features/settings/settings.store'
import { fixtureValue } from '../../../../fixtures/assertions'
import { button, change, click, key, mount, required } from '../../../../tests/helpers/reactDom'
import { useGlobalResourceTable } from '../registry.store'
import { ResourceRegistryPanel } from './ResourceRegistryPanel'

const registry = useGlobalResourceTable.getState
const settings = useSettingsStore.getState
const ore = 'item:mod:ore'
/**
 * Capture independent registry and unit settings before each panel test.
 * @returns A copy of the states restored during cleanup.
 */
const snapshot = () => {
  const { categories, overrides, entries } = registry()
  return structuredClone({ registry: { categories, overrides, entries }, units: settings().units })
}
const initial = snapshot()
const locale = getLocale()
let editor: ReturnType<typeof mount> | undefined

/**
 * Restore units before installing the registry that references them.
 * @param previous - Saved unit environment and registry.
 */
const restore = (previous: typeof initial) => {
  settings().setEnvironment(previous.units)
  registry().restore(previous.registry)
}

beforeEach(() => setLocale('en'))
afterEach(() => {
  editor?.unmount()
  editor = undefined
  restore(initial)
  setLocale(locale)
})

/** Mount the panel with the document transaction used by Apply.
 * @param onClose - Close callback for the standalone panel; omit to use the embedded settings view.
 * @returns The history controller for verifying undoable registry edits.
 */
function open(onClose?: () => void) {
  const history = createHistory({ capture: snapshot, restore })
  editor = mount(
    <DocumentEditProvider value={history.commit}>
      <ResourceRegistryPanel embedded={!onClose} onClose={onClose ?? (() => {})} />
    </DocumentEditProvider>,
  )
  return history
}

/**
 * Find a displayed label or heading by its exact text.
 * @param text - Visible text to look for.
 * @returns The matching element when present.
 */
const label = (text: string) =>
  Array.from(document.querySelectorAll('span, p, h4')).find(element => element.textContent === text)
/**
 * Find the row that contains the matching registry label.
 * @param input - Text used to identify the row.
 * @returns The parent element of the label.
 */
const row = (input: Element) => fixtureValue(input.parentElement ?? undefined)

/** Filter and choose a real combobox option.
 * @param container - Row containing the intended combobox.
 * @param option - Display text of the option to choose.
 */
function select(container: HTMLElement, option: string) {
  const input = fixtureValue(
    container.querySelector<HTMLInputElement>('[role="combobox"]') ?? undefined,
  )
  click(input)
  change(input, option)
  key(input, 'Enter')
  expect(input.value).toBe(option)
}

/**
 * Click a registry action by its visible text within the supplied container.
 * @param text - Button label to match.
 * @param scope - Container to search, defaulting to the document.
 */
const action = (text: string, scope: ParentNode = document) => {
  const actions = Array.from(scope.querySelectorAll('button'))
  click(fixtureValue(actions.find(action => action.textContent.trim() === text)))
}

/**
 * Construct the selector used for registry inputs with a known placeholder.
 * @param text - Exact placeholder text.
 * @returns A CSS input selector.
 */
const placeholder = (text: string) => `input[placeholder="${text}"]`
/**
 * Find the override row's asset input by its current value.
 * @param value - Asset ID displayed in the input.
 * @returns The matching asset input.
 */
const overrideAsset = (value: string) => {
  const fields = document.querySelectorAll<HTMLInputElement>(placeholder(t('editor.assetId')))
  return fixtureValue(Array.from(fields).find(input => input.value === value))
}

/**
 * Find the ID input for a draft category.
 * @returns The category ID field.
 */
const categoryId = () => required<HTMLInputElement>(placeholder('ID'))
/**
 * Find the alias editor for a resource entry.
 * @returns The resource alias input.
 */
const alias = () => required<HTMLInputElement>(placeholder(t('editor.noAlias')))
/**
 * Click Apply to commit the registry draft.
 * @returns {void} Clicks Apply in the mounted editor.
 */
const apply = () => click(button(t('editor.apply')))
/**
 * Click Reset to reload registry settings.
 * @returns {void} Clicks Reset in the mounted editor.
 */
const reset = () => click(button(t('settings.reset')))
/**
 * Open the resource overrides section.
 * @returns {void} Clicks the Overrides disclosure.
 */
const overrides = () => click(button(t('editor.overrides')))
/**
 * Open the used resources section.
 * @returns {void} Clicks the Used resources disclosure.
 */
const entries = () => click(button(t('editor.usedResources')))
/**
 * Read the current registry validation alert.
 * @returns Visible alert text.
 */
const alert = () => required('[role="alert"]').textContent
/**
 * Click the delete action within a registry row.
 * @param container - Row that contains the action.
 * @returns {void} Clicks the delete control for that row.
 */
const remove = (container: HTMLElement) => action(t('editor.delete'), container)
/**
 * Find the category row's plain text fields, excluding combobox and placeholder inputs.
 * @param id - Category label identifying the row.
 * @returns Plain text fields in render order.
 */
const categoryFields = (id: HTMLInputElement) =>
  row(id).querySelectorAll<HTMLInputElement>('input[type="text"]:not([placeholder]):not([role])')

it('applies a named category with its measurement basis and registers the unit', () => {
  const history = open()
  action(t('editor.addCategory'))
  const id = categoryId()
  const [name, unit] = categoryFields(id)
  change(fixtureValue(name), 'Process gas')
  change(fixtureValue(unit), 'canister')
  select(row(id), t('editor.perTick'))
  change(id, ' gas ')
  key(id, 'Enter')
  expect(label('gas')).toBeDefined()
  expect(registry().categories.gas).toBeUndefined()
  expect(history.canUndo()).toBe(false)
  apply()
  expect(registry().categories.gas).toMatchObject({
    id: 'gas',
    displayName: 'Process gas',
    base_unit: 'canister',
    preferred_time_base: 'rate_per_tick',
  })
  expect(settings().units.definitions).toContainEqual({ id: 'legacy:canister', symbol: 'canister' })
  expect(history.canUndo()).toBe(true)
})

it('rejects ambiguous and duplicate category IDs while keeping the field editable', () => {
  open()
  action(t('editor.addCategory'))
  const id = categoryId()
  change(id, 'gas:steam')
  key(id, 'Enter')
  expect(alert()).toContain('Invalid category identity')
  expect(id.value).toBe('gas:steam')
  change(id, 'heat')
  key(id, 'Enter')
  expect(alert()).toBe(t('editor.categoryExists'))
  expect(id.value).toBe('heat')
  expect(registry().categories).toEqual(initial.registry.categories)
  change(id, 'steam')
  key(id, 'Enter')
  expect(document.querySelector('[role="alert"]')).toBeNull()
  expect(label('steam')).toBeDefined()
})

it('retains an invalid category ID across tabs and commits its correction on blur', () => {
  const history = open()
  action(t('editor.addCategory'))
  const id = categoryId()
  change(fixtureValue(categoryFields(id)[1]), 'canister')
  act(() => id.focus())
  change(id, 'gas:steam')
  act(() => id.blur())
  expect(alert()).toContain('Invalid category identity')
  overrides()
  click(button(t('editor.categories')))
  const restored = categoryId()
  expect(restored.value).toBe('gas:steam')
  expect(fixtureValue(categoryFields(restored)[1]).value).toBe('canister')
  act(() => restored.focus())
  change(restored, 'steam')
  act(() => restored.blur())
  expect(label('steam')).toBeDefined()
  expect(document.querySelector('[role="alert"]')).toBeNull()
  expect(registry().categories.steam).toBeUndefined()
  expect(history.canUndo()).toBe(false)
  apply()
  expect(registry().categories.steam?.base_unit).toBe('canister')
})

it('keeps an unfinished category after Apply fails and clears it with Reset', () => {
  const history = open()
  action(t('editor.addCategory'))
  const id = categoryId()
  const unit = fixtureValue(categoryFields(id)[1])
  change(unit, 'unregistered-unit')
  apply()
  expect(alert()).toContain('Invalid category identity')
  expect(unit.value).toBe('unregistered-unit')
  expect(snapshot()).toEqual(initial)
  expect(history.canUndo()).toBe(false)
  reset()
  expect(document.querySelector(placeholder('ID'))).toBeNull()
  expect(document.querySelector('[role="alert"]')).toBeNull()
  expect(snapshot()).toEqual(initial)
})

it('removes built-in heat from the draft and applies the deletion as an undoable edit', () => {
  const history = open()
  remove(row(fixtureValue(label('heat'))))
  expect(label('heat')).toBeUndefined()
  expect(registry().categories.heat).toEqual(initial.registry.categories.heat)
  expect(history.canUndo()).toBe(false)
  apply()
  expect(registry().categories).not.toHaveProperty('heat')
  expect(history.canUndo()).toBe(true)
  act(() => history.undo())
  expect(registry().categories.heat).toEqual(initial.registry.categories.heat)
})

it('applies an override with a namespaced asset and resolves its new unit', () => {
  open()
  overrides()
  action(t('editor.addOverride'))
  const unit = required<HTMLInputElement>(placeholder(t('editor.noOverride')) + '[value=""]')
  const container = row(unit)
  select(container, 'fluid')
  const asset = fixtureValue(
    container.querySelector<HTMLInputElement>(placeholder(t('editor.assetId'))) ?? undefined,
  )
  change(unit, 'barrel')
  change(asset, ' mod:steam ')
  key(asset, 'Enter')
  expect(overrideAsset('mod:steam').value).toBe('mod:steam')
  expect(registry().overrides['fluid:mod:steam']).toBeUndefined()
  apply()
  expect(registry().overrides['fluid:mod:steam']).toEqual({ unit_override: 'barrel' })
  expect(registry().resolve('fluid:mod:steam').unit).toBe('barrel')
})

it('reports a duplicate override key and applies the corrected key', () => {
  registry().setOverride('energy:reserve', { unit_override: 'EU' })
  open()
  overrides()
  const asset = overrideAsset('reserve')
  change(asset, 'thermal_rf')
  key(asset, 'Enter')
  expect(alert()).toBe(t('editor.overrideExists'))
  expect(registry().overrides['energy:reserve']).toEqual({ unit_override: 'EU' })
  change(asset, 'generation')
  key(asset, 'Enter')
  expect(document.querySelector('[role="alert"]')).toBeNull()
  apply()
  expect(registry().overrides['energy:generation']).toEqual({ unit_override: 'EU' })
  expect(registry().overrides['energy:thermal_rf']).toEqual({ unit_override: 'RF' })
  expect(registry().overrides['energy:reserve']).toBeUndefined()
})

it('retains an incomplete override key and a cleared unit across tabs until Apply', () => {
  const history = open()
  overrides()
  const asset = overrideAsset('thermal_rf')
  const unitSelector = placeholder(t('editor.noOverride'))
  change(fixtureValue(row(asset).querySelector<HTMLInputElement>(unitSelector) ?? undefined), '')
  act(() => asset.focus())
  change(asset, '')
  act(() => asset.blur())
  entries()
  overrides()
  const pending = overrideAsset('')
  expect(row(pending).querySelector<HTMLInputElement>(unitSelector)?.value).toBe('')
  expect(registry().resolve('energy:thermal_rf').unit).toBe('RF')
  expect(history.canUndo()).toBe(false)
  act(() => pending.focus())
  change(pending, 'replacement')
  act(() => pending.blur())
  apply()
  expect(registry().overrides['energy:thermal_rf']).toBeUndefined()
  expect(registry().overrides['energy:replacement']).toBeDefined()
  expect(registry().resolve('energy:replacement').unit).toBe('EU')
})

it('restores a deleted override on Reset and applies a later deletion', () => {
  open()
  overrides()
  remove(row(overrideAsset('thermal_rf')))
  expect(
    document.querySelector(`${placeholder(t('editor.assetId'))}[value="thermal_rf"]`),
  ).toBeNull()
  expect(registry().resolve('energy:thermal_rf').unit).toBe('RF')
  reset()
  remove(row(overrideAsset('thermal_rf')))
  apply()
  expect(registry().overrides['energy:thermal_rf']).toBeUndefined()
  expect(registry().resolve('energy:thermal_rf').unit).toBe('EU')
})

it('resets an alias draft and applies a replacement to the existing resource', () => {
  registry().setEntry(ore, { displayName: 'Raw ore' })
  open()
  entries()
  change(alias(), 'Draft alias')
  expect(registry().entries[ore]?.displayName).toBe('Raw ore')
  reset()
  expect(alias().value).toBe('Raw ore')
  change(alias(), 'Washed ore')
  apply()
  expect(alias().value).toBe('Washed ore')
  expect(registry().entries[ore]).toEqual({ fullId: ore, displayName: 'Washed ore' })
})

it('shows the empty registry draft and removes its last resource only on Apply', () => {
  registry().ensureEntry(ore)
  open()
  entries()
  expect(label(t('editor.entryCount', { count: 1 }))).toBeDefined()
  remove(row(fixtureValue(label(ore))))
  expect(label(t('editor.registryEmpty'))).toBeDefined()
  expect(label(t('editor.entryCount', { count: 0 }))).toBeDefined()
  expect(registry().entries[ore]).toEqual({ fullId: ore })
  apply()
  expect(registry().entries).toEqual({})
})

it('displays the category identifier for an entry without a registered unit', () => {
  registry().setEntry('legacy:mod:ore', { displayName: 'Legacy ore' })
  open()
  entries()
  expect(label('legacy')).toBeDefined()
  expect(alias().value).toBe('Legacy ore')
})

it.each(['apply', 'cancel'] as const)('retains a cleared alias across tabs before %s', outcome => {
  registry().setEntry(ore, { displayName: 'Raw ore' })
  const close = vi.fn()
  const history = open(close)
  entries()
  change(alias(), '')
  overrides()
  expect(document.querySelector(placeholder(t('editor.noAlias')))).toBeNull()
  entries()
  expect(alias().value).toBe('')
  expect(registry().entries[ore]?.displayName).toBe('Raw ore')
  expect(history.canUndo()).toBe(false)

  if (outcome === 'cancel') {
    click(button(t('editor.cancel')))
    expect(close).toHaveBeenCalledOnce()
    expect(registry().entries[ore]?.displayName).toBe('Raw ore')
    expect(history.canUndo()).toBe(false)
  } else {
    apply()
    expect(registry().entries[ore]).toMatchObject({ fullId: ore })
    expect(registry().entries[ore]?.displayName).toBeUndefined()
    expect(close).not.toHaveBeenCalled()
    act(() => history.undo())
    expect(registry().entries[ore]?.displayName).toBe('Raw ore')
  }
})
