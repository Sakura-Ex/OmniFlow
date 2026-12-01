import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { createHash } from 'node:crypto'
import { countGetStateCalls } from './get-state-calls.mjs'
import { parseTypeScript } from './structure-metrics.mjs'

/** Load the selected checkout’s structure collector and measure its production sources. */
export async function productionMetrics(root) {
  const { collectStructure, isSource } = await import(
    pathToFileURL(path.join(root, 'scripts/validation/structure-ratchet.mjs')).href
  )
  if (!fs.statSync(path.join(root, 'src')).isDirectory()) throw new Error('Missing src directory')
  const files = ts.sys
    .readDirectory(path.join(root, 'src'), ['.ts', '.tsx'])
    .map(file => path.relative(root, file).replaceAll('\\', '/'))
    .filter(isSource)
    .sort()
  const hashes = []
  const structure = await collectStructure(root)
  const hasStoreMetric = structure.schemaVersion >= 2
  let getStateCalls = structure.getStateCalls ?? 0
  for (const file of files) {
    const bytes = fs.readFileSync(path.join(root, file))
    hashes.push([file, createHash('sha256').update(bytes).digest('hex')])
    if (!hasStoreMetric)
      getStateCalls += countGetStateCalls(parseTypeScript(file, bytes.toString('utf8')))
  }
  return {
    files: {
      total: files.length,
      over300: Object.values(structure.files).filter(debt => 'lines' in debt).length,
    },
    types: { getStateCalls },
    source: {
      path: path.join(root, 'src'),
      sha256: createHash('sha256').update(JSON.stringify(hashes)).digest('hex'),
      hashScope: 'JSON of sorted [production path, raw-byte SHA-256] pairs',
      structureSchemaVersion: structure.schemaVersion,
    },
  }
}

/** Inspect the resolved TypeScript props of the menu bar component. */
export function menuBarProps(root) {
  const configPath = path.join(root, 'tsconfig.app.json')
  const config = ts.readConfigFile(configPath, ts.sys.readFile)
  if (config.error) throw new Error('Cannot read tsconfig.app.json')
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root)
  if (parsed.errors.length) throw new Error('Invalid tsconfig.app.json')
  const filename = path.join(root, 'src/app/components/MenuBar.tsx')
  const program = ts.createProgram([filename], { ...parsed.options, noEmit: true })
  const source = program.getSourceFile(filename)
  if (!source || source.parseDiagnostics.length) throw new Error('Missing or invalid MenuBar.tsx')
  const declaration = source.statements.find(
    node =>
      (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) &&
      node.name.text === 'MenuBarProps',
  )
  if (!declaration) throw new Error('MenuBarProps declaration not found')
  const checker = program.getTypeChecker()
  const seen = new Set()
  /** Traverse the resolved type once per identity. */
  function validate(type) {
    if (seen.has(type)) return
    seen.add(type)
    for (const symbol of new Set([type.getSymbol(), type.aliasSymbol])) {
      for (const node of symbol?.declarations ?? []) {
        const diagnostics = program
          .getSemanticDiagnostics(node.getSourceFile())
          .filter(diagnostic => diagnostic.start >= node.pos && diagnostic.start < node.end)
        if (diagnostics.length) throw new Error('MenuBarProps has type resolution diagnostics')
      }
    }
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) {
      throw new Error('Unresolved MenuBarProps type')
    }
    for (const part of type.types ?? []) validate(part)
    for (const base of type.getBaseTypes?.() ?? []) validate(base)
  }
  const type = checker.getTypeAtLocation(declaration)
  validate(type)
  return checker.getPropertiesOfType(type).length
}
