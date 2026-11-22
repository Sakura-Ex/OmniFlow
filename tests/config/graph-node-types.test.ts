import ts from 'typescript'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../', import.meta.url))
const filename = resolve(root, 'fixtures/graph-node-contract.ts').replaceAll('\\', '/')
const options: ts.CompilerOptions = {
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  target: ts.ScriptTarget.ES2023,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  paths: { '@/*': [resolve(root, 'src/*').replaceAll('\\', '/')] },
  types: [],
}

/** Collect compiler diagnostics against the supplied fixture source. */
function diagnose(source: string, overrides: ReadonlyMap<string, string> = new Map()) {
  const host = ts.createCompilerHost(options)
  const original = host.getSourceFile.bind(host)
  /**
   * Overlay fixture sources on the real TypeScript compiler host.
   * @param name - Requested source path.
   * @param language - Script target for overlay sources.
   * @param onError - Callback forwarded by the fallback host.
   * @param create - Fresh-file flag forwarded to the fallback host.
   * @returns The overlay source or the original host’s result.
   */
  host.getSourceFile = (name, language, onError, create) =>
    name === filename
      ? ts.createSourceFile(name, source, language, true)
      : overrides.has(name.replaceAll('\\', '/'))
        ? ts.createSourceFile(name, overrides.get(name.replaceAll('\\', '/'))!, language, true)
        : original(name, language, onError, create)
  const program = ts.createProgram([filename], options, host)
  return ts.getPreEmitDiagnostics(program).map(item => ({
    code: item.code,
    file: item.file?.fileName,
    line:
      item.file && item.start !== undefined
        ? item.file.getLineAndCharacterOfPosition(item.start).line + 1
        : undefined,
    message: ts.flattenDiagnosticMessageText(item.messageText, '\n'),
  }))
}

describe('actual graph node type contract', () => {
  it('checks actual exhaustive consumers when another node kind is introduced', () => {
    const source = `import '@/common/utils/graphNode';
import '@/features/canvas/canvas.validators';
import '@/features/calculation/graphPorts';
import '@/features/calculation/networkCompiler';`
    const affected = [
      'common/utils/graphNode.ts',
      'features/canvas/canvas.validators.ts',
      'features/calculation/graphPorts.ts',
      'features/calculation/networkCompiler/ports.ts',
    ]
    /** Select missing-return and unassigned-variable findings in affected files. */
    const exhaustiveness = (diagnostics: ReturnType<typeof diagnose>) =>
      diagnostics.filter(
        item =>
          [2366, 2454].includes(item.code) &&
          affected.some(file => item.file?.replaceAll('\\', '/').endsWith(file)),
      )
    // The normal source is checked by the strict type gate; compile only the
    // missing-kind counterexample here instead of compiling that graph twice.
    const typeFile = resolve(root, 'src/common/types/graphNode.ts').replaceAll('\\', '/')
    const original = readFileSync(typeFile, 'utf8')
    const extended = original.replace(
      'interface NodeDataByType {',
      'interface NodeDataByType {\n  futureNode: SourceNodeData',
    )
    expect(extended).not.toBe(original)
    const failures = exhaustiveness(diagnose(source, new Map([[typeFile, extended]])))
    expect(
      failures.map(item => ({
        file: item.file?.replaceAll('\\', '/').slice(root.replaceAll('\\', '/').length),
        code: item.code,
      })),
    ).toEqual([
      { file: 'src/common/utils/graphNode.ts', code: 2366 },
      { file: 'src/features/calculation/graphPorts.ts', code: 2366 },
      { file: 'src/features/calculation/networkCompiler/ports.ts', code: 2454 },
      { file: 'src/features/canvas/canvas.validators.ts', code: 2366 },
    ])
  })

  it('accepts valid nodes and exhaustive handling, rejects kind/data mismatches and invalid port edits', () => {
    const header = `import type { GraphNode, GraphNodeOf } from '@/common/types/graphNode';\n`
    const valid = `const source: GraphNode = { id: 's', type: 'sourceNode', position: {x:0,y:0}, data: {mode:'infinite', ports:[{id:'ore',category:'item',amount:1}]} };
const view: GraphNode = { id: 'r', type: 'recipeNode', position: {x:0,y:0}, data: {label:'Machine'} };
function visit(node: GraphNode) { switch(node.type) {case 'recipeNode': return node.data.machine_name; case 'sourceNode': return node.data.ports; case 'targetNode': return node.data.ports; case 'splitterNode': return node.data.input; default: {const exhaustive: never = node; return exhaustive;} } }
const patch: Partial<GraphNodeOf<'sourceNode'>['data']> = {ports:[{id:'ore',category:'item',amount:2}]};`
    expect(diagnose(header + valid)).toEqual([])

    const invalid = `const wrongMode: GraphNode = {id:'s',type:'sourceNode',position:{x:0,y:0},data:{mode:'demand'}};
const wrongData: GraphNode = {id:'r',type:'recipeNode',position:{x:0,y:0},data:{ports:[]}};
const wrongTarget: GraphNode = {id:'t',type:'targetNode',position:{x:0,y:0},data:{mode:'infinite'}};
const wrongSplitter: GraphNode = {id:'x',type:'splitterNode',position:{x:0,y:0},data:{ports:[]}};
const wrongPort: Partial<GraphNodeOf<'sourceNode'>['data']> = {ports:[{id:'ore',category:'item',amount:'2'}]};
function missing(node: GraphNode) {switch(node.type) {case 'recipeNode': case 'sourceNode': case 'targetNode': return; default: const exhaustive: never = node; return exhaustive;}}`
    const errors = diagnose(header + invalid)
    expect(errors.map(error => ({ file: error.file, line: error.line }))).toEqual(
      [2, 3, 4, 5, 6, 7].map(line => ({ file: filename, line })),
    )
    expect(errors.every(error => [2322, 2353].includes(error.code))).toBe(true)
  })

  it('demonstrates the former React Flow default data type accepted the same malformed payloads', () => {
    expect(
      diagnose(`import type { Node } from 'reactflow';
const wrongMode: Node = {id:'s',type:'sourceNode',position:{x:0,y:0},data:{mode:'demand'}};
const wrongData: Node = {id:'r',type:'recipeNode',position:{x:0,y:0},data:{ports:[]}};
const wrongPort: Partial<Node['data']> = {ports:[{id:'ore',category:'item',amount:'2'}]};`),
    ).toEqual([])
  })
})
