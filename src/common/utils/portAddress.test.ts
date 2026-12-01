import { describe, expect, it } from 'vitest'
import { parsePortKey, portKey } from './portAddress'

describe('persistent port addresses', () => {
  it('retains the historical JSON pair encoding exactly', () => {
    expect(portKey('node', 'port')).toBe('["node","port"]')
    expect(portKey('节点🧪', '端口:水')).toBe('["节点🧪","端口:水"]')
    expect(portKey('a"b', 'c\\d\n')).toBe('["a\\"b","c\\\\d\\n"]')
  })

  it('round-trips distinct identities without delimiter collisions or normalization', () => {
    const identities = [
      'a',
      'a:b',
      'b:c',
      'a/b',
      'a,b',
      '["a"]',
      '节点🧪',
      'e\u0301',
      'é',
      ' padded ',
      '\tquoted"\\',
    ]
    const keys = new Set<string>()
    for (const nodeId of identities)
      for (const portId of identities) {
        const key = portKey(nodeId, portId)
        expect(parsePortKey(key)).toEqual([nodeId, portId])
        keys.add(key)
      }
    expect(keys.size).toBe(identities.length ** 2)
    expect(portKey('a:b', 'c')).not.toBe(portKey('a', 'b:c'))
  })

  it.each([
    'not JSON',
    'null',
    '{}',
    '["node"]',
    '["node", "port", "extra"]',
    '[1, "port"]',
    '["node", null]',
  ])('rejects an invalid serialized address: %s', key => {
    expect(() => parsePortKey(key)).toThrow()
  })
})
