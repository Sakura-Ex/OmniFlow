import { assert, expect, it } from 'vitest'
import type { LPRequest } from '@/common/types/lp'
import { compileNetwork } from '@/features/calculation/networkCompiler'
import {
  encodeCanvasDocument,
  readCanvasDocument,
  type ParsedCanvasDocument,
} from './canvasDocument'

// Fixed expectations for the maintained canvas documents. Keep the corpus and this table in sync.
const compilerExpectations = {
  'baseline.json': {
    fingerprint: 'network-v1:ba3966b2',
    variables: 3,
    equalityRows: 2,
    inequalityRows: 0,
    matrixNonzeros: 4,
    objectiveNonzeros: 2,
    objectiveLayers: 2,
  },
  'cost-alternatives.json': {
    fingerprint: 'network-v1:d1f9d1ff',
    variables: 4,
    equalityRows: 2,
    inequalityRows: 0,
    matrixNonzeros: 5,
    objectiveNonzeros: 3,
    objectiveLayers: 2,
  },
  'display-endpoint-capacity.json': {
    diagnostic: 'Endpoint requires explicit source/delivery/spill: ["dense-source","capacity"]',
  },
  'display-global-ports.json': {
    diagnostic:
      'Endpoint requires explicit source/delivery/spill: ["geometry-source","source-out-global-a"]',
  },
  'display-stress.json': {
    fingerprint: 'network-v1:b9960df5',
    variables: 69,
    equalityRows: 66,
    inequalityRows: 1,
    matrixNonzeros: 133,
    objectiveNonzeros: 36,
    objectiveLayers: 2,
  },
  'fractional.json': {
    fingerprint: 'network-v1:1bdb68a3',
    variables: 3,
    equalityRows: 3,
    inequalityRows: 0,
    matrixNonzeros: 4,
    objectiveNonzeros: 1,
    objectiveLayers: 1,
  },
  'shortage.json': {
    fingerprint: 'network-v1:5da3331c',
    variables: 3,
    equalityRows: 2,
    inequalityRows: 0,
    matrixNonzeros: 4,
    objectiveNonzeros: 1,
    objectiveLayers: 1,
  },
  'splitter-blocked.json': {
    fingerprint: 'network-v1:57a7452d',
    variables: 3,
    equalityRows: 3,
    inequalityRows: 0,
    matrixNonzeros: 5,
    objectiveNonzeros: 1,
    objectiveLayers: 1,
  },
  'splitter-capacity.json': {
    fingerprint: 'network-v1:29f65b6c',
    variables: 4,
    equalityRows: 3,
    inequalityRows: 0,
    matrixNonzeros: 6,
    objectiveNonzeros: 2,
    objectiveLayers: 1,
  },
  'splitter-spill.json': {
    fingerprint: 'network-v1:d4967a1c',
    variables: 4,
    equalityRows: 3,
    inequalityRows: 0,
    matrixNonzeros: 6,
    objectiveNonzeros: 1,
    objectiveLayers: 1,
  },
  'splitter-zero.json': {
    fingerprint: 'network-v1:c7c733d',
    variables: 3,
    equalityRows: 3,
    inequalityRows: 0,
    matrixNonzeros: 4,
    objectiveNonzeros: 1,
    objectiveLayers: 1,
  },
  'splitter.json': {
    fingerprint: 'network-v1:da9b3bee',
    variables: 4,
    equalityRows: 3,
    inequalityRows: 0,
    matrixNonzeros: 6,
    objectiveNonzeros: 2,
    objectiveLayers: 1,
  },
  'unconnected-input.json': {
    diagnostic: 'Missing positive flow source: ["r","in"]',
  },
  'waste.json': {
    fingerprint: 'network-v1:4c000d2f',
    variables: 3,
    equalityRows: 3,
    inequalityRows: 0,
    matrixNonzeros: 5,
    objectiveNonzeros: 1,
    objectiveLayers: 1,
  },
}

const canvasDirectory = '../../../fixtures/canvas/'
const sources = import.meta.glob<string>('../../../fixtures/canvas/*.json', {
  eager: true,
  import: 'default',
  query: '?raw',
})

const compile = (document: ParsedCanvasDocument) =>
  compileNetwork({
    nodes: document.ui.nodes,
    edges: document.ui.edges,
    recipes: document.domain.recipes,
    environment: document.environment,
    configuration: document.networkConfiguration,
    requestId: 'document-corpus',
    documentRevision: 0,
  })

const modelStatistics = ({ variables, equalities, inequalities, objectives }: LPRequest) => ({
  variables: variables.length,
  equalityRows: equalities.row_ids.length,
  inequalityRows: inequalities.row_ids.length,
  matrixNonzeros: equalities.entries.length + inequalities.entries.length,
  objectiveNonzeros: objectives.reduce((count, layer) => count + layer.coefficients.length, 0),
  objectiveLayers: objectives.length,
})

it('covers every maintained canvas fixture', () => {
  const filenames = Object.keys(sources).map(path => path.slice(canvasDirectory.length))
  expect(filenames.sort()).toEqual(Object.keys(compilerExpectations).sort())
})

it.each(Object.entries(compilerExpectations))(
  '%s preserves saved inputs and compiler evidence',
  (filename, expected) => {
    const source = sources[`${canvasDirectory}${filename}`]
    assert.isDefined(source)
    const input: unknown = JSON.parse(source)
    const original = readCanvasDocument(input)
    expect(original.warnings).toEqual([])

    const saved = JSON.stringify(encodeCanvasDocument(original.document), null, 2)
    const exported: unknown = JSON.parse(saved)
    expect(exported).toStrictEqual(input)
    const reopened = readCanvasDocument(exported)
    expect(reopened).toStrictEqual(original)
    expect(JSON.stringify(encodeCanvasDocument(reopened.document), null, 2)).toBe(saved)

    if ('diagnostic' in expected) {
      expect(() => compile(original.document)).toThrow(new Error(expected.diagnostic))
      expect(() => compile(reopened.document)).toThrow(new Error(expected.diagnostic))
      return
    }
    const { request, fingerprint } = compile(original.document)
    expect({ fingerprint, ...modelStatistics(request) }).toStrictEqual(expected)
    expect(request.compiler_fingerprint).toBe(fingerprint)
    expect(compile(reopened.document).request).toStrictEqual(request)
  },
)
