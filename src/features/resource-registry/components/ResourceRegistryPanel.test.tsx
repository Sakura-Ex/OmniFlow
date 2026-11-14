// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it } from 'vitest'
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
const snapshot = () => {
  const { categories, overrides, entries } = registry()
  return structuredClone({ registry: { categories, overrides, entries }, units: settings().units })
}
const initial = snapshot()
const locale = getLocale()
let editor: ReturnType<typeof mount> | undefined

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

/** Mount the embedded panel with the document transaction used by Apply.
 * @returns The history controller for verifying undoable registry edits.
 */
function open() {
  const history = createHistory({ capture: snapshot, restore })
  editor = mount(
    <DocumentEditProvider value={history.commit}>
      <ResourceRegistryPanel embedded onClose={() => {}} />
    </DocumentEditProvider>,
  )
  return history
}

const label = (text: string) =>
  Array.from(document.querySelectorAll('span, p, h4')).find(element => element.textContent === text)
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

const action = (text: string, scope: ParentNode = document) => {
  const actions = Array.from(scope.querySelectorAll('button'))
  click(fixtureValue(actions.find(action => action.textContent?.trim() === text)))
}

const placeholder = (text: string) => `input[placeholder="${text}"]`
const overrideAsset = (value: string) => {
  const fields = document.querySelectorAll<HTMLInputElement>(placeholder(t('editor.assetId')))
  return fixtureValue(Array.from(fields).find(input => input.value === value))
}

const categoryId = () => required<HTMLInputElement>(placeholder('ID'))
const alias = () => required<HTMLInputElement>(placeholder(t('editor.noAlias')))
const apply = () => click(button(t('editor.apply')))
const reset = () => click(button(t('settings.reset')))
const overrides = () => click(button(t('editor.overrides')))
const entries = () => click(button(t('editor.usedResources')))
const alert = () => required('[role="alert"]').textContent
const remove = (container: HTMLElement) => action(t('editor.delete'), container)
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
