import { fixtureValue } from '../../../fixtures/assertions'
import { expect, it } from 'vitest'
import { DEFAULT_UNIT_SNAPSHOT } from '@/common/units/defaults'
import {
  DEFAULT_RESOURCE_CATEGORIES,
  DEFAULT_OVERRIDES,
} from '@/features/resource-registry/registry.defaults'
import { encodeCanvasDocument, readCanvasDocument } from './canvasDocument'
import { createBlankDocument } from './createBlankDocument'
import { captureDocument } from './captureDocument'

it('creates validated empty inputs with default units and resource definitions without changing current stores', () => {
  const current = captureDocument(),
    document = createBlankDocument()
  expect(document.ui).toMatchObject({ nodes: [], edges: [], groups: [] })
  expect(document.ui.nodeDisplayMode).toBeUndefined()
  expect(document.domain.recipes).toEqual({})
  expect(document.networkConfiguration).toEqual({ version: 1, ports: {}, machines: {} })
  expect(document.environment.ticksPerSecond).toBe(DEFAULT_UNIT_SNAPSHOT.ticksPerSecond)
  expect(document.registry).toEqual({
    categories: Object.fromEntries(
      DEFAULT_RESOURCE_CATEGORIES.map(category => [category.id, category]),
    ),
    overrides: DEFAULT_OVERRIDES,
    entries: {},
  })
  expect(readCanvasDocument(encodeCanvasDocument(document)).document).toEqual(document)
  expect(captureDocument()).toEqual(current)
})

it('does not share mutable environment, registry or empty collections between new documents and shipped defaults', () => {
  const defaults = structuredClone({
    units: DEFAULT_UNIT_SNAPSHOT,
    categories: DEFAULT_RESOURCE_CATEGORIES,
    overrides: DEFAULT_OVERRIDES,
  })
  const first = createBlankDocument(),
    second = createBlankDocument(),
    expected = structuredClone(second)
  expect(first.environment).not.toBe(second.environment)
  expect(first.environment.definitions[0]).not.toBe(second.environment.definitions[0])
  first.environment = structuredClone(first.environment)
  first.environment.ticksPerSecond = 60
  fixtureValue(first.environment.definitions[0]).symbol = 'changed'
  fixtureValue(first.registry.categories.item).displayName = 'Changed'
  fixtureValue(first.registry.overrides['energy:thermal_rf']).unit_override = 'changed'
  first.ui.groups.push({ id: 'g', name: 'Changed', nodeIds: [] })
  first.networkConfiguration.machines.r = { installed: 3, operatingUpper: 2 }
  expect(second).toEqual(expected)
  expect({
    units: DEFAULT_UNIT_SNAPSHOT,
    categories: DEFAULT_RESOURCE_CATEGORIES,
    overrides: DEFAULT_OVERRIDES,
  }).toEqual(defaults)
})
