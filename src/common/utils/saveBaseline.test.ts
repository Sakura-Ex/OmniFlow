import { assert, expect, it } from 'vitest'
import { createSaveBaseline, documentKey } from './saveBaseline'

it.each([
  { Z: 1, a: 2, é: 3, e: 4, 'e\u0301': 5, '10': 6, '2': 7 },
  JSON.parse('{"__proto__":{"toString":"retained"},"constructor":1,"a":null}') as unknown,
  { z: { b: 0, a: false }, a: [null, { y: '', x: [1, 2] }] },
])('preserves deterministic JSON identity across reversed object insertion order', value => {
  /**
   * Reverse object key order recursively while preserving the order of array elements.
   * @param input - JSON-compatible value to transform.
   * @returns Equivalent value whose objects have reversed key order.
   */
  const reverseObjects = (input: unknown): unknown => {
    if (input === null || typeof input !== 'object') return input
    if (Array.isArray(input)) return input.map(reverseObjects)
    const entries: [string, unknown][] = Object.entries(input)
    return Object.fromEntries(entries.reverse().map(([key, entry]) => [key, reverseObjects(entry)]))
  }
  const reversed = reverseObjects(value)
  expect(documentKey(reversed)).toBe(documentKey(value))
  expect(JSON.parse(documentKey(value))).toEqual(value)
})

it('compares nested object content independently of insertion order while preserving array order', () => {
  const document = {
    nodes: [{ id: 'a', data: { amount: 1, name: 'A' } }, { id: 'b' }],
    environment: { tps: 20 },
  }
  const reordered = {
    environment: { tps: 20 },
    nodes: [{ data: { name: 'A', amount: 1 }, id: 'a' }, { id: 'b' }],
  }
  const baseline = createSaveBaseline(document)
  expect(baseline.isDirty(reordered)).toBe(false)
  expect(documentKey(reordered)).toBe(documentKey(document))
  expect(baseline.isDirty({ ...reordered, nodes: [...reordered.nodes].reverse() })).toBe(true)
})

it('returns to clean after undo restores the saved document and remains clean after redo to a later save', () => {
  const first = { value: 'A' },
    second = { value: 'B' }
  const baseline = createSaveBaseline(first)
  expect(baseline.isDirty(second)).toBe(true)
  expect(baseline.isDirty(first)).toBe(false)
  baseline.markSaved(second)
  expect(baseline.isDirty(second)).toBe(false)
  expect(baseline.isDirty(first)).toBe(true)
  expect(baseline.isDirty(second)).toBe(false)
})

it('acknowledges the captured save snapshot while retaining edits made before save completion', async () => {
  const current = { nodes: [{ id: 'a', amount: 1 }] }
  const baseline = createSaveBaseline({ nodes: [] })
  const pendingSnapshot = structuredClone(current)
  let complete!: () => void
  const persistence = new Promise<void>(resolve => {
    complete = resolve
  })
  const saving = persistence.then(() => baseline.markSaved(pendingSnapshot))
  const [currentNode] = current.nodes
  assert(currentNode, 'Expected a node in the current document')
  currentNode.amount = 2
  complete()
  await saving
  expect(baseline.isDirty(current)).toBe(true)
  expect(baseline.isDirty(pendingSnapshot)).toBe(false)
  const [savedNode] = pendingSnapshot.nodes
  assert(savedNode, 'Expected a node in the pending snapshot')
  savedNode.amount = 3
  expect(baseline.isDirty(pendingSnapshot)).toBe(true)
  expect(baseline.isDirty({ nodes: [{ id: 'a', amount: 1 }] })).toBe(false)
})
