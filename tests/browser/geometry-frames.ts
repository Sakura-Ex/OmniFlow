import type { GeometryInputSnapshot } from './geometry-input'
import { GeometryModeMismatch, readNodeGeometry } from './node-geometry-observation'

export type NodeGeometryFrame = ReturnType<typeof readNodeGeometry>

const stabilityCssPx = 0.05
const frameLimit = 120
const timeLimitMs = 5000

function coordinates({ nodes }: NodeGeometryFrame) {
  return nodes.flatMap(({ position, outer, frame, anchors }) => [
    ...Object.values(position),
    ...Object.values(outer),
    ...Object.values(frame),
    ...anchors.flatMap(({ center }) => Object.values(center)),
  ])
}

interface FrameObservation {
  framesObserved: number
  firstValidFrame?: number
  frame?: NodeGeometryFrame
  issue?: string
}

/** Wait for fonts, then accept three consecutive complete frames within the stability tolerance. */
export function stableNodeGeometry(document: Document, input: GeometryInputSnapshot) {
  return new Promise<FrameObservation>(resolve => {
    const result: FrameObservation = { framesObserved: 0 }
    const recent: number[][] = []
    let conditions: string | undefined
    let pendingFrame: number | undefined
    let done = false
    let lastIssue = 'Waiting for document fonts or animation frames'
    const finish = (issue?: string) => {
      done = true
      if (pendingFrame !== undefined) cancelAnimationFrame(pendingFrame)
      clearTimeout(timeout)
      document.removeEventListener('visibilitychange', checkVisibility)
      resolve({ ...result, issue })
    }
    const checkVisibility = () => {
      if (document.visibilityState !== 'visible') finish('Keep the browser tab visible')
      return !done
    }
    const noStableGeometry = () => finish(`No stable geometry: ${lastIssue}`)
    const deadline = performance.now() + timeLimitMs
    const timeout = setTimeout(noStableGeometry, timeLimitMs)
    const sample = () => {
      pendingFrame = undefined
      if (!checkVisibility()) return
      if (performance.now() >= deadline) return noStableGeometry()
      result.framesObserved++
      try {
        if (document.fonts?.status === 'loading') throw new Error('Document fonts are loading')
        const frame = readNodeGeometry(document, input)
        if (performance.now() >= deadline)
          return finish('Geometry measurement exceeded five seconds')
        const observed = JSON.stringify([frame.viewport, frame.canvasRect, frame.environment])
        if (conditions !== undefined && conditions !== observed) {
          finish('Viewport, canvas rectangle or browser conditions changed during capture')
          return
        }
        conditions = observed
        result.firstValidFrame ??= result.framesObserved
        result.frame = frame
        // The sampler validates and orders every identity against the same input inventory.
        const values = coordinates(frame)
        recent.push(values)
        if (recent.length > 3) recent.shift()
        const stable =
          recent.length === 3 &&
          values.every((_, i) => {
            const samples = recent.map(metrics => metrics[i]!)
            return Math.max(...samples) <= Math.min(...samples) + stabilityCssPx
          })
        lastIssue = 'Node geometry has not settled across three consecutive frames'
        if (performance.now() >= deadline)
          return finish('Geometry measurement exceeded five seconds')
        if (stable) {
          finish()
          return
        }
      } catch (error) {
        recent.length = 0
        lastIssue = String(error)
        if (error instanceof GeometryModeMismatch && result.frame) return finish(lastIssue)
      }
      if (result.framesObserved >= frameLimit) noStableGeometry()
      else pendingFrame = requestAnimationFrame(sample)
    }
    if (!checkVisibility()) return
    document.addEventListener('visibilitychange', checkVisibility)
    void Promise.resolve(document.fonts?.ready).then(
      () => {
        if (!done) pendingFrame = requestAnimationFrame(sample)
      },
      error => {
        if (!done) finish(`Document fonts could not settle: ${String(error)}`)
      },
    )
  })
}
