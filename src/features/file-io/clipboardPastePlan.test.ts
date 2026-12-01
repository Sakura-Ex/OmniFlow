import { fixtureValue } from '../../../fixtures/assertions'
import { assert, expect, it } from 'vitest'
import { endpointNode, splitterNode } from '../../../fixtures/graphNodes'
import type { Resource } from '@/common/types/resource'
import { UnitSystem } from '@/common/units/UnitSystem'
import { mergeResourceRegistries } from '@/features/resource-registry/resourceDependencies'
import { encodeCanvasDocument, readCanvasDocument } from './canvasDocument'
import { createBlankDocument } from './createBlankDocument'
import { createExampleDocument } from './exampleDocuments'
import { planClipboardPaste, resolveClipboardPaste } from './clipboardPastePlan'
import { clipboardResourceDependencies } from './clipboardDependencies'

/** Build real codec inputs without relying on the current application's stores.
 * @param port - Declared quantity and structured unit.
 * @returns A complete source document with one endpoint.
 */
function sourceDocument(port: Partial<Resource> = {}) {
  const source = structuredClone(createBlankDocument())
  source.ui.nodes = [
    {
      id: 'source',
      type: 'sourceNode',
      position: { x: 0, y: 0 },
      data: {
        mode: 'limit',
        ports: [
          {
            portId: 'ore',
            category: 'item',
            id: 'ore',
            amount: 7,
            time_base: 'rate_per_tick',
            unit: [{ baseUnitId: 'item', exponent: 1 }],
            ...port,
          },
        ],
      },
    },
  ]
  return source
}

it('keeps ordinary paste silent and adds only actual unit/prefix dependencies without confirmation', () => {
  const source = sourceDocument({ unit: [{ baseUnitId: 'bundle', exponent: 1 }] })
  source.environment.definitions = [
    ...source.environment.definitions,
    { id: 'cargo', symbol: 'cargo', scale: 2 },
    {
      id: 'bundle',
      symbol: 'bundle',
      derived: [{ baseUnitId: 'cargo', prefixId: 'pack', exponent: 1 }],
    },
    { id: 'unused', symbol: 'unused', scale: 100 },
  ]
  source.environment.prefixes = [
    ...source.environment.prefixes,
    { id: 'pack', symbol: 'p', scale: 4 },
    { id: 'unused', symbol: 'u', scale: 9 },
  ]
  const target = structuredClone(createBlankDocument())
  const saved = encodeCanvasDocument(source),
    before = structuredClone({ saved, target })
  const plan = planClipboardPaste(saved, target)
  expect(plan.requiresConfirmation).toBe(false)
  expect(plan.missingUnits.map(item => item.id)).toEqual(['cargo', 'bundle'])
  expect(plan.missingPrefixes.map(item => item.id)).toEqual(['pack'])
  const result = resolveClipboardPaste(plan)
  expect(result.addedUnits).toEqual(['cargo', 'bundle'])
  expect(result.addedPrefixes).toEqual(['pack'])
  expect(
    new UnitSystem(result.document.environment).toRate(
      7,
      [{ baseUnitId: 'bundle', exponent: 1 }],
      'rate_per_tick',
      1,
    ),
  ).toBe(1120)
  expect({ saved, target }).toEqual(before)
  expect(
    planClipboardPaste(
      encodeCanvasDocument(sourceDocument()),
      structuredClone(createBlankDocument()),
    ).requiresConfirmation,
  ).toBe(false)
})

it('does not prompt for valid unused source differences or import unrelated dictionary declarations', () => {
  const source = sourceDocument()
  source.environment.definitions = [
    ...source.environment.definitions.map(item =>
      item.id === 'EU' ? { ...item, scale: 19 } : item,
    ),
    { id: 'min', symbol: 'min', scale: 60, derived: [{ baseUnitId: 's', exponent: 1 }] },
  ]
  source.registry.categories.unused = {
    ...fixtureValue(source.registry.categories.item),
    id: 'unused',
    base_unit: 'EU',
  }
  source.registry.entries['unused:x'] = { fullId: 'unused:x', displayName: 'unused' }
  const plan = planClipboardPaste(
    encodeCanvasDocument(source),
    structuredClone(createBlankDocument()),
  )
  expect(plan.conflicts).toEqual([])
  expect(plan.requiresConfirmation).toBe(false)
  const result = resolveClipboardPaste(plan)
  expect(result.addedUnits).toEqual([])
  expect(result.document.registry.categories.unused).toBeUndefined()
  expect(result.document.registry.entries['unused:x']).toBeUndefined()
})

it('rejects a current choice for a missing derived dependency and leaves the plan reusable', () => {
  const source = sourceDocument({ unit: [{ baseUnitId: 'bundle', exponent: 1 }] })
  source.environment.definitions = [
    ...source.environment.definitions,
    { id: 'cargo', symbol: 'cargo', scale: 2 },
    { id: 'bundle', symbol: 'bundle', derived: [{ baseUnitId: 'cargo', exponent: 1 }] },
  ]
  const plan = planClipboardPaste(encodeCanvasDocument(source), createBlankDocument())
  expect(plan.conflicts).toEqual([])
  expect(plan.missingUnits.map(item => item.id)).toEqual(['cargo', 'bundle'])
  const before = structuredClone(plan)

  expect(() => resolveClipboardPaste(plan, { units: { cargo: 'current' } })).toThrow(
    /^Unknown unit: cargo$/,
  )
  expect(plan).toEqual(before)
  expect(resolveClipboardPaste(plan).addedUnits).toEqual(['cargo', 'bundle'])
})

it('requires only TPS acceptance, keeps quantities/time inputs, and resolves ticks at the target TPS', () => {
  const source = sourceDocument(),
    target = structuredClone(createBlankDocument())
  target.environment = { ...target.environment, ticksPerSecond: 40 }
  const plan = planClipboardPaste(encodeCanvasDocument(source), target)
  expect(plan.requiresConfirmation).toBe(true)
  expect(plan.conflicts).toEqual([])
  expect(plan.tpsChange).toEqual({ source: 20, target: 40 })
  expect(() => resolveClipboardPaste(plan)).toThrow('TPS')
  const result = resolveClipboardPaste(plan, { acceptTargetTps: true })
  const [port] = endpointNode(result.document.ui.nodes[0]).data.ports
  assert.isDefined(port)
  expect(port).toMatchObject({ amount: 7, time_base: 'rate_per_tick' })
  expect(result.document.environment.definitions.find(item => item.id === 'tick')?.scale).toBe(
    1 / 40,
  )
  expect(
    new UnitSystem(result.document.environment).toRate(
      port.amount,
      fixtureValue(port.unit),
      'rate_per_tick',
      1,
    ),
  ).toBe(280)
  expect(result.replacedUnits).toEqual([])
})

it.each(['current', 'source', 'rename'] as const)(
  'honors %s unit choice and persists isolated derived dependencies',
  choice => {
    const source = sourceDocument({ unit: [{ baseUnitId: 'bundle', exponent: 1 }] })
    source.environment.definitions = [
      ...source.environment.definitions,
      { id: 'cargo', symbol: 'cargo', scale: 2 },
      { id: 'bundle', symbol: 'bundle', derived: [{ baseUnitId: 'cargo', exponent: 1 }] },
    ]
    const target = structuredClone(createBlankDocument())
    target.environment = {
      ...source.environment,
      definitions: source.environment.definitions.map(item =>
        item.id === 'cargo' ? { ...item, scale: 5 } : item,
      ),
    }
    target.environment.definitions = [
      ...target.environment.definitions,
      { id: 'existing', symbol: 'existing', derived: [{ baseUnitId: 'cargo', exponent: 1 }] },
    ]
    const plan = planClipboardPaste(encodeCanvasDocument(source), target)
    expect(plan.conflicts.map(item => [item.kind, item.id])).toEqual([['unit', 'cargo']])
    expect(() => resolveClipboardPaste(plan)).toThrow('cargo')
    const result = resolveClipboardPaste(plan, { units: { cargo: choice } })
    const receiverUnitIds = plan.target.environment.definitions.map(item => item.id)
    expect(result.document.environment.definitions.map(item => item.id)).toEqual(
      choice === 'rename'
        ? [...receiverUnitIds, 'cargo:clipboard', 'bundle:clipboard']
        : receiverUnitIds,
    )
    const reopened = readCanvasDocument(
      JSON.parse(JSON.stringify(encodeCanvasDocument(result.document))),
    ).document
    const port = endpointNode(reopened.ui.nodes[0]).data.ports[0]
    assert.isDefined(port)
    expect(port.amount).toBe(7)
    expect(
      new UnitSystem(reopened.environment).toRate(7, fixtureValue(port.unit), 'rate_per_sec', 1),
    ).toBe(choice === 'current' ? 35 : 14)
    expect(result.replacedUnits).toEqual(choice === 'source' ? ['cargo'] : [])
    expect(
      new UnitSystem(reopened.environment).toRate(
        1,
        [{ baseUnitId: 'existing', exponent: 1 }],
        'rate_per_sec',
        1,
      ),
    ).toBe(choice === 'source' ? 2 : 5)
    if (choice === 'rename') {
      expect(result.addedUnits).toEqual(['cargo:clipboard', 'bundle:clipboard'])
      expect(port.unit).toEqual([{ baseUnitId: result.unitIds.bundle, exponent: 1 }])
      expect(
        new UnitSystem(reopened.environment).toRate(
          1,
          [{ baseUnitId: 'bundle', exponent: 1 }],
          'rate_per_sec',
          1,
        ),
      ).toBe(5)
    }
  },
)

it.each(['current', 'source', 'rename'] as const)(
  'honors %s prefix choice including derived-unit isolation',
  choice => {
    const source = sourceDocument({
      unit: [{ baseUnitId: 'mass', exponent: 1 }],
      displayUnit: [
        { baseUnitId: 'g', prefixId: 'k', exponent: 1 },
        { baseUnitId: 's', exponent: -1 },
      ],
    })
    source.environment.definitions = [
      ...source.environment.definitions,
      { id: 'mass', symbol: 'mass', derived: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }] },
    ]
    const target = structuredClone(createBlankDocument())
    target.environment = {
      ...source.environment,
      prefixes: source.environment.prefixes.map(item =>
        item.id === 'k' ? { ...item, scale: 2048 } : item,
      ),
    }
    const plan = planClipboardPaste(encodeCanvasDocument(source), target)
    const result = resolveClipboardPaste(plan, { prefixes: { k: choice } })
    const receiverPrefixIds = plan.target.environment.prefixes.map(item => item.id)
    const receiverUnitIds = plan.target.environment.definitions.map(item => item.id)
    expect(result.document.environment.prefixes.map(item => item.id)).toEqual(
      choice === 'rename' ? [...receiverPrefixIds, 'k:clipboard'] : receiverPrefixIds,
    )
    expect(result.document.environment.definitions.map(item => item.id)).toEqual(
      choice === 'rename' ? [...receiverUnitIds, 'mass:clipboard'] : receiverUnitIds,
    )
    const reopened = readCanvasDocument(encodeCanvasDocument(result.document)).document
    const port = endpointNode(reopened.ui.nodes[0]).data.ports[0]
    assert.isDefined(port)
    expect(
      new UnitSystem(reopened.environment).toRate(
        port.amount,
        fixtureValue(port.unit),
        'rate_per_sec',
        1,
      ),
    ).toBe(7 * (choice === 'current' ? 2048 : 1000))
    expect(result.replacedPrefixes).toEqual(choice === 'source' ? ['k'] : [])
    if (choice === 'rename') {
      expect(result.addedPrefixes).toEqual(['k:clipboard'])
      expect(result.addedUnits).toEqual(['mass:clipboard'])
      expect(port.displayUnit?.[0]?.prefixId).toBe('k:clipboard')
    }
  },
)

it('keeps receiver dictionary presentation without dropping source structured units or changing shared merge rules', () => {
  const source = sourceDocument({ unit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }] })
  source.registry.entries['item:ore'] = { fullId: 'item:ore', displayName: 'Source ore' }
  source.registry.overrides['item:ore'] = { unit_override: 'kg' }
  const target = structuredClone(createBlankDocument())
  target.registry.categories.item = {
    ...fixtureValue(target.registry.categories.item),
    base_unit: 'mB',
    displayName: 'Target category',
  }
  target.registry.overrides['item:ore'] = { unit_override: 'EU' }
  target.registry.entries['item:ore'] = { fullId: 'item:ore', displayName: 'Target ore' }
  target.registry.entries['item:existing'] = { fullId: 'item:existing', displayName: 'Existing' }
  expect(() => mergeResourceRegistries(target.registry, source.registry)).toThrow()
  const plan = planClipboardPaste(encodeCanvasDocument(source), target)
  expect(plan.requiresConfirmation).toBe(false)
  const result = resolveClipboardPaste(plan)
  expect(result.document.registry).toEqual(target.registry)
  expect(endpointNode(result.document.ui.nodes[0]).data.ports[0]?.unit).toEqual([
    { baseUnitId: 'g', prefixId: 'k', exponent: 1 },
  ])
})

it('persists renamed fixed utility units in overrides through the actual codec and repeated normalization', () => {
  const source = createExampleDocument('simple'),
    target = structuredClone(createBlankDocument())
  target.environment.definitions = target.environment.definitions.map(item =>
    item.id === 'EU' ? { ...item, scale: 8 } : item,
  )
  const plan = planClipboardPaste(encodeCanvasDocument(source), target)
  const result = resolveClipboardPaste(plan, { units: { EU: 'rename' } })
  let saved = encodeCanvasDocument(result.document)
  for (let round = 0; round < 2; round++) {
    const reopened = readCanvasDocument(JSON.parse(JSON.stringify(saved))).document
    const recipe = reopened.domain.recipes['node-2']
    assert.isDefined(recipe)
    expect(recipe.recipe_type_utility_overrides?.['utility-gt_energy']?.unit).toEqual([
      { baseUnitId: result.unitIds.EU, exponent: 1 },
    ])
    expect(
      recipe.base_utility_inputs.find(port => port._uid === 'utility-gt_energy')?.unit,
    ).toEqual([{ baseUnitId: result.unitIds.EU, exponent: 1 }])
    expect(recipe.recipe_type_parameters).toEqual(
      source.domain.recipes['node-2']?.recipe_type_parameters,
    )
    expect(recipe.base_duration_seconds).toBe(
      source.domain.recipes['node-2']?.base_duration_seconds,
    )
    saved = encodeCanvasDocument(reopened)
  }
})

it('keeps incomplete networks and existing repair diagnostics editable without compilation or solving', () => {
  const source = sourceDocument()
  source.ui.edges = [
    {
      id: 'unresolved',
      source: 'source',
      target: 'missing',
      data: { portIssue: 'missing target' },
    },
  ]
  const result = resolveClipboardPaste(
    planClipboardPaste(encodeCanvasDocument(source), structuredClone(createBlankDocument())),
  )
  expect(result.document.ui.edges).toEqual(source.ui.edges)
})

it('binds a detached recipe node to the remapped authoritative recipe', () => {
  const source = createExampleDocument('simple')
  const plan = planClipboardPaste(encodeCanvasDocument(source), createBlankDocument())
  const node = plan.document.ui.nodes.find(node => node.type === 'recipeNode')
  assert.isDefined(node)
  const original = node.data
  const changed = {
    ...original,
    machine_name: 'Authoritative recipe',
    recipe_type_utility_overrides: undefined,
  }
  plan.document.domain.recipes[node.id] = changed

  const { document } = resolveClipboardPaste(plan)
  const recipe = document.domain.recipes[node.id]
  assert.isDefined(recipe)
  expect(document.ui.nodes.find(item => item.id === node.id)?.data).toBe(recipe)
  expect(recipe.machine_name).toBe(changed.machine_name)
  expect(recipe.recipe_type_utility_overrides).toEqual({})
  expect(recipe).not.toBe(changed)
  expect(recipe.inputs).toEqual(recipe.base_inputs)
  expect(recipe.inputs).not.toBe(recipe.base_inputs)
  expect(node.data).toBe(original)
  expect(plan.document.domain.recipes[node.id]).toBe(changed)
})

it('rejects a plan whose recipe node has only an inherited recipe key', () => {
  const source = createExampleDocument('simple')
  const plan = planClipboardPaste(encodeCanvasDocument(source), createBlankDocument())
  const node = plan.document.ui.nodes.find(node => node.type === 'recipeNode')
  assert.isDefined(node)
  node.id = 'constructor'

  expect(() => resolveClipboardPaste(plan)).toThrow(/^Missing recipe: constructor$/)
})

it('avoids rename collisions and does not add source dependencies cut off by a current-definition choice', () => {
  const source = sourceDocument({ unit: [{ baseUnitId: 'cargo', exponent: 1 }] })
  source.environment.definitions = [
    ...source.environment.definitions,
    { id: 'cargo', symbol: 'cargo', derived: [{ baseUnitId: 'private', exponent: 1 }] },
    { id: 'private', symbol: 'private' },
  ]
  const target = structuredClone(createBlankDocument())
  target.environment.definitions = [
    ...target.environment.definitions,
    { id: 'cargo', symbol: 'cargo' },
    { id: 'cargo:clipboard', symbol: 'existing' },
  ]
  const plan = planClipboardPaste(encodeCanvasDocument(source), target)
  expect(resolveClipboardPaste(plan, { units: { cargo: 'current' } }).addedUnits).toEqual([])
  const result = resolveClipboardPaste(plan, { units: { cargo: 'rename' } })
  expect(result.unitIds.cargo).toBe('cargo:clipboard:2')
  expect(result.addedUnits).toEqual(['cargo:clipboard:2', 'private'])
})

it('rejects real DTO/definition errors and cyclic author choices without mutating either input', () => {
  const source = sourceDocument({ unit: [{ baseUnitId: 'a', exponent: 1 }] })
  source.environment.definitions = [
    ...source.environment.definitions,
    { id: 'a', symbol: 'a', derived: [{ baseUnitId: 'b', exponent: 1 }] },
    { id: 'b', symbol: 'b' },
  ]
  const target = structuredClone(createBlankDocument())
  target.environment.definitions = [
    ...target.environment.definitions,
    { id: 'a', symbol: 'a' },
    { id: 'b', symbol: 'b', derived: [{ baseUnitId: 'a', exponent: 1 }] },
  ]
  const saved = encodeCanvasDocument(source),
    before = structuredClone({ saved, target })
  expect(() => planClipboardPaste({ ...saved, version: 8 }, target)).toThrow()
  expect(() =>
    planClipboardPaste(
      {
        ...saved,
        environment: {
          ...saved.environment,
          prefixes: [...saved.environment.prefixes, ...saved.environment.prefixes],
        },
      },
      target,
    ),
  ).toThrow('Duplicate')
  const plan = planClipboardPaste(saved, target)
  expect(() => resolveClipboardPaste(plan, { units: { a: 'source', b: 'current' } })).toThrow(
    'Cyclic',
  )
  expect({ saved, target }).toEqual(before)
})

it('persists prefix isolation on fixed utility overrides rather than only expanded recipe ports', () => {
  const source = createExampleDocument('simple'),
    target = structuredClone(createBlankDocument())
  const recipe = source.domain.recipes['node-2']
  assert.isDefined(recipe)
  recipe.recipe_type_utility_overrides = {
    ...recipe.recipe_type_utility_overrides,
    'utility-gt_energy': {
      ...recipe.recipe_type_utility_overrides?.['utility-gt_energy'],
      unit: [{ baseUnitId: 'EU', prefixId: 'k', exponent: 1 }],
    },
  }
  target.environment.prefixes = target.environment.prefixes.map(item =>
    item.id === 'k' ? { ...item, scale: 2048 } : item,
  )
  const result = resolveClipboardPaste(planClipboardPaste(encodeCanvasDocument(source), target), {
    prefixes: { k: 'rename' },
  })
  const reopened = readCanvasDocument(encodeCanvasDocument(result.document)).document
  expect(result.addedPrefixes).toEqual(['k:clipboard'])
  expect(
    reopened.domain.recipes['node-2']?.recipe_type_utility_overrides?.['utility-gt_energy']?.unit,
  ).toEqual([{ baseUnitId: 'EU', prefixId: 'k:clipboard', exponent: 1 }])
})

it('imports new dictionary declarations while retaining existing receiver presentation and source quantities', () => {
  const source = sourceDocument(),
    target = structuredClone(createBlankDocument())
  source.registry.categories.bulk = {
    ...fixtureValue(source.registry.categories.item),
    id: 'bulk',
    base_unit: 'kg',
    displayName: 'Bulk',
  }
  source.registry.overrides['bulk:ore'] = { unit_override: 'kg' }
  source.registry.overrides['bulk:dust'] = {}
  source.registry.entries['bulk:ore'] = { fullId: 'bulk:ore', displayName: 'Ore cargo' }
  endpointNode(source.ui.nodes[0]).data.ports.push(
    ...['ore', 'dust'].map(id => ({
      portId: id + '-bulk',
      category: 'bulk',
      id,
      amount: 3,
      unit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }],
    })),
  )
  target.registry.categories.item = {
    ...fixtureValue(target.registry.categories.item),
    base_unit: 'mB',
    displayName: 'Receiver',
  }
  const plan = planClipboardPaste(encodeCanvasDocument(source), target)
  expect(plan.requiresConfirmation).toBe(false)
  const result = resolveClipboardPaste(plan)
  const reopened = readCanvasDocument(encodeCanvasDocument(result.document)).document
  expect(reopened.registry.categories.item).toEqual(target.registry.categories.item)
  expect(reopened.registry.categories.bulk).toEqual(source.registry.categories.bulk)
  expect(reopened.registry.overrides['bulk:ore']).toEqual({ unit_override: 'kg' })
  expect(reopened.registry.overrides['bulk:dust']).toEqual({})
  expect(reopened.registry.entries['bulk:ore']?.displayName).toBe('Ore cargo')
  expect(
    endpointNode(reopened.ui.nodes[0])
      .data.ports.slice(1)
      .map(port => ({ amount: port.amount, unit: port.unit })),
  ).toEqual([
    { amount: 3, unit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }] },
    { amount: 3, unit: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }] },
  ])
})

it('retains ordinary GT overrides and custom occupied utilities through copy dependency selection and paste', () => {
  const source = createExampleDocument('simple')
  const recipe = source.domain.recipes['node-2']
  assert.isDefined(recipe)
  recipe.recipe_type_utility_overrides = {
    ...recipe.recipe_type_utility_overrides,
    'utility-gt_energy': { amount: 0 },
  }
  recipe.base_utility_inputs = [
    ...fixtureValue(recipe.base_utility_inputs),
    {
      portId: 'tool',
      category: 'item',
      id: 'tool',
      amount: 2,
      unit: [{ baseUnitId: 'item', exponent: 1 }],
      consumable: false,
      is_utility: true,
    },
  ]
  source.registry.entries['item:tool'] = { fullId: 'item:tool', displayName: 'Reusable tool' }
  source.registry.entries['item:unrelated'] = { fullId: 'item:unrelated', displayName: 'Unused' }
  const copied = clipboardResourceDependencies(source.ui.nodes, source.environment, source.registry)
  expect(copied.entries['item:tool']?.displayName).toBe('Reusable tool')
  expect(copied.entries['item:unrelated']).toBeUndefined()
  const plan = planClipboardPaste(
    encodeCanvasDocument(source),
    structuredClone(createBlankDocument()),
  )
  expect(plan.requiresConfirmation).toBe(false)
  const result = resolveClipboardPaste(plan)
  const reopened = readCanvasDocument(encodeCanvasDocument(result.document)).document
  expect(result.replacedUnits).toEqual([])
  expect(result.unitIds).toEqual({})
  expect(
    reopened.domain.recipes['node-2']?.recipe_type_utility_overrides?.['utility-gt_energy'],
  ).toEqual({ amount: 0 })
  expect(
    reopened.domain.recipes['node-2']?.base_utility_inputs.find(port => port.id === 'tool'),
  ).toMatchObject({ amount: 2, consumable: false, unit: [{ baseUnitId: 'item', exponent: 1 }] })
})

it('isolates splitter derived and prefix units while preserving capacity, allocation and port identities', () => {
  const source = structuredClone(createBlankDocument()),
    target = structuredClone(createBlankDocument())
  source.environment.definitions = [
    ...source.environment.definitions,
    { id: 'mass', symbol: 'mass', derived: [{ baseUnitId: 'g', prefixId: 'k', exponent: 1 }] },
  ]
  const unit = [{ baseUnitId: 'mass', exponent: 1 }]
  const displayUnit = [
    { baseUnitId: 'g', prefixId: 'k', exponent: 1 },
    { baseUnitId: 's', exponent: -1 },
  ]
  source.ui.nodes = [
    {
      id: 'splitter',
      type: 'splitterNode',
      position: { x: 0, y: 0 },
      data: {
        capacity: 15,
        input: { portId: 'in', category: 'item', id: 'ore', amount: 7, unit, displayUnit },
        outputs: [
          { portId: 'a', category: 'item', id: 'ore', amount: 3, unit, displayUnit, ratio: 0.4 },
          { portId: 'b', category: 'item', id: 'ore', amount: 4, unit, displayUnit, ratio: 0.6 },
        ],
      },
    },
  ]
  target.environment = {
    ...source.environment,
    prefixes: source.environment.prefixes.map(prefix =>
      prefix.id === 'k' ? { ...prefix, scale: 2048 } : prefix,
    ),
  }
  const result = resolveClipboardPaste(planClipboardPaste(encodeCanvasDocument(source), target), {
    prefixes: { k: 'rename' },
  })
  const data = splitterNode(
    readCanvasDocument(encodeCanvasDocument(result.document)).document.ui.nodes[0],
  ).data
  expect(result.addedUnits).toEqual(['mass:clipboard'])
  expect(result.addedPrefixes).toEqual(['k:clipboard'])
  expect(data.capacity).toBe(15)
  expect(data.outputs.map(port => port.ratio)).toEqual([0.4, 0.6])
  const ports = [data.input, ...data.outputs]
  expect(ports.map(port => [port.portId, port.amount])).toEqual([
    ['in', 7],
    ['a', 3],
    ['b', 4],
  ])
  expect(
    ports.every(
      port =>
        port.unit?.[0]?.baseUnitId === 'mass:clipboard' &&
        port.displayUnit?.[0]?.prefixId === 'k:clipboard',
    ),
  ).toBe(true)
  expect(
    new UnitSystem(result.document.environment).toRate(
      7,
      fixtureValue(data.input.unit),
      'rate_per_sec',
      1,
    ),
  ).toBe(7000)
})

it.each(['unit', 'prefix'] as const)(
  'rejects an unresolved registry %s dependency at its dependency owner',
  missing => {
    const source = sourceDocument()
    source.registry.categories.item = {
      ...fixtureValue(source.registry.categories.item),
      base_unit: 'kg',
    }
    if (missing === 'unit')
      source.environment.definitions = source.environment.definitions.filter(
        unit => unit.id !== 'g',
      )
    else
      source.environment.prefixes = source.environment.prefixes.filter(prefix => prefix.id !== 'k')
    const saved = encodeCanvasDocument(source)
    // Explicit item ports remain valid; this failure belongs to the captured dictionary's actual default dependency.
    expect(readCanvasDocument(saved).document.ui.nodes).toHaveLength(1)
    expect(() => planClipboardPaste(saved, structuredClone(createBlankDocument()))).toThrow(
      missing === 'unit' ? 'Unknown unit: g' : 'Unknown prefix: k',
    )
  },
)
