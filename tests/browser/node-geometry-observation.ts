import { portKey } from '../../src/common/utils/portAddress'
import type { GeometryInputSnapshot } from './geometry-input'
import { checkGeometryPosition } from './geometry-position'

const nodeSelector = '.react-flow__node'
const anchorSelector = '.react-flow__handle, svg[data-port-id], svg[data-port-direction]'

/** Require exactly one DOM match within the supplied scope. */
function only<T extends Element>(scope: ParentNode, selector: string, label: string) {
  const matches = scope.querySelectorAll<T>(selector)
  if (matches.length !== 1) throw new Error(`${label}: expected one, found ${matches.length}`)
  return matches[0]!
}

/** Read the visible screen rectangle and reject unusable geometry. */
function box(element: Element, label: string) {
  const { visibility, opacity } = getComputedStyle(element)
  const { left: x, top: y, width, height } = element.getBoundingClientRect()
  if (
    (visibility && visibility !== 'visible') ||
    opacity === '0' ||
    (element instanceof HTMLElement &&
      element.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false) ||
    ![x, y, width, height].every(Number.isFinite) ||
    width <= 0 ||
    height <= 0
  )
    throw new Error(`${label}: hidden, unmeasured or invalid rectangle`)
  return { x, y, width, height }
}

/** Read the React Flow viewport transform from the measured canvas. */
function readViewport(canvas: HTMLElement) {
  const element = only<HTMLElement>(canvas, '.react-flow__viewport', 'React Flow viewport')
  for (let parent: HTMLElement | null = element; parent; parent = parent.parentElement) {
    const { transform, translate, scale, rotate, perspective, zoom } = getComputedStyle(parent)
    const independent = [translate, scale, rotate, perspective]
    if (parent !== element) independent.push(transform)
    if (
      independent.some(value => value && value !== 'none') ||
      (zoom && zoom !== '1' && zoom !== 'normal')
    )
      throw new Error(
        `${parent === element ? 'Unsupported independent viewport transform' : 'Unsupported viewport ancestor transform'}: ${parent.tagName}.${parent.className}`,
      )
  }
  const { transform, transformOrigin } = getComputedStyle(element)
  if (element.offsetLeft || element.offsetTop || transformOrigin !== '0px 0px')
    throw new Error('Unsupported viewport origin; expected zero layout offset and transform origin')
  if (!transform || transform === 'none')
    throw new Error('React Flow viewport transform is missing')
  const { is2D, a, b, c, d, e, f } = new DOMMatrixReadOnly(transform)
  if (!is2D || ![a, e, f].every(Number.isFinite) || b !== 0 || c !== 0 || a !== d || a <= 0)
    throw new Error(`Unsupported viewport transform: ${transform}`)
  const canvasRect = box(canvas, 'React Flow canvas')
  const viewportRect = box(element, 'React Flow viewport')
  if (
    Math.abs(viewportRect.x - canvasRect.x - e) > 0.05 ||
    Math.abs(viewportRect.y - canvasRect.y - f) > 0.05
  )
    throw new Error(
      'Unsupported viewport origin; transformed origin differs from the canvas origin',
    )
  return { element, canvasRect, viewport: { x: e, y: f, zoom: a } }
}

/** Index observations by unique identity. */
function indexBy<T>(items: Iterable<T>, identity: (item: T) => string | null, label: string) {
  const indexed = new Map<string, T>()
  for (const item of items) {
    const id = identity(item)
    if (!id?.trim()) throw new Error(`${label}: blank identity`)
    if (indexed.has(id)) throw new Error(`${label}: duplicate ${id}`)
    indexed.set(id, item)
  }
  return indexed
}

/** Resolve a required identity or throw a labeled error. */
function requireIdentity<T>(items: Map<string, T>, id: string, label: string) {
  const item = items.get(id)
  if (!item) throw new Error(`${label}: missing ${id}`)
  return item
}

/** Read the routing identity and geometry of a rendered anchor. */
function readAnchor(element: Element, nodeId: string) {
  const wired = element.classList.contains('react-flow__handle')
  const routing = wired ? 'wired' : 'global'
  const portId = element.getAttribute(wired ? 'data-handleid' : 'data-port-id')
  const label = `Port ${portKey(nodeId, portId ?? '')}`
  const source = element.classList.contains('source')
  const target = element.classList.contains('target')
  const direction = wired
    ? source === target
      ? null
      : source
        ? 'output'
        : 'input'
    : element.getAttribute('data-port-direction')
  if (!portId?.trim() || (direction !== 'input' && direction !== 'output'))
    throw new Error(`${label}: missing or invalid ${routing} identity`)
  const side = direction === 'input' ? 'left' : 'right'
  if (
    wired &&
    (element.getAttribute('data-nodeid') !== nodeId ||
      element.getAttribute('data-handlepos') !== side)
  )
    throw new Error(`${label}: wired handle owner or side differs`)
  const circles = Array.from(element.children).filter(child => child.localName === 'circle')
  if (!wired && circles.length !== 1)
    throw new Error(`${label}: expected one global terminal circle`)
  if (!wired) {
    let ancestor: Element | null = element
    while (ancestor && !ancestor.matches(nodeSelector)) {
      if (getComputedStyle(ancestor).opacity === '0')
        throw new Error(`${label}: hidden global port`)
      ancestor = ancestor.parentElement
    }
  }
  const marker = wired ? element : circles[0]!
  return { portId, routing, direction, side, marker }
}

/** Identify a mismatch between the requested and rendered display mode. */
export class GeometryModeMismatch extends Error {}

/** Read one mounted React Flow frame against a validated current document inventory. */
export function readNodeGeometry(document: Document, input: GeometryInputSnapshot) {
  const canvas = only<HTMLElement>(document, '.react-flow', 'React Flow canvas')
  const { element, canvasRect, viewport } = readViewport(canvas)
  const { x, y, zoom } = viewport
  const { mode, inputManifest } = input
  const expectedNodes = new Map(inputManifest.nodes.map(node => [node.id, node]))
  const domNodes = indexBy(
    element.querySelectorAll(nodeSelector),
    node => node.getAttribute('data-id'),
    'Canvas nodes',
  )
  for (const id of expectedNodes.keys()) requireIdentity(domNodes, id, 'Canvas nodes')
  for (const id of domNodes.keys()) {
    if (!expectedNodes.has(id)) throw new Error(`Unexpected canvas nodes: ${id}`)
  }
  const domPorts = Array.from(element.querySelectorAll(anchorSelector), anchor => {
    const nodeId = anchor.closest(nodeSelector)?.getAttribute('data-id')
    if (!nodeId) throw new Error('Canvas port has no node wrapper identity')
    return { nodeId, port: readAnchor(anchor, nodeId) }
  })
  const ports = indexBy(
    domPorts,
    ({ nodeId, port }) => portKey(nodeId, port.portId),
    'Canvas ports',
  )
  const anchors = new Map<string, ReturnType<typeof readAnchor>[]>()
  for (const expected of inputManifest.ports) {
    const { nodeId, portId } = expected
    const key = portKey(nodeId, portId)
    const { port } = requireIdentity(ports, key, 'Canvas ports')
    ports.delete(key)
    if (port.routing !== expected.routing || port.direction !== expected.direction)
      throw new Error(
        `Port ${key}: expected ${expected.routing}/${expected.direction}, found ${port.routing}/${port.direction}`,
      )
    const current = anchors.get(nodeId) ?? []
    current.push(port)
    anchors.set(nodeId, current)
  }
  if (ports.size) throw new Error(`Unexpected canvas ports: ${Array.from(ports.keys()).join(', ')}`)

  const nodes = inputManifest.nodes.map(inputNode => {
    const { id, type, position: declaredPosition } = inputNode
    const node = domNodes.get(id)!
    const label = `Node ${id}`
    const types = Array.from(node.classList).filter(value => value.startsWith('react-flow__node-'))
    if (types.length !== 1 || types[0] !== `react-flow__node-${type}`)
      throw new Error(`${label}: expected ${type}, found ${types.join(', ')}`)
    const rect = box(node, label)
    const position = {
      x: (rect.x - canvasRect.x - x) / zoom,
      y: (rect.y - canvasRect.y - y) / zoom,
    }
    const { expected, axis } = checkGeometryPosition(inputNode, expectedNodes, position)
    if (axis)
      throw new Error(
        `${label}: flow position ${position.x},${position.y}; expected ${expected.x},${expected.y}`,
      )
    const article = only(node, 'article[data-display-mode]', `${label} frame`)
    if (article.getAttribute('data-display-mode') !== mode)
      throw new GeometryModeMismatch(
        `${label}: DOM mode ${article.getAttribute('data-display-mode')}; expected ${mode}`,
      )
    const frame = box(article, `${label} frame`)
    /** Convert a screen point to coordinates relative to the measured rectangle. */
    const relative = (screenX: number, screenY: number) => ({
      x: (screenX - rect.x) / zoom,
      y: (screenY - rect.y) / zoom,
    })
    /** Remove viewport zoom from measured dimensions. */
    const size = ({ width, height }: typeof rect) => ({
      width: width / zoom,
      height: height / zoom,
    })
    return {
      id,
      type,
      declaredPosition,
      position,
      outer: size(rect),
      frame: { ...relative(frame.x, frame.y), ...size(frame) },
      anchors: (anchors.get(id) ?? []).map(({ marker, ...port }) => {
        const { x, y, width, height } = box(marker, `${label} port ${port.portId}`)
        return { ...port, center: relative(x + width / 2, y + height / 2) }
      }),
    }
  })
  return {
    mode,
    viewport,
    canvasRect,
    nodes,
    environment: {
      userAgent: navigator.userAgent,
      language: navigator.language,
      devicePixelRatio: window.devicePixelRatio,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      visualScale: window.visualViewport?.scale,
      locale: document.documentElement.lang,
      theme: canvas.closest('[data-theme]')?.getAttribute('data-theme') ?? null,
    },
  }
}
