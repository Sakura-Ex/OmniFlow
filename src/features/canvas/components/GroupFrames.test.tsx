import { fixtureValue } from '../../../../fixtures/assertions'
import { beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Node } from 'reactflow'
import { GroupFrames } from './GroupFrames'

const flow = vi.hoisted(() => ({ nodes: [] as Node[], viewport: { x: 0, y: 0, zoom: 1 } }))
vi.mock('reactflow', () => ({
  /**
   * Return the fixture’s measured nodes.
   * @returns The nodes with the fixture's measured geometry.
   */
  useNodes: () => flow.nodes,
  /**
   * Return the controlled viewport.
   * @returns Pan and zoom values controlled by the test.
   */
  useViewport: () => flow.viewport,
}))
vi.mock('@/common/i18n', () => ({
  /**
   * Provide group labels for the fixture.
   * @returns A translation stub for group frame labels.
   */
  useTranslation: () => ({
    /**
     * Format the node count when supplied.
     * @param key - Translation key used when no count is supplied.
     * @param values - Optional translation interpolation data.
     * @param values.count - Number of member nodes.
     * @returns The rendered node count or untranslated key.
     */
    t: (key: string, values?: { count: number }) => (values ? `${values.count} nodes` : key),
  }),
}))
const groups = [
  { id: 'g1', name: 'Same name', nodeIds: ['a', 'b'] },
  { id: 'g2', name: 'Same name', nodeIds: ['c'] },
]
beforeEach(() => {
  flow.viewport = { x: 30, y: -20, zoom: 0.5 }
  flow.nodes = [
    { id: 'a', position: { x: 100, y: 200 }, width: 80, height: 60, selected: true, data: {} },
    { id: 'b', position: { x: 300, y: 250 }, width: 100, height: 70, data: {} },
    { id: 'c', position: { x: 600, y: 100 }, width: 90, height: 60, data: {} },
  ]
})

it('renders distinct same-named groups from measured graph nodes with the viewport transform and real selection', () => {
  const before = structuredClone({ groups, nodes: flow.nodes })
  const html = renderToStaticMarkup(<GroupFrames groups={groups} />)
  expect(html).toContain('translate(30px, -20px) scale(0.5)')
  expect(html).toContain('left:76px;top:136px;width:348px;height:208px')
  expect(html).toContain('data-group-id="g1"')
  expect(html).toContain('data-group-id="g2"')
  expect(html).toContain('Same name · 2 nodes · workspace.groupFramePartial')
  expect(html).not.toContain('workspace.groupFrameSelected')
  expect({ groups, nodes: flow.nodes }).toEqual(before)
  flow.nodes = flow.nodes.map(node => ({ ...node, selected: true }))
  expect(renderToStaticMarkup(<GroupFrames groups={groups} />)).toContain(
    'Same name · 2 nodes · workspace.groupFrameSelected',
  )
})

it('follows dragging, measurement, zoom and membership updates without retaining geometry', () => {
  const first = renderToStaticMarkup(<GroupFrames groups={groups} />)
  flow.nodes = flow.nodes.map(node =>
    node.id === 'a' ? { ...node, position: { x: 20, y: 10 }, width: 150 } : node,
  )
  flow.viewport = { x: 80, y: 40, zoom: 1.25 }
  const next = renderToStaticMarkup(
    <GroupFrames groups={[{ ...fixtureValue(groups[0]), name: 'Renamed', nodeIds: ['a'] }]} />,
  )
  expect(next).not.toBe(first)
  expect(next).toContain('translate(80px, 40px) scale(1.25)')
  expect(next).toContain('left:-4px;top:-54px;width:198px;height:148px')
  expect(next).toContain('Renamed · 1 nodes')
  expect(next).not.toContain('data-group-id="g2"')
  flow.nodes = flow.nodes.map(node => (node.id === 'a' ? { ...node, width: undefined } : node))
  expect(renderToStaticMarkup(<GroupFrames groups={groups} />)).not.toContain('data-group-id="g1"')
})

it('creates no interactive controls or graph nodes for the display layer', () => {
  const html = renderToStaticMarkup(<GroupFrames groups={groups} />)
  expect(html).not.toMatch(/<button|tabindex|react-flow__node|react-flow__edge/i)
})
