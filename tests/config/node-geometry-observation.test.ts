// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import ReactFlow, { Handle, Position, type Node } from 'reactflow'
import { GlobalPortIcon } from '../../src/features/canvas/components/nodes/GlobalPortIcon'
import { NodeFrame } from '../../src/features/canvas/components/nodes/NodeFrame'
import { readNodeGeometry } from '../browser/node-geometry-observation'
import type { GeometryInputSnapshot } from '../browser/geometry-input'
import { mount, required } from '../helpers/reactDom'

const nodeId = 'dense-node-1'
const position = { x: 100, y: 80 }
const input = {
  mode: 'compact',
  normalizedDocumentKey: 'validated-fixture',
  inputManifest: {
    nodes: [{ id: nodeId, type: 'recipeNode', position, parentNode: undefined }],
    ports: [
      { nodeId, portId: 'in-wired', direction: 'input', routing: 'wired', resourceId: 'item:ore' },
      {
        nodeId,
        portId: 'out-global',
        direction: 'output',
        routing: 'global',
        resourceId: 'item:ore',
      },
    ],
    edges: [],
  },
} satisfies GeometryInputSnapshot

const nodeTypes = {
  /** Render the test recipe frame and its handles. */
  recipeNode: () =>
    createElement(NodeFrame, {
      mode: 'compact',
      children: [
        createElement(Handle, {
          key: 'wire',
          id: 'in-wired',
          type: 'target',
          position: Position.Left,
        }),
        createElement(GlobalPortIcon, { key: 'radio', portId: 'out-global', direction: 'output' }),
      ],
    }),
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      /** Capture the observer callback for synthetic resize events. */
      constructor(private notify: ResizeObserverCallback) {}
      /** Notify the harness about the supplied element immediately. */
      observe(target: Element) {
        this.notify([{ target }] as ResizeObserverEntry[], this as unknown as ResizeObserver)
      }
      /** Accept release of a single synthetic observer target. */
      unobserve() {}
      /** Accept teardown of the synthetic observer. */
      disconnect() {}
    },
  )
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m22 = 1
      is2D = true
      a = 1
      b = 0
      c = 0
      d = 1
      e = 0
      f = 0
      /** Parse a CSS matrix into the fields read by the harness. */
      constructor(transform: string) {
        const values = /^matrix\((.+)\)$/.exec(transform)?.[1]?.split(',').map(Number)
        if (values) [this.a, this.b, this.c, this.d, this.e, this.f] = values
      }
    },
  )
})

afterEach(() => vi.restoreAllMocks())

/** Mount the measured graph with optional node parenting. */
function renderFlow(withParent = false) {
  const graph: Node[] = [{ id: nodeId, type: 'recipeNode', position, data: {} }]
  if (withParent) {
    graph[0]!.parentNode = 'node-parent'
    graph.unshift({ id: 'node-parent', type: 'recipeNode', position: { x: -50, y: 40 }, data: {} })
  }
  mount(createElement(ReactFlow, { nodes: graph, nodeTypes }))
  const canvas = required<HTMLElement>('.react-flow')
  const viewport = required<HTMLElement>('.react-flow__viewport')
  const node = required<HTMLElement>('[data-id="dense-node-1"]')
  const frame = node.querySelector<HTMLElement>('article[data-display-mode]')!
  const wire = node.querySelector<HTMLElement>('.react-flow__handle')!
  const icon = node.querySelector<SVGSVGElement>('svg[data-port-id]')!
  const circle = icon.querySelector<SVGCircleElement>('circle')!
  viewport.style.transformOrigin = '0px 0px'
  /** Install deterministic DOM rectangles and viewport transforms. */
  const applyLayout = (transform: string, rectangles: number[][]) => {
    viewport.style.transform = transform
    ;[canvas, viewport, node, frame, wire, icon, circle].forEach((element, index) => {
      const rect = new DOMRect(...rectangles[index]!)
      vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(rect)
    })
  }
  applyLayout('matrix(0.5, 0, 0, 0.5, 30, -20)', [
    [100, 50, 800, 600],
    [130, 30, 400, 300],
    [180, 70, 240, 100],
    [181, 72, 238, 96],
    [178, 76, 6, 6],
    [416, 92, 8, 8],
    [419, 93, 6, 6],
  ])
  return { canvas, viewport, node, frame, wire, icon, circle, applyLayout }
}

it('measures the mounted node, frame, wired handle and off-center global circle across viewports', () => {
  const { applyLayout } = renderFlow()
  const first = readNodeGeometry(document, input)
  expect(first.viewport).toEqual({ x: 30, y: -20, zoom: 0.5 })
  expect(first.nodes).toEqual([
    {
      id: nodeId,
      type: 'recipeNode',
      declaredPosition: position,
      position,
      outer: { width: 480, height: 200 },
      frame: { x: 2, y: 4, width: 476, height: 192 },
      anchors: [
        {
          portId: 'in-wired',
          routing: 'wired',
          direction: 'input',
          side: 'left',
          center: { x: 2, y: 18 },
        },
        {
          portId: 'out-global',
          routing: 'global',
          direction: 'output',
          side: 'right',
          center: { x: 484, y: 52 },
        },
      ],
    },
  ])
  applyLayout('matrix(1, 0, 0, 1, -40, 20)', [
    [20, 10, 900, 700],
    [-20, 30, 900, 700],
    [80, 110, 480, 200],
    [82, 114, 476, 192],
    [76, 122, 12, 12],
    [552, 154, 16, 16],
    [558, 156, 12, 12],
  ])
  const second = readNodeGeometry(document, input)
  expect(second.viewport).toEqual({ x: -40, y: 20, zoom: 1 })
  expect(second.nodes).toEqual(first.nodes)
})

it('checks absolute wrapper positions for children while keeping their persisted local positions', () => {
  const { node, frame, wire, icon, circle } = renderFlow(true)
  for (const child of [node, frame, wire, icon, circle]) {
    const box = child.getBoundingClientRect()
    vi.mocked(child.getBoundingClientRect).mockReturnValue(
      new DOMRect(box.x - 25, box.y + 20, box.width, box.height),
    )
  }
  const parent = required<HTMLElement>('[data-id="node-parent"]')
  const parentMarkers = parent.querySelectorAll('article, .react-flow__handle, circle')
  for (const marker of [parent, ...parentMarkers]) {
    vi.spyOn(marker, 'getBoundingClientRect').mockReturnValue(new DOMRect(105, 50, 240, 100))
  }
  const current = structuredClone<GeometryInputSnapshot>(input)
  current.inputManifest.nodes[0]!.parentNode = 'node-parent'
  const parentPosition = { x: -50, y: 40 }
  const parentNode = {
    ...input.inputManifest.nodes[0]!,
    id: 'node-parent',
    position: parentPosition,
  }
  current.inputManifest.nodes.unshift(parentNode)
  current.inputManifest.ports.push(
    ...input.inputManifest.ports.map(port => ({ ...port, nodeId: 'node-parent' })),
  )
  const result = readNodeGeometry(document, current)
  expect(result.nodes[1]).toMatchObject({ declaredPosition: position, position: { x: 50, y: 120 } })
})

it.each<[string, (flow: ReturnType<typeof renderFlow>) => void]>([
  ['missing dense-node-1', ({ node }) => node.remove()],
  ['duplicate dense-node-1', ({ node }) => node.after(node.cloneNode(false))],
  [
    'Unexpected canvas nodes: stray',
    ({ node }) => {
      const extra = node.cloneNode(false) as HTMLElement
      extra.dataset.id = 'stray'
      node.after(extra)
    },
  ],
  ['Canvas ports: missing', ({ wire }) => wire.remove()],
  ['Canvas ports: duplicate', ({ wire }) => wire.after(wire.cloneNode())],
  [
    'Unexpected canvas ports',
    ({ wire }) => {
      const extra = wire.cloneNode() as HTMLElement
      extra.dataset.handleid = 'stray'
      wire.after(extra)
    },
  ],
  ['invalid wired identity', ({ wire }) => wire.classList.add('source')],
  ['wired handle owner or side differs', ({ wire }) => wire.setAttribute('data-nodeid', 'stray')],
  ['expected one global terminal circle', ({ circle }) => circle.remove()],
  ['invalid global identity', ({ icon }) => icon.removeAttribute('data-port-id')],
  [
    'hidden global port',
    ({ icon }) => {
      icon.style.opacity = '0'
    },
  ],
  [
    'hidden, unmeasured or invalid rectangle',
    ({ node }) => {
      node.style.visibility = 'hidden'
    },
  ],
  [
    'hidden, unmeasured or invalid rectangle',
    ({ circle }) => {
      vi.mocked(circle.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, NaN, 0))
    },
  ],
  [
    'DOM mode detailed; expected compact',
    ({ frame }) => {
      frame.dataset.displayMode = 'detailed'
    },
  ],
  [
    'Unsupported viewport transform',
    ({ viewport }) => {
      viewport.style.transform = 'matrix(1, 0, 0, 2, 0, 0)'
    },
  ],
  [
    'React Flow canvas: expected one, found 0',
    ({ canvas }) => canvas.classList.remove('react-flow'),
  ],
  ['React Flow viewport: expected one, found 0', ({ viewport }) => viewport.remove()],
  [
    'Unsupported independent viewport transform',
    ({ viewport }) => {
      viewport.style.scale = '2'
    },
  ],
  [
    'Unsupported viewport origin',
    ({ viewport }) => {
      viewport.style.transformOrigin = '50% 50%'
    },
  ],
  [
    'Unsupported viewport ancestor transform',
    ({ canvas }) => {
      canvas.style.transform = 'scale(2)'
    },
  ],
])('rejects incomplete or inconsistent mounted geometry: %s', (issue, corrupt) => {
  corrupt(renderFlow())
  expect(() => readNodeGeometry(document, input)).toThrow(issue)
})
