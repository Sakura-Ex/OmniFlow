import { fixtureValue } from '../../../fixtures/assertions'
import { describe, expect, it } from 'vitest'
import type { Node } from 'reactflow'
import { arrangeNodes, type ManualLayoutAction } from './manualLayout'

/**
 * Create a measured layout node with explicit selection.
 * @param id - Stable canvas node identity.
 * @param x - Horizontal canvas position.
 * @param y - Vertical canvas position.
 * @param width - Measured node width in canvas units.
 * @param height - Measured node height in canvas units.
 * @param selected - Whether manual layout includes the node.
 * @returns A measured node fixture.
 */
const node = (
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  selected = true,
): Node & { width: number; height: number } => ({
  id,
  position: { x, y },
  width,
  height,
  selected,
  data: { value: id },
})

describe('manual layout', () => {
  it.each<[ManualLayoutAction, 'x' | 'y', number[]]>([
    ['left', 'x', [-20, -20]],
    ['center', 'x', [80, 60]],
    ['right', 'x', [180, 140]],
    ['top', 'y', [10, 10]],
    ['middle', 'y', [90, 75]],
    ['bottom', 'y', [170, 140]],
  ])('aligns %s using unequal measured outlines', (action, axis, expected) => {
    const nodes = [
      node('a', -20, 10, 40, 50),
      node('b', 140, 140, 80, 80),
      node('other', 800, 700, 120, 120, false),
    ]
    const result = arrangeNodes(nodes, action)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.nodes.slice(0, 2).map(n => n.position[axis])).toEqual(expected)
    expect(result.nodes[2]).toBe(nodes[2])
    result.nodes.forEach((n, index) => expect(n.data).toBe(fixtureValue(nodes[index]).data))
    expect(fixtureValue(nodes[0]).position).toEqual({ x: -20, y: 10 })
  })

  it.each(['horizontal', 'vertical'] as const)(
    'distributes %s by equal outer gaps, retaining order and span',
    action => {
      const nodes = [
        node('a', 0, 0, 40, 40),
        node('b', 60, 60, 80, 80),
        node('c', 300, 300, 120, 120),
      ]
      const result = arrangeNodes(nodes, action)
      if (!result.ok) throw new Error(result.reason)
      const axis = action === 'horizontal' ? 'x' : 'y'
      expect(result.nodes.map(n => n.position[axis])).toEqual([0, 130, 300])
    },
  )

  it('rejects insufficient space without moving or expanding the selection', () => {
    const nodes = [node('a', 0, 0, 100, 80), node('b', 30, 10, 100, 80), node('c', 60, 20, 100, 80)]
    expect(arrangeNodes(nodes, 'horizontal')).toEqual({ ok: false, reason: 'space' })
    expect(nodes.map(n => n.position.x)).toEqual([0, 30, 60])
  })

  it('rejects an incomplete selection, unmeasured node or fixed node atomically', () => {
    const nodes = [node('a', 0, 0, 100, 80), node('b', 200, 200, 100, 80)]
    expect(arrangeNodes(nodes, 'horizontal')).toEqual({ ok: false, reason: 'selection' })
    expect(
      arrangeNodes(
        [{ ...fixtureValue(nodes[0]), width: undefined }, fixtureValue(nodes[1])],
        'left',
      ),
    ).toEqual({
      ok: false,
      reason: 'dimensions',
    })
    expect(
      arrangeNodes(
        [{ ...fixtureValue(nodes[0]), draggable: false }, fixtureValue(nodes[1])],
        'left',
      ),
    ).toEqual({
      ok: false,
      reason: 'locked',
    })
  })

  it.each([
    { x: NaN, y: 0 },
    { x: 0, y: Infinity },
  ])('rejects a nonfinite selection position %j', ({ x, y }) => {
    const nodes = [node('a', x, y, 100, 80), node('b', 0, 0, 100, 80)]
    expect(arrangeNodes(nodes, 'left')).toEqual({ ok: false, reason: 'dimensions' })
  })

  it.each<ManualLayoutAction>([
    'left',
    'center',
    'right',
    'horizontal',
    'top',
    'middle',
    'bottom',
    'vertical',
  ])('rejects overflowing outlines for %s without changing the graph', action => {
    const nodes = [
      node('a', 1e308, 1e308, 1e308, 1e308),
      node('b', 0, 0, 10, 10),
      node('c', 20, 20, 10, 10),
    ]
    const before = structuredClone(nodes)
    expect(arrangeNodes(nodes, action)).toEqual({ ok: false, reason: 'dimensions' })
    expect(nodes).toEqual(before)
  })

  it.each(['left', 'top'] as const)(
    'allows an overflowing outline on the other axis for %s',
    action => {
      const extreme =
        action === 'left'
          ? node('extreme', 20, 1e308, 100, 1e308)
          : node('extreme', 1e308, 20, 1e308, 100)
      const anchor = node('anchor', 0, 0, 100, 100)
      const nodes = [extreme, anchor]
      const before = structuredClone(nodes)
      const position = action === 'left' ? { x: 0, y: 1e308 } : { x: 1e308, y: 0 }

      expect(arrangeNodes(nodes, action)).toEqual({
        ok: true,
        nodes: [{ ...extreme, position }, anchor],
      })
      expect(nodes).toEqual(before)
    },
  )

  it.each<ManualLayoutAction>(['center', 'middle', 'horizontal', 'vertical'])(
    'rejects intermediate arithmetic overflow for %s even with finite outlines',
    action => {
      const distribute = action === 'horizontal' || action === 'vertical'
      const nodes = distribute
        ? [
            node('a', -1e308, -1e308, 10, 10),
            node('b', 0, 0, 10, 10),
            node('c', 1e308, 1e308, 10, 10),
          ]
        : [node('a', 1e308, 1e308, 10, 10), node('b', 1.5e308, 1.5e308, 10, 10)]
      const before = structuredClone(nodes)
      expect(arrangeNodes(nodes, action)).toEqual({ ok: false, reason: 'space' })
      expect(nodes).toEqual(before)
    },
  )
})
