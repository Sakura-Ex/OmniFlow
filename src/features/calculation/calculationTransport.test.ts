import { afterEach, describe, expect, it, vi } from 'vitest'
import { fixtureValue } from '../../../fixtures/assertions'
import models from '../../../fixtures/diagnostics/models.json'
import { requestCalculation } from './calculationTransport'
import responses from '../../../fixtures/diagnostics/responses.json'
import runtimeFailure from '../../../fixtures/lp/runtime-failure.json'
import { LPRequestSchema, LPResponseSchema } from '@/common/types/lp'

/**
 * Build a request with the chosen correlation ID.
 * @param id - Request ID to place in the versioned payload.
 * @returns Validated LP request with the chosen ID.
 */
const request = (id = 'queued/request') =>
  LPRequestSchema.parse({ ...fixtureValue(models[0]).original, request_id: id })
const backendUrl = 'http://solver.test'
/**
 * Build matching response evidence for the request.
 * @param id - Request ID echoed by the simulated solver.
 * @returns Validated response with matching request identity fields.
 */
const evidence = (id = 'queued/request') =>
  LPResponseSchema.parse({
    ...fixtureValue(responses[0]).original,
    request_id: id,
    document_revision: request().document_revision,
    compiler_fingerprint: request().compiler_fingerprint,
    model_stats: null,
  })
/**
 * Keep the submitted fetch pending until cancellation.
 * @returns A fetch mock that resolves DELETE and rejects the pending POST on abort.
 */
const pendingFetch = () =>
  vi.fn<typeof fetch>((_url, init) => {
    const signal = init?.signal
    return init?.method === 'DELETE'
      ? Promise.resolve(Response.json({ cancelled: true }))
      : new Promise((_resolve, reject) =>
          signal?.addEventListener(
            'abort',
            () =>
              reject(
                signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason)),
              ),
            { once: true },
          ),
        )
  })

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('calculation HTTP lifetime', () => {
  it.each([true, false])(
    'binds a sanitized HTTP 500 diagnostic to the submitted identity (matching: %s)',
    async matching => {
      const { request_id, document_revision, compiler_fingerprint } = runtimeFailure
      const model = LPRequestSchema.parse({
        ...request(request_id),
        document_revision,
        compiler_fingerprint,
      })
      const body = {
        ...runtimeFailure,
        compiler_fingerprint: matching ? compiler_fingerprint : 'different-model',
      }
      const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body, { status: 500 }))
      const result = requestCalculation(model, {
        backendUrl,
        signal: new AbortController().signal,
        fetch: send,
      })
      if (matching) {
        await expect(result).resolves.toEqual(runtimeFailure)
        expect(send).toHaveBeenCalledTimes(1)
      } else {
        await expect(result).rejects.toThrow(
          'Calculation response identity does not match the requested document',
        )
      }
    },
  )

  it.each(['headers', 'body'] as const)(
    'binds evidence to submitted values while awaiting %s',
    async phase => {
      const model = LPRequestSchema.parse(fixtureValue(models[0]).request)
      const result = LPResponseSchema.parse(fixtureValue(responses[0]).response)
      const original = structuredClone(model)
      let deliver!: () => void
      const ready = new Promise<Response>(resolve => {
        if (phase === 'headers')
          /**
           * Release the simulated POST response at the headers boundary.
           * @returns {void}
           */
          deliver = () => resolve(Response.json(result))
        else
          resolve(
            new Response(
              new ReadableStream({
                /**
                 * Defer streaming the result until the test releases it.
                 * @param stream - Response-body controller retained until the test releases the result.
                 */
                start(stream) {
                  /** Write and close the held response body when the test releases it. */
                  deliver = () => {
                    stream.enqueue(new TextEncoder().encode(JSON.stringify(result)))
                    stream.close()
                  }
                },
              }),
            ),
          )
      })
      const send = vi.fn<typeof fetch>().mockReturnValue(ready)
      const outcome = requestCalculation(model, {
        backendUrl,
        signal: new AbortController().signal,
        fetch: send,
      })
      await Promise.resolve()
      model.request_id = 'changed-after-send'
      fixtureValue(model.variables[0]).lower = 1
      fixtureValue(fixtureValue(model.objectives[0]).coefficients[0]).value = 2
      deliver()
      // JSON transport canonicalizes -0 to 0; compare the complete wire values.
      expect(JSON.stringify(await outcome)).toBe(JSON.stringify(result))
      expect(fixtureValue(send.mock.calls[0])[1]?.body).toBe(JSON.stringify(original))
    },
  )

  it('rejects evidence that matches a later bound but not the submitted bound', async () => {
    const model = LPRequestSchema.parse(fixtureValue(models[0]).request)
    fixtureValue(model.variables[0]).lower = 1
    const original = structuredClone(model)
    const result = LPResponseSchema.parse(fixtureValue(responses[0]).response)
    let deliver!: (response: Response) => void
    const ready = new Promise<Response>(resolve => {
      deliver = resolve
    })
    const send = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(ready)
      .mockResolvedValue(Response.json({ cancelled: false }))
    const outcome = requestCalculation(model, {
      backendUrl,
      signal: new AbortController().signal,
      fetch: send,
    })
    fixtureValue(model.variables[0]).lower = 0
    deliver(Response.json(result))
    await expect(outcome).rejects.toThrow('bound or evidence')
    expect(fixtureValue(send.mock.calls[0])[1]?.body).toBe(JSON.stringify(original))
  })

  it('cancels the submitted identity after the caller changes its request', async () => {
    const model = request(),
      controller = new AbortController(),
      send = pendingFetch()
    const outcome = requestCalculation(model, {
      backendUrl,
      signal: controller.signal,
      fetch: send,
    })
    model.request_id = 'another-run'
    controller.abort()
    await expect(outcome).rejects.toMatchObject({ name: 'AbortError' })
    expect(fixtureValue(send.mock.calls[1])[0]).toBe(
      `${backendUrl}/api/calculate?request_id=queued%2Frequest`,
    )
  })

  it.each([
    ['queued/request', 'queued%2Frequest'],
    [' space / 空格 ', '%20space%20%2F%20%E7%A9%BA%E6%A0%BC%20'],
    ['literal%2F?query#fragment', 'literal%252F%3Fquery%23fragment'],
    ['line\nbreak', 'line%0Abreak'],
    ['.', '.'],
    ['..', '..'],
    ['a/../b', 'a%2F..%2Fb'],
  ])('cancels queued identity %j with encoding and an independent signal', async (id, encoded) => {
    const controller = new AbortController(),
      send = pendingFetch()
    const outcome = requestCalculation(request(id), {
      backendUrl,
      signal: controller.signal,
      fetch: send,
    })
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
    const controller = new AbortController(),
      remove = vi.spyOn(controller.signal, 'removeEventListener')
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(evidence()))
    const response = await requestCalculation(request(), {
      backendUrl,
      signal: controller.signal,
      fetch: send,
    })
    expect(response).toEqual(evidence())
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    expect(vi.getTimerCount()).toBe(0)
    controller.abort()
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('only cancels the active identity when one run submits consecutive requests', async () => {
    const controller = new AbortController(),
      pending = pendingFetch()
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(evidence('first')))
      .mockImplementation(pending)
    await requestCalculation(request('first'), {
      backendUrl,
      signal: controller.signal,
      fetch: send,
    })
    const second = requestCalculation(request('second'), {
      backendUrl,
      signal: controller.signal,
      fetch: send,
    })
    controller.abort()
    await expect(second).rejects.toThrow()
    expect(
      send.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([url]) => url),
    ).toEqual(['http://solver.test/api/calculate?request_id=second'])
  })

  it('cleans up on transport failure and attempts to release possibly queued work', async () => {
    vi.useFakeTimers()
    const controller = new AbortController(),
      remove = vi.spyOn(controller.signal, 'removeEventListener')
    const send = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(Response.json({ cancelled: false }))
    await expect(
      requestCalculation(request(), { backendUrl, signal: controller.signal, fetch: send }),
    ).rejects.toThrow('offline')
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    expect(vi.getTimerCount()).toBe(0)
    controller.abort()
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('times out and cancels the queued identity without cancelling the caller run', async () => {
    vi.useFakeTimers()
    const controller = new AbortController(),
      send = pendingFetch()
    const outcome = requestCalculation(request(), {
      backendUrl,
      signal: controller.signal,
      timeoutMs: 20,
      fetch: send,
    })
    const rejection = expect(outcome).rejects.toMatchObject({ name: 'TimeoutError' })
    await vi.advanceTimersByTimeAsync(20)
    await rejection
    expect(controller.signal.aborted).toBe(false)
    expect(fixtureValue(send.mock.calls[1])[1]?.method).toBe('DELETE')
    expect(fixtureValue(send.mock.calls[1])[1]?.signal?.aborted).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['abort', 'timeout'])(
    'retains %s after headers while the response body is still arriving',
    async mode => {
      if (mode === 'timeout') vi.useFakeTimers()
      const controller = new AbortController()
      let headersReceived!: () => void
      const headers = new Promise<void>(resolve => {
        headersReceived = resolve
      })
      /**
       * Keep body reading in progress and observe cancellation at the POST signal.
       * @param _url - Request destination supplied by the transport.
       * @param init - HTTP method and cancellation signal from the transport.
       * @returns A promise resolving to a cancellation reply or a streaming POST response.
       */
      const send = vi.fn<typeof fetch>((_url, init) => {
        if (init?.method === 'DELETE') return Promise.resolve(Response.json({ cancelled: false }))
        return Promise.resolve(
          new Response(
            new ReadableStream({
              /**
               * Forward abort events into the response stream.
               * @param stream - Response-body controller that receives the POST abort reason.
               */
              start(stream) {
                const signal = init?.signal
                if (signal == null) throw new Error('Expected a request abort signal')
                signal.addEventListener('abort', () => stream.error(signal.reason), {
                  once: true,
                })
                headersReceived()
              },
            }),
          ),
        )
      })
      const outcome = requestCalculation(request(), {
        backendUrl,
        signal: controller.signal,
        timeoutMs: 20,
        fetch: send,
      })
      await headers
      const rejection = expect(outcome).rejects.toMatchObject({
        name: mode === 'abort' ? 'AbortError' : 'TimeoutError',
      })
      if (mode === 'abort') controller.abort()
      else await vi.advanceTimersByTimeAsync(20)
      await rejection
      expect(send.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(1)
    },
  )

  it('does not submit or cancel a run that was already aborted', async () => {
    const controller = new AbortController(),
      send = pendingFetch()
    controller.abort()
    await expect(
      requestCalculation(request(), { backendUrl, signal: controller.signal, fetch: send }),
    ).rejects.toThrow()
    expect(send).not.toHaveBeenCalled()
  })

  it('validates response identity before releasing its request lifetime', async () => {
    const controller = new AbortController(),
      remove = vi.spyOn(controller.signal, 'removeEventListener')
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(evidence('wrong')))
      .mockResolvedValue(Response.json({ cancelled: false }))
    await expect(
      requestCalculation(request(), { backendUrl, signal: controller.signal, fetch: send }),
    ).rejects.toThrow('identity')
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    controller.abort()
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('rejects malformed response bodies and cleans up the request listener', async () => {
    const controller = new AbortController(),
      remove = vi.spyOn(controller.signal, 'removeEventListener')
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('not JSON'))
      .mockResolvedValue(Response.json({ cancelled: false }))
    await expect(
      requestCalculation(request(), { backendUrl, signal: controller.signal, fetch: send }),
    ).rejects.toThrow('Invalid JSON')
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    controller.abort()
    expect(send).toHaveBeenCalledTimes(2)
  })
})
