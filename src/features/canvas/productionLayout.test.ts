import { fixtureValue } from '../../../fixtures/assertions'
import { expect, it } from 'vitest'
import { internalsSymbol, Position, type Node, type Edge } from 'reactflow'
import { arrangeProduction, type ProductionLayoutDirection } from './productionLayout'
import type { NodeGroup } from './nodeGroups'

/**
 * Build a measured selected node at the supplied position.
 * @param id - Stable canvas node identity.
 * @param x - Horizontal canvas position.
 * @param y - Vertical canvas position.
 * @param width - Measured node width in canvas units.
 * @param height - Measured node height in canvas units.
 * @returns A selected node with geometry for the layout.
 */
const node = (
  id: string,
  x = 0,
  y = 0,
  width = 100,
  height = 80,
): Node & { width: number; height: number } => ({
  id,
  position: { x, y },
  width,
  height,
  selected: true,
  data: { id },
})
/**
 * Connect two fixture nodes by their input and output handles.
 * @param source - ID of the upstream fixture node.
 * @param target - ID of the downstream fixture node.
 * @returns A directed edge between their output and input handles.
 */
const edge = (source: string, target: string): Edge => ({
  id: `${source}-${target}`,
  source,
  target,
  sourceHandle: 'out',
  targetHandle: 'in',
})

it('orders a reversed chain by production direction and leaves unselected objects and wires intact', () => {
  const nodes = [
    node('a', 700, 50, 400),
    node('b', 300, 150, 200, 400),
    node('c', 0, 50),
    { ...node('other', -100, -100), selected: false },
  ]
  const wires = [edge('a', 'b'), edge('b', 'c')]
  const original = structuredClone(wires)
  const result = arrangeProduction(nodes, wires)
  if (!result.ok) throw new Error(result.reason)
  const first = fixtureValue(result.nodes[0])
  const second = fixtureValue(result.nodes[1])
  const third = fixtureValue(result.nodes[2])
  const originalFirst = fixtureValue(nodes[0])
  expect(first.position.x + originalFirst.width).toBeLessThan(second.position.x)
  expect(second.position.x + fixtureValue(nodes[1]).width).toBeLessThan(third.position.x)
  expect(result.nodes[3]).toBe(nodes[3])
  expect(wires).toEqual(original)
  expect(originalFirst.position.x).toBe(700)
})

it('keeps a cycle together, preserves return edges, and ranks upstream and downstream around it', () => {
  const nodes = [node('source'), node('a'), node('b'), node('target')]
  const wires = [edge('source', 'a'), edge('a', 'b'), edge('b', 'a'), edge('b', 'target')]
  const result = arrangeProduction(nodes, wires)
  if (!result.ok) throw new Error(result.reason)
  const source = fixtureValue(result.nodes[0])
  const a = fixtureValue(result.nodes[1])
  const b = fixtureValue(result.nodes[2])
  const target = fixtureValue(result.nodes[3])
  expect(source.position.x).toBeLessThan(a.position.x)
  expect(a.position.x).toBe(b.position.x)
  expect(b.position.y).toBeGreaterThanOrEqual(a.position.y + a.height)
  expect(target.position.x).toBeGreaterThan(b.position.x)
  expect(wires).toHaveLength(4)
})

it('aligns measured connection anchors instead of node centers', () => {
  const nodes = [node('a', 0, 0, 200, 400), node('b')]
  fixtureValue(nodes[0])[internalsSymbol] = {
    handleBounds: {
      target: null,
      source: [{ id: 'out', position: Position.Right, x: 200, y: 300, width: 10, height: 10 }],
    },
  }
  fixtureValue(nodes[1])[internalsSymbol] = {
    handleBounds: {
      source: null,
      target: [{ id: 'in', position: Position.Left, x: 0, y: 20, width: 10, height: 10 }],
    },
  }
  const result = arrangeProduction(nodes, [edge('a', 'b')])
  if (!result.ok) throw new Error(result.reason)
  expect(fixtureValue(result.nodes[0]).position.y + 305).toBe(
    fixtureValue(result.nodes[1]).position.y + 25,
  )
})

it('counts parallel selected wires for alignment and ignores wires outside the selection', () => {
  const outside = { ...node('outside', 0, -500), selected: false }
  const nodes = [node('a'), node('b', 0, 300), node('target'), outside]
  const inputs = [edge('a', 'target'), edge('b', 'target')]
  const single = arrangeProduction(nodes, inputs)
  if (!single.ok) throw new Error(single.reason)
  expect(single.nodes[2]).toMatchObject({ position: { x: 260, y: 150 } })

  const parallel = { ...edge('b', 'target'), id: 'parallel' }
  const wired = arrangeProduction(nodes, [...inputs, parallel])
  if (!wired.ok) throw new Error(wired.reason)
  expect(wired.nodes[2]).toMatchObject({ position: { x: 260, y: 200 } })
  expect(wired.nodes[3]).toBe(outside)
  const sparseWires = [...inputs]
  sparseWires.length++
  sparseWires.push(
    edge('missing', 'target'),
    parallel,
    edge('target', 'missing'),
    edge('outside', 'target'),
    edge('target', 'outside'),
  )
  expect(arrangeProduction(nodes, sparseWires)).toEqual(wired)
})

it('packs branches with different heights without overlap and is deterministic', () => {
  const nodes = [node('source'), node('a', 0, 0, 200, 500), node('b', 0, 0, 400, 100), node('sink')]
  const wires = [edge('source', 'a'), edge('source', 'b'), edge('a', 'sink'), edge('b', 'sink')]
  const result = arrangeProduction(nodes, wires)
  if (!result.ok) throw new Error(result.reason)
  const branches = result.nodes.slice(1, 3).sort((a, b) => a.position.y - b.position.y)
  const upper = fixtureValue(branches[0])
  expect(upper.position.y + upper.height).toBeLessThan(fixtureValue(branches[1]).position.y)
  expect(arrangeProduction(nodes, wires)).toEqual(result)
})

it('refuses fixed positions without changing the graph', () => {
  expect(
    arrangeProduction([{ ...node('a'), draggable: false }, node('b')], [edge('a', 'b')]),
  ).toEqual({ ok: false, reason: 'locked' })
})

it('ranks a vertical chain using heights and aligns measured top/bottom anchors by x', () => {
  const nodes = [node('a', 0, 800, 500, 250), node('b', 0, 0, 120, 400), node('c', 0, 300, 80, 100)]
  fixtureValue(nodes[0])[internalsSymbol] = {
    handleBounds: {
      target: null,
      source: [{ id: 'out', position: Position.Bottom, x: 300, y: 250, width: 10, height: 10 }],
    },
  }
  fixtureValue(nodes[1])[internalsSymbol] = {
    handleBounds: {
      source: null,
      target: [{ id: 'in', position: Position.Top, x: 20, y: 0, width: 10, height: 10 }],
    },
  }
  const wires = [edge('a', 'b'), edge('b', 'c')],
    before = JSON.stringify(nodes)
  const result = arrangeProduction(nodes, wires, nodes, { direction: 'vertical' })
  if (!result.ok) throw new Error(result.reason)
  expect(fixtureValue(result.nodes[0]).position.y + 250 + 160).toBe(
    fixtureValue(result.nodes[1]).position.y,
  )
  expect(fixtureValue(result.nodes[1]).position.y + 400 + 160).toBe(
    fixtureValue(result.nodes[2]).position.y,
  )
  expect(fixtureValue(result.nodes[0]).position.x + 305).toBe(
    fixtureValue(result.nodes[1]).position.x + 25,
  )
  expect(fixtureValue(result.nodes[0])[internalsSymbol]).toBe(
    fixtureValue(nodes[0])[internalsSymbol],
  )
  expect(JSON.stringify(nodes)).toBe(before)
})

it('centers vertical chains with existing side handles instead of drifting right on every rank', () => {
  const nodes = ['a', 'b', 'c', 'd'].map(id => node(id, 0, 0, 200, 100))
  for (const current of nodes)
    current[internalsSymbol] = {
      handleBounds: {
        source: [{ id: 'out', position: Position.Right, x: 200, y: 80, width: 10, height: 10 }],
        target: [{ id: 'in', position: Position.Left, x: 0, y: 20, width: 10, height: 10 }],
      },
    }
  const result = arrangeProduction(nodes, [edge('a', 'b'), edge('b', 'c'), edge('c', 'd')], nodes, {
    direction: 'vertical',
  })
  if (!result.ok) throw new Error(result.reason)
  expect(result.nodes.map(current => current.position.x)).toEqual([0, 0, 0, 0])
  expect(result.nodes.map(current => current.position.y)).toEqual([0, 260, 520, 780])
})

it('keeps a vertical cycle on one rank and packs wide unequal branches across it', () => {
  const nodes = [
    node('source'),
    node('a', 0, 0, 500, 100),
    node('b', 0, 0, 80, 300),
    node('target'),
  ]
  const wires = [edge('source', 'a'), edge('a', 'b'), edge('b', 'a'), edge('b', 'target')]
  const result = arrangeProduction(nodes, wires, nodes, { direction: 'vertical' })
  if (!result.ok) throw new Error(result.reason)
  const source = fixtureValue(result.nodes[0])
  const a = fixtureValue(result.nodes[1])
  const b = fixtureValue(result.nodes[2])
  const target = fixtureValue(result.nodes[3])
  expect(a.position.y).toBe(b.position.y)
  expect(a.position.x + 500 + 64).toBe(b.position.x)
  expect(source.position.y + source.height).toBeLessThan(a.position.y)
  expect(b.position.y + b.height).toBeLessThan(target.position.y)
  expect(arrangeProduction(nodes, wires, nodes, { direction: 'vertical' })).toEqual(result)
})

it.each(['horizontal', 'vertical'] as ProductionLayoutDirection[])(
  'avoids several fixed obstacles with one finite whole-selection shift in %s mode',
  direction => {
    const obstacles = [
      node('obstacle-a', 0, 0, 600, 100),
      node('obstacle-b', 0, 180, 600, 100),
      node('obstacle-shorter', 0, 180, 600, 60),
    ].map(current => ({ ...current, selected: false, draggable: false }))
    if (direction === 'vertical')
      for (const obstacle of obstacles) {
        obstacle.position = { x: obstacle.position.y, y: obstacle.position.x }
        const width = obstacle.width
        obstacle.width = obstacle.height
        obstacle.height = width
      }
    const nodes = [node('a'), node('b'), ...obstacles],
      wires = [edge('a', 'b')]
    const before = JSON.stringify({ nodes, wires })
    const result = arrangeProduction(nodes, wires, nodes, { direction })
    if (!result.ok) throw new Error(result.reason)
    const main = direction === 'horizontal' ? 'x' : 'y',
      cross = direction === 'horizontal' ? 'y' : 'x'
    expect(fixtureValue(result.nodes[0]).position[cross]).toBe(344)
    expect(
      fixtureValue(result.nodes[1]).position[main] - fixtureValue(result.nodes[0]).position[main],
    ).toBe(direction === 'horizontal' ? 260 : 240)
    expect(fixtureValue(result.nodes[0]).position[cross]).toBe(
      fixtureValue(result.nodes[1]).position[cross],
    )
    expect(result.nodes[2]).toBe(nodes[2])
    expect(result.nodes[3]).toBe(nodes[3])
    expect(result.nodes[4]).toBe(nodes[4])
    expect(arrangeProduction(nodes, wires, nodes, { direction })).toEqual(result)
    expect(arrangeProduction(result.nodes, wires, result.nodes, { direction })).toEqual(result)
    expect(JSON.stringify({ nodes, wires })).toBe(before)
  },
)

it('combines renderer and document sizes for visible obstacles and ignores hidden obstacles', () => {
  const obstacle = { ...node('other'), selected: false, width: undefined }
  const nodes = [node('a'), node('b'), obstacle],
    wires = [edge('a', 'b')]
  expect(arrangeProduction(nodes, wires)).toEqual({ ok: false, reason: 'dimensions' })
  const result = arrangeProduction(nodes, wires, [
    ...nodes.slice(0, 2),
    { ...obstacle, width: 100, height: null },
  ])
  if (!result.ok) throw new Error(result.reason)
  expect(result.nodes.map(current => current.position.y)).toEqual([144, 144, 0])
  expect(result.nodes[2]).toBe(obstacle)
  expect(arrangeProduction([...nodes.slice(0, 2), { ...obstacle, hidden: true }], wires).ok).toBe(
    true,
  )
})

it.each(['horizontal', 'vertical'] as const)(
  'refuses overflowing visible obstacle outlines on either axis in %s mode',
  direction => {
    const wires = [edge('a', 'b')]
    const wiresBefore = structuredClone(wires)
    for (const overflow of [
      { position: { x: 1e308, y: 0 }, width: 1e308 },
      { position: { x: 0, y: 1e308 }, height: 1e308 },
    ]) {
      const obstacle = { ...node('obstacle'), ...overflow, selected: false }
      const nodes = [node('a'), node('b'), obstacle]
      const nodesBefore = structuredClone(nodes)

      expect(arrangeProduction(nodes, wires, nodes, { direction })).toEqual({
        ok: false,
        reason: 'dimensions',
      })
      expect(nodes).toEqual(nodesBefore)
      expect(wires).toEqual(wiresBefore)
    }
  },
)

it('uses actual absolute coordinates for parent obstacles or refuses unsupported local coordinates', () => {
  const obstacle = { ...node('child'), selected: false, parentNode: 'parent' }
  const nodes = [node('a'), node('b'), obstacle],
    wires = [edge('a', 'b')]
  expect(arrangeProduction(nodes, wires)).toEqual({ ok: false, reason: 'locked' })
  const result = arrangeProduction(nodes, wires, [
    ...nodes.slice(0, 2),
    { ...obstacle, positionAbsolute: { x: 0, y: 0 } },
  ])
  if (!result.ok) throw new Error(result.reason)
  expect(fixtureValue(result.nodes[0]).position.y).toBe(144)
  expect(result.nodes[2]).toBe(obstacle)
  for (const selected of [
    { ...node('a'), parentNode: 'parent' },
    { ...node('a'), parentId: 'parent' },
    { ...node('a'), draggable: false },
  ]) {
    expect(
      arrangeProduction([selected, node('b')], wires, undefined, { direction: 'vertical' }),
    ).toEqual({ ok: false, reason: 'locked' })
  }
})

it.each(['horizontal', 'vertical'] as ProductionLayoutDirection[])(
  'partitions selected group members in document order with global ranks in %s mode',
  direction => {
    const nodes = [
      node('a', 700, 600, 220, 400),
      node('b', 0, 0, 500, 120),
      node('c', 300, 80, 100, 250),
      node('d', 100, 10, 180, 100),
      node('ungrouped', 0, 0, 300, 200),
      { ...node('not-selected-a', 5000, 5000), selected: false },
      { ...node('not-selected-b', 6000, 6000), selected: false },
    ]
    const groups: NodeGroup[] = [
      { id: 'empty-before', name: 'Empty', nodeIds: [] },
      { id: 'first', name: 'Same name', nodeIds: ['a', 'c', 'not-selected-a'] },
      { id: 'no-selected', name: 'Ignored', nodeIds: ['not-selected-b'] },
      { id: 'second', name: 'Same name', nodeIds: ['b', 'd'] },
      { id: 'empty-after', name: 'Empty', nodeIds: [] },
    ]
    const wires = [edge('a', 'b'), edge('b', 'c'), edge('c', 'd'), edge('d', 'ungrouped')]
    const before = JSON.stringify({ nodes, groups, wires })
    const result = arrangeProduction(nodes, wires, nodes, { direction, groups })
    if (!result.ok) throw new Error(result.reason)
    const main = direction === 'horizontal' ? 'x' : 'y',
      cross = direction === 'horizontal' ? 'y' : 'x'
    const mainSize = direction === 'horizontal' ? 'width' : 'height',
      crossSize = direction === 'horizontal' ? 'height' : 'width'
    const placed = new Map(result.nodes.map(current => [current.id, current]))
    /**
     * Measure the cross-axis span occupied by the selected layout members.
     * @param ids - Placed node identities whose bounds are measured.
     * @returns The minimum and maximum coordinates across the layout axis.
     */
    const envelope = (ids: string[]) => {
      const members = ids.map(id => fixtureValue(placed.get(id)))
      return {
        start: Math.min(...members.map(member => member.position[cross])),
        end: Math.max(...members.map(member => member.position[cross] + member[crossSize])),
      }
    }
    const first = envelope(['a', 'c']),
      second = envelope(['b', 'd']),
      last = envelope(['ungrouped'])
    expect(first.end + 160).toBe(second.start)
    expect(second.end + 160).toBe(last.start)
    for (const wire of wires) {
      const source = fixtureValue(placed.get(wire.source))
      const target = fixtureValue(placed.get(wire.target))
      expect(source.position[main] + source[mainSize]).toBeLessThan(target.position[main])
    }
    expect(result.nodes[5]).toBe(nodes[5])
    expect(result.nodes[6]).toBe(nodes[6])
    expect(
      arrangeProduction(nodes, wires, nodes, {
        direction,
        groups: [fixtureValue(groups[1]), fixtureValue(groups[3])],
      }),
    ).toEqual(result)
    expect(arrangeProduction(nodes, wires, nodes, { direction, groups })).toEqual(result)
    expect(arrangeProduction(result.nodes, wires, result.nodes, { direction, groups })).toEqual(
      result,
    )
    expect(JSON.stringify({ nodes, groups, wires })).toBe(before)
  },
)

it.each(['horizontal', 'vertical'] as ProductionLayoutDirection[])(
  'keeps a cross-group cycle on one global rank without merging lanes in %s mode',
  direction => {
    const nodes = [
      node('source'),
      node('a', 0, 0, 300, 400),
      node('b', 0, 0, 500, 100),
      node('target'),
    ]
    const wires = [edge('source', 'a'), edge('a', 'b'), edge('b', 'a'), edge('b', 'target')]
    const groups = [
      { id: 'first', name: 'Same', nodeIds: ['source', 'a'] },
      { id: 'second', name: 'Same', nodeIds: ['b', 'target'] },
    ]
    const result = arrangeProduction(nodes, wires, nodes, { direction, groups })
    if (!result.ok) throw new Error(result.reason)
    const main = direction === 'horizontal' ? 'x' : 'y',
      cross = direction === 'horizontal' ? 'y' : 'x'
    const size = direction === 'horizontal' ? 'height' : 'width'
    const source = fixtureValue(result.nodes[0])
    const a = fixtureValue(result.nodes[1])
    const b = fixtureValue(result.nodes[2])
    const target = fixtureValue(result.nodes[3])
    expect(source.position[main]).toBeLessThan(a.position[main])
    expect(a.position[main]).toBe(b.position[main])
    expect(b.position[main]).toBeLessThan(target.position[main])
    expect(
      Math.max(source.position[cross] + source[size], a.position[cross] + a[size]),
    ).toBeLessThan(Math.min(b.position[cross], target.position[cross]))
    expect(arrangeProduction(result.nodes, wires, result.nodes, { direction, groups })).toEqual(
      result,
    )
    expect(wires).toHaveLength(4)
  },
)

it('packs repeated IDs using each selected outline and shares the resulting position', () => {
  const first = node('a', 700, 500, 100, 200)
  const upstream = node('b')
  const last = node('a', 50, 250, 120)
  const downstream = node('c')
  const hiddenAlias = { ...node('a'), selected: false, hidden: true }
  const renderer = [first, upstream, last, downstream, hiddenAlias]
  const nodes = renderer.slice(0, 4)
  nodes.length++
  nodes.push(hiddenAlias)
  const edges = [edge('b', 'a'), edge('a', 'c')]
  const groups = ['b', 'a', 'c'].map(id => ({ id, name: id, nodeIds: [id] }))
  const options = { direction: 'horizontal', groups } as const
  const result = arrangeProduction(nodes, edges, renderer, options)
  if (!result.ok) throw new Error(result.reason)
  const position = result.nodes[0]?.position
  expect(position).toEqual({ x: 260, y: 230 })
  expect(result.nodes[1]).toBe(upstream)
  expect(result.nodes[2]?.position).toBe(position)
  expect(result.nodes[3]?.position).toEqual({ x: 540, y: 600 })
  expect(4 in result.nodes).toBe(false)
  expect(result.nodes[5]?.position).toBe(position)

  const obstacle = { ...node('obstacle', 0, 0, 600, 100), selected: false }
  nodes.push(obstacle)
  const shifted = arrangeProduction(nodes, edges, [...renderer, obstacle], options)
  if (!shifted.ok) throw new Error(shifted.reason)
  expect(shifted.nodes[0]?.position).toEqual({ x: 260, y: 394 })
  expect(shifted.nodes[2]?.position).toBe(shifted.nodes[0]?.position)
  expect(shifted.nodes[6]).toBe(obstacle)
})

it.each(['horizontal', 'vertical'] as ProductionLayoutDirection[])(
  'moves grouped lanes together around obstacles and does not expand a partial group in %s mode',
  direction => {
    const obstacle = { ...node('unselected', 0, 0, 1500, 1500), selected: false, draggable: false }
    const nodes = [node('a'), node('b'), node('ungrouped'), obstacle]
    const groups = [
      { id: 'first', name: 'First', nodeIds: ['a', 'unselected'] },
      { id: 'second', name: 'Second', nodeIds: ['b'] },
    ]
    const wires = [edge('a', 'b'), edge('b', 'ungrouped')]
    const unobstructed = arrangeProduction(nodes.slice(0, 3), wires, nodes, { direction, groups })
    const result = arrangeProduction(nodes, wires, nodes, { direction, groups })
    if (!result.ok || !unobstructed.ok) throw new Error('Expected complete grouped arrangements')
    const cross = direction === 'horizontal' ? 'y' : 'x',
      main = direction === 'horizontal' ? 'x' : 'y'
    const first = fixtureValue(result.nodes[0])
    const originalFirst = fixtureValue(unobstructed.nodes[0])
    const shift = first.position[cross] - originalFirst.position[cross]
    expect(shift).toBe(1564)
    for (const [index, original] of unobstructed.nodes.entries()) {
      const moved = fixtureValue(result.nodes[index])
      expect(moved.position[cross] - original.position[cross]).toBe(shift)
      expect(moved.position[main]).toBe(original.position[main])
    }
    expect(result.nodes[3]).toBe(obstacle)
    expect(arrangeProduction(result.nodes, wires, result.nodes, { direction, groups })).toEqual(
      result,
    )
    expect(
      arrangeProduction(
        [{ ...fixtureValue(nodes[0]), draggable: false }, ...nodes.slice(1)],
        wires,
        undefined,
        {
          direction,
          groups,
        },
      ),
    ).toEqual({ ok: false, reason: 'locked' })
    expect(
      arrangeProduction(
        [...nodes.slice(0, 3), { ...obstacle, width: undefined }],
        wires,
        undefined,
        { direction, groups },
      ),
    ).toEqual({ ok: false, reason: 'dimensions' })
  },
)

it.each(['horizontal', 'vertical'] as ProductionLayoutDirection[])(
  'aligns actual anchors only inside a lane in %s mode',
  direction => {
    const nodes = [
      direction === 'horizontal' ? node('a', 0, 0, 200, 400) : node('a', 0, 0, 400, 200),
      node('b'),
      node('c'),
    ]
    const source =
      direction === 'horizontal'
        ? { position: Position.Right, x: 200, y: 300 }
        : { position: Position.Bottom, x: 300, y: 200 }
    const target =
      direction === 'horizontal'
        ? { position: Position.Left, x: 0, y: 20 }
        : { position: Position.Top, x: 20, y: 0 }
    fixtureValue(nodes[0])[internalsSymbol] = {
      handleBounds: { target: null, source: [{ id: 'out', ...source, width: 10, height: 10 }] },
    }
    for (const current of nodes.slice(1))
      current[internalsSymbol] = {
        handleBounds: { source: null, target: [{ id: 'in', ...target, width: 10, height: 10 }] },
      }
    const wires = [edge('a', 'b'), edge('a', 'c')]
    const groups = [
      { id: 'first', name: 'First', nodeIds: ['a', 'b'] },
      { id: 'second', name: 'Second', nodeIds: ['c'] },
    ]
    const result = arrangeProduction(nodes, wires, nodes, { direction, groups })
    if (!result.ok) throw new Error(result.reason)
    const cross = direction === 'horizontal' ? 'y' : 'x'
    expect(fixtureValue(result.nodes[0]).position[cross] + 305).toBe(
      fixtureValue(result.nodes[1]).position[cross] + 25,
    )
    expect(fixtureValue(result.nodes[2]).position[cross]).toBe(560)
    expect(arrangeProduction(nodes, wires, nodes, { direction })).toEqual(
      arrangeProduction(nodes, wires, nodes, { direction, groups: [] }),
    )
    if (direction === 'horizontal')
      expect(arrangeProduction(nodes, wires)).toEqual(
        arrangeProduction(nodes, wires, nodes, { direction }),
      )
  },
)

it('refuses nonfinite input outlines atomically when extreme dimensions overflow', () => {
  const nodes = [node('a', 1e308, 0, 1e308), node('b', 1e308, 0, 1e308)]
  const before = structuredClone(nodes)
  expect(
    arrangeProduction(nodes, [edge('a', 'b')], nodes, { direction: 'horizontal', groups: [] }),
  ).toEqual({ ok: false, reason: 'dimensions' })
  expect(nodes).toEqual(before)
})

it('refuses a generated rank whose outline overflows despite finite input outlines', () => {
  const nodes = ['a', 'b', 'c'].map(id => node(id, 0, 0, 8e307))
  const before = structuredClone(nodes)
  expect(arrangeProduction(nodes, [edge('a', 'b'), edge('b', 'c')])).toEqual({
    ok: false,
    reason: 'dimensions',
  })
  expect(nodes).toEqual(before)
})

it('checks horizontal selection bounds before obstacles when laying out vertically', () => {
  const upstream = node('a', 0, 1e308, 100, 1e308)
  const downstream = node('b')
  const nodes = [upstream, downstream]
  const edges = [edge('a', 'b')]
  const options = { direction: 'vertical' } as const
  const result = arrangeProduction(nodes, edges, nodes, options)
  if (!result.ok) throw new Error(result.reason)
  expect(result.nodes.map(({ position }) => position)).toEqual([
    { x: 0, y: 0 },
    { x: 0, y: 1e308 },
  ])

  const obstacle = { ...node('obstacle'), parentNode: 'parent', selected: false }
  const overflowing = [node('a', 1e308, 0, 1e308), downstream, obstacle]
  expect(arrangeProduction([...nodes, obstacle], edges, undefined, options)).toEqual({
    ok: false,
    reason: 'locked',
  })
  expect(arrangeProduction(overflowing, edges, undefined, options)).toEqual({
    ok: false,
    reason: 'dimensions',
  })
})

it('refuses a nonfinite obstacle shift atomically', () => {
  const obstacle = { ...node('obstacle', -9.5e307, 0, 1.79e308, 400), selected: false }
  const nodes = [node('a', -1e308, 0, 1e307), node('b', -1e308, 0, 1e307), obstacle]
  const before = structuredClone(nodes)
  expect(arrangeProduction(nodes, [edge('a', 'b')], nodes, { direction: 'vertical' })).toEqual({
    ok: false,
    reason: 'dimensions',
  })
  expect(nodes).toEqual(before)
})
