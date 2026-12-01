import { fixtureValue } from '../../../fixtures/assertions'
import { expect, it } from 'vitest'
import type { Node } from 'reactflow'
import type { NodeGroup } from './nodeGroups'
import { GROUP_FRAME_PADDING, GROUP_FRAME_TITLE_HEIGHT, groupFrames } from './groupFrames'

/**
 * Build a measured fixture node at the supplied position.
 * @param id - Stable canvas node identity.
 * @param x - Horizontal canvas position.
 * @param y - Vertical canvas position.
 * @param width - Measured node width in canvas units.
 * @param height - Measured node height in canvas units.
 * @returns A measured node for frame calculations.
 */
const node = (id: string, x = 0, y = 0, width = 100, height = 80): Node => ({
  id,
  position: { x, y },
  width,
  height,
  data: {},
})

it('derives measured negative-coordinate outlines with a separate title strip and fixed padding', () => {
  const nodes = [node('a', -200, -100, 120, 300), node('b', 50, -50, 400, 40)]
  const groups = [{ id: 'group', name: 'Area', nodeIds: ['b', 'a'] }]
  expect(groupFrames(groups, nodes)).toEqual([
    {
      id: 'group',
      name: 'Area',
      nodeIds: ['b', 'a'],
      x: -200 - GROUP_FRAME_PADDING,
      y: -100 - GROUP_FRAME_PADDING - GROUP_FRAME_TITLE_HEIGHT,
      width: 650 + 2 * GROUP_FRAME_PADDING,
      height: 300 + 2 * GROUP_FRAME_PADDING + GROUP_FRAME_TITLE_HEIGHT,
      selected: false,
      partiallySelected: false,
    },
  ])
})

it('updates immediately as members move or change measured size without mutating old frames or inputs', () => {
  const nodes = [node('a'), node('b', 200, 100)]
  const groups = [{ id: 'g', name: 'Group', nodeIds: ['a', 'b'] }]
  const before = structuredClone({ nodes, groups }),
    first = groupFrames(groups, nodes)
  const moved = nodes.map(current =>
    current.id === 'b'
      ? { ...current, position: { x: -300, y: 500 }, width: 450, height: 200 }
      : current,
  )
  const next = groupFrames(groups, moved)
  expect(next[0]).toMatchObject({ x: -324, y: -64, width: 498, height: 788 })
  expect(groupFrames(groups, nodes)).toEqual(first)
  expect({ nodes, groups }).toEqual(before)
  fixtureValue(next[0]).nodeIds.push('changed')
  expect(fixtureValue(groups[0]).nodeIds).toEqual(['a', 'b'])
})

it('keeps same-name groups in document order, permits overlapping outlines and ignores empty groups', () => {
  const nodes = [node('a'), node('b', 50, 30), node('unrelated', 9000, 9000)]
  const groups: NodeGroup[] = [
    { id: 'empty', name: 'Same', nodeIds: [] },
    { id: 'second', name: 'Same', nodeIds: ['b'] },
    { id: 'first', name: 'Same', nodeIds: ['a'] },
  ]
  const frames = groupFrames(groups, nodes)
  expect(frames.map(frame => [frame.id, frame.name])).toEqual([
    ['second', 'Same'],
    ['first', 'Same'],
  ])
  expect(fixtureValue(frames[0]).x).toBeLessThan(
    fixtureValue(frames[1]).x + fixtureValue(frames[1]).width,
  )
  expect(fixtureValue(frames[0]).y).toBeLessThan(
    fixtureValue(frames[1]).y + fixtureValue(frames[1]).height,
  )
  expect(groupFrames(groups, [...nodes].reverse())).toEqual(frames)
})

it('derives full and partial selection from all real members, independently of unrelated nodes', () => {
  const groups = [{ id: 'g', name: 'Group', nodeIds: ['a', 'b'] }]
  const nodes = [node('a'), node('b'), { ...node('other'), selected: true }]
  expect(groupFrames(groups, nodes)[0]).toMatchObject({ selected: false, partiallySelected: false })
  fixtureValue(nodes[0]).selected = true
  expect(groupFrames(groups, nodes)[0]).toMatchObject({ selected: false, partiallySelected: true })
  fixtureValue(nodes[1]).selected = true
  expect(groupFrames(groups, nodes)[0]).toMatchObject({ selected: true, partiallySelected: false })
})

it.each([
  { width: undefined },
  { height: undefined },
  { width: 0 },
  { height: -1 },
  { width: NaN },
  { height: Infinity },
  { position: { x: NaN, y: 0 } },
  { position: { x: 0, y: Infinity } },
  { hidden: true },
  { parentNode: 'parent' },
  { parentId: 'parent', positionAbsolute: { x: 10, y: 20 } },
])('suppresses the complete frame when a member is not renderable: %j', invalid => {
  const nodes = [node('a'), { ...node('b'), ...invalid }, node('valid')]
  const groups = [
    { id: 'bad', name: 'Incomplete', nodeIds: ['a', 'b'] },
    { id: 'good', name: 'Complete', nodeIds: ['valid'] },
  ]
  expect(groupFrames(groups, nodes).map(frame => frame.id)).toEqual(['good'])
})

it('waits for missing or unmeasured members rather than drawing a partial group', () => {
  const groups = [{ id: 'g', name: 'Group', nodeIds: ['a', 'b'] }]
  const unpositioned = node('b')
  Reflect.deleteProperty(unpositioned, 'position')
  expect(groupFrames(groups, [node('a')])).toEqual([])
  expect(groupFrames(groups, [node('a'), unpositioned])).toEqual([])
  expect(groupFrames(groups, [node('a'), { ...node('b'), width: undefined }])).toEqual([])
  expect(groupFrames(groups, [node('a'), node('b')])).toHaveLength(1)
  expect(groupFrames([], [node('a')])).toEqual([])
})

it('rejects overflowing member bounds or complete envelopes before producing CSS coordinates', () => {
  const groups = [{ id: 'g', name: 'Extreme', nodeIds: ['a', 'b'] }]
  expect(groupFrames(groups, [node('a', 1e308, 0, 1e308), node('b')])).toEqual([])
  expect(groupFrames(groups, [node('a', 0, 1e308, 100, 1e308), node('b')])).toEqual([])
  expect(groupFrames(groups, [node('a', -1e308), node('b', 1e308)])).toEqual([])
  expect(groupFrames(groups, [node('a', 0, -1e308), node('b', 0, 1e308)])).toEqual([])
})

it('uses live positions and measured outlines only, never stale derived or presentation fields', () => {
  const nodes = [
    {
      ...node('a', 20, 30),
      draggable: false,
      dragging: true,
      positionAbsolute: { x: 9000, y: 9000 },
      data: { width: 5000, height: 9000, planned_installed: 999, operating_equivalent: 0 },
    },
  ]
  const before = structuredClone(nodes),
    groups = [{ id: 'g', name: 'Group', nodeIds: ['a'] }]
  expect(groupFrames(groups, nodes)[0]).toMatchObject({ x: -4, y: -34, width: 148, height: 168 })
  expect(nodes).toEqual(before)
})
