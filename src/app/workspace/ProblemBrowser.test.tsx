import { afterEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { ProblemBrowser } from './ProblemBrowser'
vi.mock('@/features/canvas/canvas.store', async original => {
  const module = await original<typeof import('@/features/canvas/canvas.store')>()
  return { ...module, useCanvasStore: Object.assign((selector: (value: ReturnType<typeof module.useCanvasStore.getState>) => unknown) => selector(module.useCanvasStore.getState()), module.useCanvasStore) }
})
vi.mock('@/features/recipe/recipe.store', async original => {
  const module = await original<typeof import('@/features/recipe/recipe.store')>()
  return { ...module, useRecipeStore: Object.assign((selector: (value: ReturnType<typeof module.useRecipeStore.getState>) => unknown) => selector(module.useRecipeStore.getState()), module.useRecipeStore) }
})
vi.mock('@/features/settings/settings.store', async original => {
  const module = await original<typeof import('@/features/settings/settings.store')>()
  return { ...module, useSettingsStore: Object.assign((selector: (value: ReturnType<typeof module.useSettingsStore.getState>) => unknown) => selector(module.useSettingsStore.getState()), module.useSettingsStore) }
})

const initial = useCanvasStore.getState()
afterEach(() => useCanvasStore.setState(initial, true))
it('allows explicit inspection of an empty document without asserting feasibility', () => {
  const html = renderToStaticMarkup(<ProblemBrowser openRequest={1} onLocate={() => {}} />)
  expect(html).toContain('问题与约束')
  expect(html).toContain('这不代表产线已验证可行')
})
it('shows unlocated service errors as explanations rather than navigation controls', () => {
  useCanvasStore.setState({ error: 'server unavailable', calculationIssues: [{ code: 'service', message: 'transport failed', path: [] }] })
  const html = renderToStaticMarkup(<ProblemBrowser openRequest={0} onLocate={() => {}} />)
  expect(html).toContain('server unavailable')
  expect(html).toContain('transport failed')
  expect(html).not.toContain('<button')
})
it('keeps explicit node evidence locatable', () => {
  useCanvasStore.setState({ nodes: [{ id: 'source', type: 'sourceNode', position: { x: 0, y: 0 }, data: { ports: [] } }], calculationIssues: [{ node_id: 'source', code: 'invalid', message: 'invalid boundary', path: [] }] })
  const html = renderToStaticMarkup(<ProblemBrowser openRequest={0} onLocate={() => {}} />)
  expect(html).toContain('<button')
  expect(html).toContain('invalid boundary')
})
it('does not present stale reached limits as current evidence', () => {
  useCanvasStore.setState({ calculationStatus: 'stale', activeLimits: [{ id: 'limit', slack: 0, atLimit: true, nodeIds: ['old-limit-node'], portKeys: [], benefit: 'unknown' }] })
  const html = renderToStaticMarkup(<ProblemBrowser openRequest={1} onLocate={() => {}} />)
  expect(html).not.toContain('old-limit-node')
})
