import { describe, expect, expectTypeOf, it } from 'vitest'
import type { EndpointPort } from '@/common/types/recipe'
import { identifyPorts } from './ports'

describe('persistent port identification', () => {
  it('preserves a nonempty input/output shape and combined fallback indexes', () => {
    const source = { amount: 1, portId: undefined }
    const branches = [
      { amount: 1, portId: undefined, ratio: 0.25 },
      { amount: 1, portId: undefined, ratio: 0.75 },
    ]
    const [input, ...outputs] = identifyPorts([source, ...branches], 'splitter')
    expectTypeOf(input.portId).toEqualTypeOf<string>()
    expectTypeOf(input.portId).not.toEqualTypeOf<undefined>()
    expectTypeOf(input.amount).toEqualTypeOf<number>()
    expectTypeOf(outputs).items.toMatchTypeOf<{ amount: number; portId: string; ratio: number }>()
    expectTypeOf<'ratio'>().not.toExtend<keyof typeof input>()
    expect(input).toEqual({ amount: 1, portId: 'splitter:0' })
    expect(outputs.map(port => [port.portId, port.ratio])).toEqual([
      ['splitter:1', 0.25],
      ['splitter:2', 0.75],
    ])
    expect(source.portId).toBeUndefined()
    expect(branches.every(port => port.portId === undefined)).toBe(true)
  })

  it('resolves legacy uid collisions across input and outputs in one namespace', () => {
    const [input, ...outputs] = identifyPorts(
      [{ _uid: 'shared' }, { _uid: 'shared', ratio: 0.5 }, { _uid: 'shared', ratio: 0.5 }],
      'splitter',
    )
    expect(input).toMatchObject({ portId: 'shared' })
    expect(outputs).toMatchObject([
      { portId: 'splitter:1:shared', ratio: 0.5 },
      { portId: 'splitter:2:shared', ratio: 0.5 },
    ])
  })

  it('retains ordinary arrays and rejects repeated explicit identities', () => {
    const ports: EndpointPort[] = []
    expectTypeOf(identifyPorts(ports, 'endpoint')).items.toMatchTypeOf<{
      portId: string
      id: string
      category: string
      amount: number
    }>()
    expect(identifyPorts(ports, 'endpoint')).toEqual([])
    expect(() =>
      identifyPorts([{ portId: 'same' }, { portId: 'same', ratio: 1 }], 'splitter'),
    ).toThrow('Duplicate portId: same')
  })
})
