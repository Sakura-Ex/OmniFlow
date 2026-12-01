import { expect, it } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import { inspectionViewport } from './inspectionViewport'
import type { Node, Rect, Viewport } from 'reactflow'
import { groupFrames } from '@/features/canvas/groupFrames'

/** Check all edges against the actual usable screen rectangle.
 * @param rect - Canvas-space outline being fitted.
 * @param viewport - Computed canvas transform.
 * @param area - Unobscured screen-space area.
 */
function expectInside(rect: Rect, viewport: Viewport, area: Rect) {
  expect(rect.x * viewport.zoom + viewport.x).toBeGreaterThanOrEqual(area.x)
  expect((rect.x + rect.width) * viewport.zoom + viewport.x).toBeLessThanOrEqual(
    area.x + area.width,
  )
  expect(rect.y * viewport.zoom + viewport.y).toBeGreaterThanOrEqual(area.y)
  expect((rect.y + rect.height) * viewport.zoom + viewport.y).toBeLessThanOrEqual(
    area.y + area.height,
  )
}

it('keeps measured network members inside the canvas area unobscured by the inspector', () => {
  const nodes = [
    { id: 'a', data: {}, position: { x: -100, y: 20 }, width: 200, height: 300 },
    { id: 'b', data: {}, position: { x: 500, y: 500 }, width: 200, height: 300 },
  ]
  const area = { x: 16, y: 84, width: 600, height: 450 }
  const viewport = fixtureValue(inspectionViewport(nodes, area))
  for (const node of nodes) {
    expect(node.position.x * viewport.zoom + viewport.x).toBeGreaterThanOrEqual(area.x)
    expect((node.position.x + node.width) * viewport.zoom + viewport.x).toBeLessThanOrEqual(
      area.x + area.width,
    )
    expect(node.position.y * viewport.zoom + viewport.y).toBeGreaterThanOrEqual(area.y)
    expect((node.position.y + node.height) * viewport.zoom + viewport.y).toBeLessThanOrEqual(
      area.y + area.height,
    )
  }
  expect(inspectionViewport(nodes, { ...area, width: 0 })).toBeUndefined()
})

it('fits complete group title/border outlines below the top menu along with measured members', () => {
  const nodes = [
    { id: 'a', data: {}, position: { x: -200, y: 0 }, width: 300, height: 600 },
    { id: 'b', data: {}, position: { x: 400, y: 100 }, width: 200, height: 100 },
  ]
  const frames = groupFrames([{ id: 'g', name: 'Complete title', nodeIds: ['a', 'b'] }], nodes)
  const outlines = frames.map(({ x, y, width, height }) => ({ x, y, width, height }))
  const area = { x: 16, y: 100, width: 800, height: 500 }
  const before = structuredClone({ nodes, outlines, area })
  const viewport = fixtureValue(inspectionViewport(nodes, area, outlines))
  expect(viewport).toBeDefined()
  for (const outline of outlines) expectInside(outline, viewport, area)
  for (const node of nodes)
    expectInside({ ...node.position, width: node.width, height: node.height }, viewport, area)
  expect({ nodes, outlines, area }).toEqual(before)
})

it('unions overlapping extra outlines and preserves the original two-argument behavior without frames', () => {
  const nodes = [
    { id: 'a', data: {}, position: { x: 0, y: 0 }, width: 100, height: 80 },
    { id: 'b', data: {}, position: { x: 300, y: 100 }, width: 100, height: 80 },
  ]
  const area = { x: 20, y: 90, width: 800, height: 500 }
  expect(inspectionViewport(nodes, area, [])).toEqual(inspectionViewport(nodes, area))
  const outlines = [
    { x: -100, y: -100, width: 400, height: 400 },
    { x: 100, y: -50, width: 500, height: 300 },
  ]
  const viewport = fixtureValue(inspectionViewport(nodes, area, outlines))
  outlines.forEach(outline => expectInside(outline, viewport, area))
})

it('requires a real measured visible member even when an extra frame is available', () => {
  const area = { x: 0, y: 80, width: 600, height: 400 },
    outlines = [{ x: 0, y: 0, width: 400, height: 300 }]
  expect(inspectionViewport([], area, outlines)).toBeUndefined()
  expect(
    inspectionViewport(
      [{ id: 'a', data: {}, position: { x: 0, y: 0 }, width: undefined, height: 80 }],
      area,
      outlines,
    ),
  ).toBeUndefined()
  expect(
    inspectionViewport(
      [{ id: 'a', data: {}, hidden: true, position: { x: 0, y: 0 }, width: 100, height: 80 }],
      area,
      outlines,
    ),
  ).toBeUndefined()
})

it('ignores unusable members but retains absolute parent coordinates and valid measured members', () => {
  const area = { x: 0, y: 80, width: 600, height: 400 }
  const valid: Node = {
    id: 'valid',
    data: {},
    position: { x: 100, y: 100 },
    width: 100,
    height: 80,
  }
  const invalid: Node[] = [
    { ...valid, id: 'negative', width: -1 },
    { ...valid, id: 'nan', position: { x: NaN, y: 0 } },
    { ...valid, id: 'infinite', height: Infinity },
    { ...valid, id: 'local', parentNode: 'p', position: { x: -50000, y: 0 } },
  ]
  expect(inspectionViewport([valid, ...invalid], area)).toEqual(inspectionViewport([valid], area))
  const parented = {
    ...valid,
    parentNode: 'p',
    position: { x: -50000, y: -50000 },
    positionAbsolute: { x: 100, y: 100 },
  }
  expect(inspectionViewport([parented], area)).toEqual(inspectionViewport([valid], area))
})

it.each([
  { x: NaN, y: 0, width: 100, height: 100 },
  { x: 0, y: Infinity, width: 100, height: 100 },
  { x: 0, y: 0, width: 0, height: 100 },
  { x: 0, y: 0, width: 100, height: -1 },
  { x: 1e308, y: 0, width: 1e308, height: 100 },
])('rejects an invalid area or explicitly requested outline: %j', invalid => {
  const nodes = [{ id: 'a', data: {}, position: { x: 0, y: 0 }, width: 100, height: 80 }]
  expect(inspectionViewport(nodes, invalid)).toBeUndefined()
  expect(
    inspectionViewport(nodes, { x: 0, y: 80, width: 600, height: 400 }, [invalid]),
  ).toBeUndefined()
})

it('rejects overflowing envelopes and keeps the original zoom clamps for valid bounds', () => {
  const area = { x: 0, y: 80, width: 600, height: 400 }
  const nodes = [
    { id: 'a', data: {}, position: { x: -1e308, y: 0 }, width: 100, height: 80 },
    { id: 'b', data: {}, position: { x: 1e308, y: 0 }, width: 100, height: 80 },
  ]
  expect(inspectionViewport(nodes, area)).toBeUndefined()
  const oversized = fixtureValue(nodes[0])
  const invalid = fixtureValue(nodes[1])
  expect(inspectionViewport([invalid], area)).toBeUndefined()
  expect(
    inspectionViewport([{ ...oversized, position: { x: 0, y: 0 }, width: 100000 }], area)?.zoom,
  ).toBe(0.08)
  expect(
    inspectionViewport([{ ...oversized, position: { x: 0, y: 0 }, width: 1, height: 1 }], area)
      ?.zoom,
  ).toBe(1)
})
