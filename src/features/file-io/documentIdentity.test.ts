import { assert, expect, it } from 'vitest'
import { NetworkConfigurationSchema } from '@/common/schemas/network.schema'
import { createExampleDocument } from './exampleDocuments'
import { encodeCanvasDocument, readCanvasDocument, validateCanvasDocument } from './canvasDocument'
import { planClipboardPaste } from './clipboardPastePlan'
import { NodeGroupSchema } from '@/features/canvas/nodeGroups'

const reservedError = 'Unsupported identity: __proto__'

it.each(['recipeNode', 'sourceNode', 'targetNode'] as const)(
  'rejects reserved %s identities at file, clipboard, expanded and export boundaries',
  type => {
    const document = createExampleDocument('simple')
    const saved = encodeCanvasDocument(document)
    const persistedNode = saved.ui.nodes.find(node => node.type === type)
    const expandedNode = document.ui.nodes.find(node => node.type === type)
    assert.isDefined(persistedNode)
    assert.isDefined(expandedNode)
    persistedNode.id = '__proto__'
    expandedNode.id = '__proto__'
    expect(() => readCanvasDocument(saved)).toThrow(reservedError)
    expect(() => planClipboardPaste(saved, document)).toThrow(reservedError)
    expect(() => validateCanvasDocument(document)).toThrow(reservedError)
    expect(() => encodeCanvasDocument(document)).toThrow(reservedError)
  },
)

it.each(['recipes', 'definitions', 'machines'] as const)(
  'rejects a reserved %s dictionary key before schema parsing can discard it',
  field => {
    const document = createExampleDocument('simple')
    const saved = encodeCanvasDocument(document)
    if (field === 'machines') {
      saved.networkConfiguration.machines = {
        ['__proto__']: { installed: 3, operatingUpper: null },
      }
    } else if (field === 'recipes') {
      const [recipe] = Object.values(saved.domain.recipes)
      assert.isDefined(recipe)
      saved.domain.recipes = { ...saved.domain.recipes, ['__proto__']: recipe }
    } else {
      const [definition] = Object.values(saved.domain.definitions)
      assert.isDefined(definition)
      saved.domain.definitions = { ...saved.domain.definitions, ['__proto__']: definition }
    }
    // The reserved key must really be an enumerable own JSON property, not a
    // JavaScript object-literal prototype declaration lost before the parser runs.
    const raw: unknown = JSON.parse(JSON.stringify(saved))
    expect(() => readCanvasDocument(raw)).toThrow(reservedError)
    expect(() => planClipboardPaste(raw, document)).toThrow(reservedError)
  },
)

it('rejects a reserved recipe key in the expanded input before record parsing', () => {
  const document = createExampleDocument('simple')
  const [recipe] = Object.values(document.domain.recipes)
  assert.isDefined(recipe)
  document.domain.recipes = { ...document.domain.recipes, ['__proto__']: recipe }
  expect(() => validateCanvasDocument(document)).toThrow(reservedError)
})

it.each(['__proto__', ' __proto__ '])(
  'rejects the reserved machine identity %j without normalizing it into a lost key',
  id => {
    expect(() =>
      NetworkConfigurationSchema.parse({
        version: 1,
        ports: {},
        machines: { [id]: { installed: 3, operatingUpper: null } },
      }),
    ).toThrow(reservedError)
  },
)

it.each([null, undefined, 42, 'invalid', []])(
  'retains record validation for malformed machine policies: %j',
  machines => {
    expect(NetworkConfigurationSchema.safeParse({ version: 1, ports: {}, machines }).success).toBe(
      false,
    )
  },
)

it('rejects reserved node references in groups, parents, edges and port policies', () => {
  expect(() =>
    NodeGroupSchema.parse({ id: 'group', name: 'Group', nodeIds: ['__proto__'] }),
  ).toThrow(reservedError)
  const document = createExampleDocument('simple')
  const [node] = document.ui.nodes
  const [edge] = document.ui.edges
  assert.isDefined(node)
  assert.isDefined(edge)
  const withLegacyParent = {
    ...document,
    ui: {
      ...document.ui,
      nodes: document.ui.nodes.map(item =>
        item === node ? { ...item, parentNode: '__proto__' } : item,
      ),
    },
  }
  expect(() => validateCanvasDocument(withLegacyParent)).toThrow(reservedError)
  expect(() => readCanvasDocument(encodeCanvasDocument(withLegacyParent))).toThrow(reservedError)
  edge.target = '__proto__'
  expect(() => validateCanvasDocument(document)).toThrow(reservedError)
  expect(() => readCanvasDocument(encodeCanvasDocument(document))).toThrow(reservedError)
  expect(() =>
    NetworkConfigurationSchema.parse({
      version: 1,
      machines: {},
      ports: {
        '["__proto__","port"]': {
          scopeId: 'document',
          busId: 'default',
          semantics: { kind: 'flow' },
        },
      },
    }),
  ).toThrow('supported node identity')
})

it('preserves user-visible names that happen to match the reserved identity', () => {
  const document = createExampleDocument('simple')
  const [recipe] = Object.values(document.domain.recipes)
  assert.isDefined(recipe)
  recipe.machine_name = '__proto__'
  const restored = readCanvasDocument(encodeCanvasDocument(document)).document
  expect(Object.values(restored.domain.recipes).map(value => value.machine_name)).toEqual([
    '__proto__',
  ])
})

it('retains typed edge repair warnings through a persisted round trip', () => {
  const document = createExampleDocument('simple')
  const [edge] = document.ui.edges
  assert.isDefined(edge)
  edge.data = { portIssue: 'missing input' }
  const restored = readCanvasDocument(encodeCanvasDocument(document))
  expect(restored.warnings).toEqual([`连线 ${edge.id} 待修复：missing input`])
  expect(restored.document.ui.edges.find(value => value.id === edge.id)?.data).toEqual(edge.data)
})
