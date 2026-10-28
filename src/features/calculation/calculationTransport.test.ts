import { afterEach, describe, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import models from '../../../fixtures/diagnostics/models.json'
import { requestCalculation } from './calculationTransport'
import responses from '../../../fixtures/diagnostics/responses.json'
import { LPRequestSchema, LPResponseSchema } from '@/common/types/lp'

const request = (id = 'queued/request') => LPRequestSchema.parse({ ...fixtureValue(models[0]).original, request_id: id })
const backendUrl = 'http://solver.test'
const evidence = (id = 'queued/request') => LPResponseSchema.parse({ ...fixtureValue(responses[0]).original,
  request_id: id, document_revision: request().document_revision, compiler_fingerprint: request().compiler_fingerprint, model_stats: null })
const pendingFetch = () => vi.fn<typeof fetch>((_url, init) => init?.method === 'DELETE'
  ? Promise.resolve(Response.json({ cancelled: true }))
  : new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true })))

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('calculation HTTP lifetime', () => {
  it.each([
    ['queued/request', 'queued%2Frequest'],
    [' space / 空格 ', '%20space%20%2F%20%E7%A9%BA%E6%A0%BC%20'],
    ['literal%2F?query#fragment', 'literal%252F%3Fquery%23fragment'],
    ['line\nbreak', 'line%0Abreak'],
    ['.', '.'],
    ['..', '..'],
    ['a/../b', 'a%2F..%2Fb'],
  ])('cancels queued identity %j with encoding and an independent signal', async (id, encoded) => {
    const controller = new AbortController(), send = pendingFetch()
    const outcome = requestCalculation(request(id), { backendUrl, signal: controller.signal, fetch: send })
    controller.abort()
    await expect(outcome).rejects.toMatchObject({ name: 'AbortError' })
    expect(send).toHaveBeenCalledTimes(2)
    const cancellation = send.mock.calls[1]
    if (!cancellation) throw new Error('Expected a cancellation request')
    expect(cancellation[0]).toBe(`http://solver.test/api/calculate?request_id=${encoded}`)
    expect(cancellation[1]?.method).toBe('DELETE')
    expect(cancellation[1]?.signal?.aborted).toBe(false)
  })

  it('releases run listeners and timeout after the full response completes', async () => {
    vi.useFakeTimers()
    const controller = new AbortController(), remove = vi.spyOn(controller.signal, 'removeEventListener')
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(evidence()))
    const response = await requestCalculation(request(), { backendUrl, signal: controller.signal, fetch: send })
    expect(response).toEqual(evidence())
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    expect(vi.getTimerCount()).toBe(0)
    controller.abort()
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('only cancels the active identity when one run submits consecutive requests', async () => {
    const controller = new AbortController(), pending = pendingFetch()
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(evidence('first'))).mockImplementation(pending)
    await requestCalculation(request('first'), { backendUrl, signal: controller.signal, fetch: send })
    const second = requestCalculation(request('second'), { backendUrl, signal: controller.signal, fetch: send })
    controller.abort()
    await expect(second).rejects.toThrow()
    expect(send.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([url]) => url)).toEqual(['http://solver.test/api/calculate?request_id=second'])
  })

  it('cleans up on transport failure and attempts to release possibly queued work', async () => {
    vi.useFakeTimers()
    const controller = new AbortController(), remove = vi.spyOn(controller.signal, 'removeEventListener')
    const send = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(Response.json({ cancelled: false }))
    await expect(requestCalculation(request(), { backendUrl, signal: controller.signal, fetch: send })).rejects.toThrow('offline')
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    expect(vi.getTimerCount()).toBe(0)
    controller.abort()
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('times out and cancels the queued identity without cancelling the caller run', async () => {
    vi.useFakeTimers()
    const controller = new AbortController(), send = pendingFetch()
    const outcome = requestCalculation(request(), { backendUrl, signal: controller.signal, timeoutMs: 20, fetch: send })
    const rejection = expect(outcome).rejects.toMatchObject({ name: 'TimeoutError' })
    await vi.advanceTimersByTimeAsync(20)
    await rejection
    expect(controller.signal.aborted).toBe(false)
    expect(send.mock.calls[1][1]?.method).toBe('DELETE')
    expect(send.mock.calls[1][1]?.signal?.aborted).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['abort', 'timeout'])('retains %s after headers while the response body is still arriving', async mode => {
    if (mode === 'timeout') vi.useFakeTimers()
    const controller = new AbortController()
    let headersReceived!: () => void
    const headers = new Promise<void>(resolve => { headersReceived = resolve })
    const send = vi.fn<typeof fetch>((_url, init) => {
      if (init?.method === 'DELETE') return Promise.resolve(Response.json({ cancelled: false }))
      return Promise.resolve(new Response(new ReadableStream({ start(stream) {
        init?.signal?.addEventListener('abort', () => stream.error(init.signal!.reason), { once: true })
        headersReceived()
      } })))
    })
    const outcome = requestCalculation(request(), { backendUrl, signal: controller.signal, timeoutMs: 20, fetch: send })
    await headers
    const rejection = expect(outcome).rejects.toMatchObject({ name: mode === 'abort' ? 'AbortError' : 'TimeoutError' })
    if (mode === 'abort') controller.abort()
    else await vi.advanceTimersByTimeAsync(20)
    await rejection
    expect(send.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(1)
  })

  it('does not submit or cancel a run that was already aborted', async () => {
    const controller = new AbortController(), send = pendingFetch()
    controller.abort()
    await expect(requestCalculation(request(), { backendUrl, signal: controller.signal, fetch: send })).rejects.toThrow()
    expect(send).not.toHaveBeenCalled()
  })

  it('validates response identity before releasing its request lifetime', async () => {
    const controller = new AbortController(), remove = vi.spyOn(controller.signal, 'removeEventListener')
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(evidence('wrong'))).mockResolvedValue(Response.json({ cancelled: false }))
    await expect(requestCalculation(request(), { backendUrl, signal: controller.signal, fetch: send })).rejects.toThrow('identity')
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    controller.abort()
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('rejects malformed response bodies and cleans up the request listener', async () => {
    const controller = new AbortController(), remove = vi.spyOn(controller.signal, 'removeEventListener')
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('not JSON')).mockResolvedValue(Response.json({ cancelled: false }))
    await expect(requestCalculation(request(), { backendUrl, signal: controller.signal, fetch: send })).rejects.toThrow('Invalid JSON')
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    controller.abort()
    expect(send).toHaveBeenCalledTimes(2)
  })
})
