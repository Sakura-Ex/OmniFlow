import type { LPRequest, LPResponse } from '@/common/types/lp'
import { readCalculationResponse } from './calculationClient'

/** Submit one isolated calculation, retaining cancellation through response-body reading.
 * The caller owns the overall run budget. Validation and body reading remain inside
 * this lifetime so cancellation also covers responses received only in part.
 * @param request - Exact request identity and bounded solver options.
 * @param options - Run cancellation and optional transport configuration.
 * @param options.signal - Caller-owned run lifetime.
 * @param options.timeoutMs - HTTP deadline, defaulting to the submitted solver budget.
 * @param options.backendUrl - Optional explicit backend origin.
 * @param options.fetch - Optional HTTP adapter for deterministic transport tests.
 * @returns Validated solver evidence bound to the exact submitted request.
 */
export async function requestCalculation(
  request: LPRequest,
  options: {
    signal: AbortSignal
    timeoutMs?: number
    backendUrl?: string
    fetch?: typeof fetch
  },
): Promise<LPResponse> {
  options.signal.throwIfAborted()
  const backend =
    options.backendUrl ??
    (import.meta.env.VITE_BACKEND_URL || `http://${window.location.hostname}:7998`)
  const send = options.fetch ?? fetch
  const body = JSON.stringify(request)
  // Bind verification and cancellation to the wire snapshot, even if the caller
  // changes its model while headers or the response body are still arriving.
  const submittedRequest = JSON.parse(body) as LPRequest
  const controller = new AbortController()
  let submitted = false,
    cancelled = false
  /** Request server cancellation once for a submitted calculation. */
  const cancelQueued = () => {
    if (!submitted || cancelled) return
    cancelled = true
    // Never reuse the aborted POST signal: queued work must still be removable.
    void (async () => {
      try {
        await send(
          `${backend}/api/calculate?request_id=${encodeURIComponent(submittedRequest.request_id)}`,
          { method: 'DELETE', signal: AbortSignal.timeout(2000) },
        )
      } catch {
        /* Best effort; dispatched native work remains solver-budget bounded. */
      }
    })()
  }
  /** Abort the local request and attempt server cancellation if it was submitted. */
  const abort = () => {
    controller.abort(options.signal.reason)
    cancelQueued()
  }
  options.signal.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(
    () => {
      controller.abort(new DOMException('Calculation request timed out', 'TimeoutError'))
      cancelQueued()
    },
    Math.ceil(options.timeoutMs ?? submittedRequest.solver_options.time_limit_ms),
  )
  try {
    options.signal.throwIfAborted()
    submitted = true
    const response = await send(`${backend}/api/calculate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: controller.signal,
    })
    const evidence = await readCalculationResponse(response, submittedRequest)
    controller.signal.throwIfAborted()
    return evidence
  } catch (failure) {
    cancelQueued()
    controller.signal.throwIfAborted()
    throw failure
  } finally {
    clearTimeout(timer)
    options.signal.removeEventListener('abort', abort)
  }
}
