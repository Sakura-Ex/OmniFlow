// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createHash, webcrypto } from 'node:crypto'
import { TextDecoder, TextEncoder } from 'node:util'
import { mount, button, click, change, eventually, required } from '../helpers/reactDom'
import Harness from '../browser/ValidationHarness'
import baseline from '../../fixtures/canvas/baseline.json'
import stress from '../../fixtures/canvas/display-stress.json'
import { captureDocument } from '../../src/features/file-io/captureDocument'
import * as captureOwner from '../../src/features/file-io/captureDocument'
import { useCanvasStore } from '../../src/features/canvas/canvas.store'
import { useRecipeStore } from '../../src/features/recipe/recipe.store'
import { useSettingsStore } from '../../src/features/settings/settings.store'
import { useGlobalResourceTable } from '../../src/features/resource-registry/registry.store'
import { useNodeDisplayStore } from '../../src/features/settings/nodeDisplay.store'
import type { PersistedCanvasDocument } from '../../src/features/file-io/canvasDocument'
import {
  geometryInputKey,
  geometryBaseline,
  type GeometryBaseline,
} from '../browser/geometry-input'

// Only the unrelated App view is isolated; loader, history, stores and domain owners are real.
vi.mock('../../src/App', () => ({ default: () => null }))
const stores = [
  useCanvasStore,
  useRecipeStore,
  useSettingsStore,
  useGlobalResourceTable,
  useNodeDisplayStore,
] as const
const restore = stores.map(store => {
  const state = store.getState()
  return () => store.setState(state as never, true)
})
const raw = () =>
  JSON.parse(required('[data-testid=geometry-input-results]').textContent!) as GeometryBaseline
const originalCapture = captureDocument
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('TextDecoder', TextDecoder)
  vi.stubGlobal('TextEncoder', TextEncoder)
})
afterEach(() => {
  vi.restoreAllMocks()
  restore.forEach(action => action())
})
async function load(payload: unknown = baseline) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload))
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, arrayBuffer: async () => bytes.buffer })),
  )
  click(button('Load validation fixture'))
  await eventually(() => expect(button('Load validation fixture').disabled).toBe(false))
  return bytes
}

it('retains source bytes and fixed applied inputs independently of subsequent edits', async () => {
  mount(createElement(Harness))
  const bytes = await load()
  const fixed = raw()
  expect(fixed.sha256).toBe(createHash('sha256').update(bytes).digest('hex'))
  expect(fixed.sourceDocument.ui.nodeDisplayMode).toBeUndefined()
  expect(fixed.sourceSnapshot.registry.entries).toEqual({})
  expect(fixed.appliedDocument.registry.entries).toEqual({ 'item:ore': {}, 'item:plate': {} })
  expect(fixed.sourceAppliedSame).toBe(false)
  expect(fixed.sourceAppliedTopologySame).toBe(true)
  expect(fixed.applicationChanges.find(item => item.field === 'registry')?.source).toEqual(
    fixed.sourceSnapshot.registry,
  )
  for (const mode of ['compact', 'standard', 'detailed'] as const) {
    useNodeDisplayStore.getState().selectMode(mode)
    expect(geometryInputKey(captureDocument())).toBe(fixed.appliedKey)
  }
  useGlobalResourceTable.getState().setEntry('item:ore', { displayName: 'Changed' })
  expect(raw()).toEqual(fixed)
  expect(geometryInputKey(captureDocument())).not.toBe(fixed.appliedKey)
  expect(raw()).not.toHaveProperty('inputStable')
  await load()
  expect(raw().appliedManifest).toEqual(fixed.appliedManifest)
})

it('keeps actual policy loss visible and rejects wrong topology and incomplete inputs', async () => {
  mount(createElement(Harness))
  const input = structuredClone(baseline)
  input.networkConfiguration.machines = { gone: { installed: 1, operatingUpper: null } }
  await load(input)
  const fixed = raw(),
    current = captureDocument()
  expect(fixed.applicationChanges.some(change => change.field === 'networkConfiguration')).toBe(
    true,
  )
  expect(fixed.sourceAppliedSame).toBe(false)
  const changed = structuredClone(current)
  changed.ui.nodes[0]!.position.x++
  expect(() => geometryBaseline(fixed, changed)).toThrow('topology differs')
  for (const corrupt of [
    (d: PersistedCanvasDocument) => {
      d.ui.nodes.push(d.ui.nodes[0]!)
    },
    (d: PersistedCanvasDocument) => {
      d.ui.nodes[0]!.parentNode = 'missing'
    },
    (d: PersistedCanvasDocument) => {
      d.ui.nodes[0]!.parentNode = d.ui.nodes[0]!.id
    },
    (d: PersistedCanvasDocument) => {
      const node = d.ui.nodes.find(node => node.type === 'sourceNode')!
      if (node.type === 'sourceNode') node.data.ports.push({ ...node.data.ports[0]! })
    },
    (d: PersistedCanvasDocument) => {
      d.ui.edges[0]!.sourceHandle = 'missing'
    },
    (d: PersistedCanvasDocument) => {
      d.ui.edges[0]!.data = { portIssue: 'repair needed' }
    },
    (d: PersistedCanvasDocument) => {
      d.ui.nodes[0]!.position.x = NaN
    },
  ]) {
    const bad = structuredClone(current)
    corrupt(bad)
    await load(bad)
    expect(document.body.textContent).toContain('尚未成功加载')
    expect(required('[data-testid=geometry-input-results]').textContent).toBe('')
  }
  change(required('select'), 'display-stress')
  await load(stress)
  const dense = raw().appliedManifest
  expect(new Set(dense.nodes.map(node => node.type)).size).toBe(4)
  expect(dense.nodes).toHaveLength(41)
  const global = structuredClone(current)
  const source = global.ui.nodes.find(node => node.type === 'sourceNode')!
  if (source.type !== 'sourceNode') throw new Error('Expected source')
  source.data.ports[0]!.routing_mode = 'global'
  source.data.ports.push({ ...source.data.ports[0]!, portId: 'same-resource:other' })
  global.ui.edges = global.ui.edges.filter(edge => edge.source !== source.id)
  await load(global)
  expect(
    raw()
      .appliedManifest.ports.filter(port => port.routing === 'global')
      .map(port => port.portId),
  ).toEqual(['s', 'same-resource:other'])
})

it('reports load stages, prevents reentry and distinguishes postcommit capture failure from rollback', async () => {
  mount(createElement(Harness))
  await load()
  let release!: (value: unknown) => void
  const fetch = vi.fn(
    () =>
      new Promise(resolve => {
        release = resolve
      }),
  )
  vi.stubGlobal('fetch', fetch)
  act(() => {
    button('Load validation fixture').click()
    button('Load validation fixture').click()
  })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(required('[data-testid=geometry-input-results]').textContent).toBe('')
  await act(async () => {
    release({ ok: false, status: 503 })
  })
  expect(document.body.textContent).toContain('Fixture load failed: 503')
  expect(document.body.textContent).toContain('尚未成功加载')
  const before = originalCapture(),
    store = useCanvasStore.getState(),
    setNodes = store.setNodes
  const failedWrite = vi
    .spyOn(store, 'setNodes')
    .mockImplementationOnce(setNodes)
    .mockImplementationOnce(() => {
      throw new Error('graph write failed')
    })
  await load()
  expect(document.body.textContent).toContain('graph write failed')
  expect(originalCapture()).toEqual(before)
  failedWrite.mockRestore()
  vi.spyOn(captureOwner, 'captureDocument').mockImplementationOnce(() => {
    throw new Error('capture unavailable')
  })
  await load()
  expect(document.body.textContent).toContain('文档已应用，但观测基准捕获失败')
  expect(document.body.textContent).toContain('尚未成功加载')
  expect(originalCapture().ui.nodes).toHaveLength(3)
  vi.spyOn(captureOwner, 'captureDocument').mockImplementationOnce(() => {
    const wrong = originalCapture()
    wrong.ui.nodes[0]!.position.x++
    return wrong
  })
  await load()
  expect(document.body.textContent).toContain('文档已应用，但观测基准校验失败')
  expect(document.body.textContent).toContain('尚未成功加载')
  await load({ invalid: true })
  expect(document.body.textContent).toContain('尚未成功加载')
  await load()
  expect(raw().sourceAppliedTopologySame).toBe(true)
})
