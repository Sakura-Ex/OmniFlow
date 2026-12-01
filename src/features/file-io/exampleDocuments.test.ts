import { fixtureValue } from '../../../fixtures/assertions'
import { describe, expect, it, vi } from 'vitest'
import {
  initialConfiguration,
  initialEdges,
  initialEnvironment,
  initialNodes,
} from '@/features/canvas/canvas.initialState'
import { compileNetwork } from '@/features/calculation/networkCompiler'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { encodeCanvasDocument, readCanvasDocument } from './canvasDocument'
import { createExampleDocument, EXAMPLE_DOCUMENTS } from './exampleDocuments'

describe('built-in example documents', () => {
  it.each(EXAMPLE_DOCUMENTS)('constructs $id without reading current document stores', ({ id }) => {
    const spies = [useSettingsStore, useGlobalResourceTable, useRecipeStore].map(store =>
      vi.spyOn(store, 'getState').mockImplementation(() => {
        throw new Error('Example construction must not read current state')
      }),
    )
    try {
      const document = createExampleDocument(id)
      const model = compileNetwork({
        nodes: document.ui.nodes,
        edges: document.ui.edges,
        recipes: document.domain.recipes,
        environment: document.environment,
        configuration: document.networkConfiguration,
        requestId: id,
        documentRevision: 0,
      })
      expect(model.request.variables.length).toBeGreaterThan(0)
      expect(Object.keys(document.domain.recipes)).toHaveLength(id === 'starter' ? 3 : 1)
      expect(document.ui.nodes).toHaveLength(id === 'starter' ? 8 : 3)
      expect(document.ui.edges).toHaveLength(id === 'starter' ? 7 : 2)
      expect(model.provenance.variables.some(origin => origin.kind === 'source')).toBe(true)
      expect(model.provenance.variables.some(origin => origin.kind === 'delivery')).toBe(true)
      expect(readCanvasDocument(encodeCanvasDocument(document)).document.domain.recipes).toEqual(
        document.domain.recipes,
      )
      expect(JSON.stringify(document)).not.toContain('_computed')
      expect(document.registry.entries).toEqual({})
    } finally {
      spies.forEach(spy => spy.mockRestore())
    }
  })

  it('seeds explicit supply, power and ten iron dust per minute in the simple chain', () => {
    const document = createExampleDocument('simple')
    const policies = Object.values(document.networkConfiguration.ports)
    expect(policies.map(policy => policy.boundary)).toEqual(
      expect.arrayContaining([
        { kind: 'source', capacity: 1 },
        { kind: 'source', capacity: null },
        { kind: 'delivery', mode: 'at_least', amount: 10 / 60, capacity: null },
      ]),
    )
    expect(policies).toHaveLength(3)
    const recipe = fixtureValue(document.domain.recipes['node-2'])
    expect(fixtureValue(fixtureValue(recipe.base_inputs)[0]).id).toBe('iron_ore')
    expect(fixtureValue(fixtureValue(recipe.base_outputs)[0]).id).toBe('iron_dust')
  })

  it('isolates edits from subsequent examples and shipped initialization data', () => {
    const original = structuredClone({
      initialNodes,
      initialEdges,
      initialConfiguration,
      initialEnvironment,
    })
    const first = createExampleDocument('starter'),
      second = createExampleDocument('starter')
    const expected = structuredClone(second)
    fixtureValue(first.ui.nodes[0]).position.x = 999
    fixtureValue(first.ui.edges[0]).target = 'changed'
    const recipe = fixtureValue(first.domain.recipes['node-2'])
    fixtureValue(fixtureValue(recipe.base_inputs)[0]).amount = 999
    fixtureValue(first.registry.categories.item).displayName = 'Changed'
    first.networkConfiguration.ports = {}
    expect(second).toEqual(expected)
    expect({ initialNodes, initialEdges, initialConfiguration, initialEnvironment }).toEqual(
      original,
    )
    expect(createExampleDocument('starter')).toEqual(second)
    expect(first.environment).not.toBe(second.environment)
  })

  it('rejects unknown identifiers', () => {
    expect(() => createExampleDocument('missing')).toThrow('Unknown example document')
  })
})
