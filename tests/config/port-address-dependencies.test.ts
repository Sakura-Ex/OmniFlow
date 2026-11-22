import { readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../', import.meta.url))
const config = ts.readConfigFile(resolve(root, 'tsconfig.app.json'), ts.sys.readFile)
const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, root)

/** Collect module specifiers from runtime imports and exports. */
function runtimeSpecifiers(source: ts.SourceFile): string[] {
  const specifiers: string[] = []
  /** Append a literal dependency or reject an unresolved expression. */
  const add = (specifier: ts.Expression | undefined) => {
    if (!specifier || !ts.isStringLiteralLike(specifier))
      throw new Error('Nonliteral runtime dependency')
    specifiers.push(specifier.text)
  }
  /** Walk syntax and collect value-level module dependencies. */
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause
      const bindings = clause?.namedBindings
      const onlyTypes =
        clause?.isTypeOnly ||
        (clause &&
          !clause.name &&
          bindings &&
          ts.isNamedImports(bindings) &&
          bindings.elements.length > 0 &&
          bindings.elements.every(element => element.isTypeOnly))
      if (!onlyTypes) add(node.moduleSpecifier)
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      const bindings = node.exportClause
      const onlyTypes =
        node.isTypeOnly ||
        (bindings &&
          ts.isNamedExports(bindings) &&
          bindings.elements.length > 0 &&
          bindings.elements.every(element => element.isTypeOnly))
      if (!onlyTypes) add(node.moduleSpecifier)
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    ) {
      add(node.arguments[0])
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      !node.isTypeOnly &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      add(node.moduleReference.expression)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return specifiers
}

/** Resolve runtime dependency paths for a source file. */
function runtimeDependencies(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  return runtimeSpecifiers(source).map(specifier => {
    if (!specifier.startsWith('@/') && !specifier.startsWith('.')) return specifier
    const dependency = ts.resolveModuleName(specifier, file, options, ts.sys).resolvedModule
    if (!dependency) throw new Error(`Cannot resolve ${specifier} from ${file}`)
    return resolve(dependency.resolvedFileName)
  })
}

it.each([
  "import { value } from './topology'",
  "import './topology'",
  "import {} from './topology'",
  "export { value } from './topology'",
  "export * from './topology'",
  "export {} from './topology'",
  "const load = () => import('./topology')",
  "const load = () => require('./topology')",
  "import topology = require('./topology')",
])('detects runtime dependency syntax: %s', code => {
  expect(
    runtimeSpecifiers(ts.createSourceFile('probe.ts', code, ts.ScriptTarget.Latest, true)),
  ).toEqual(['./topology'])
})

it.each([
  "import type { Value } from './topology'",
  "import { type Value } from './topology'",
  "export type { Value } from './topology'",
  "export { type Value } from './topology'",
  "type Value = import('./topology').Value",
])('excludes erased type dependencies: %s', code => {
  expect(
    runtimeSpecifiers(ts.createSourceFile('probe.ts', code, ts.ScriptTarget.Latest, true)),
  ).toEqual([])
})

it.each(['import(target)', 'require(target)'])(
  'rejects unresolved runtime dependencies: %s',
  code => {
    expect(() =>
      runtimeSpecifiers(ts.createSourceFile('probe.ts', code, ts.ScriptTarget.Latest, true)),
    ).toThrow('Nonliteral runtime dependency')
  },
)

it('keeps the persistent address primitive dependency-free and graph ports independent of legacy topology', () => {
  const primitive = resolve(root, 'src/common/utils/portAddress.ts')
  expect(runtimeDependencies(primitive)).toEqual([])
  const visited = new Set<string>()
  /** Visit each dependency once while following the import graph. */
  const visit = (file: string) => {
    if (visited.has(file)) return
    visited.add(file)
    runtimeDependencies(file).filter(isAbsolute).forEach(visit)
  }
  visit(resolve(root, 'src/features/calculation/graphPorts.ts'))
  expect(visited.has(resolve(root, 'src/features/calculation/topology.ts'))).toBe(false)
  expect(visited.has(primitive)).toBe(true)
})
