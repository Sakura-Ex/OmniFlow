import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import ts from 'typescript'
import { domainZhCN } from '../../src/common/i18n/domainMessages.ts'
import { excludedPath, isSource } from './production-source-paths.mjs'

const han = /\p{Script=Han}/u
const repository = fileURLToPath(new URL('../../', import.meta.url))
const catalogPath = path.join(repository, 'src/common/i18n/domainMessages.ts')
const diagnosticKeys = {
  'src/data/recipeTypes/gtElectric.ts': ['domain.powerInsufficient'],
  'src/features/calculation/calculationClient.ts': ['domain.incompatibleResponse'],
  'src/features/calculation/results/calculationResult.ts': ['domain.verifiedLimit'],
  'src/features/calculation/diagnostics.ts': [
    'domain.assumptionScope',
    'domain.assumptionBounds',
    'domain.assumptionScale',
    'domain.assumptionAlternatives',
    'domain.diagnosticRelaxation',
    'domain.diagnosticOnlyInfeasible',
    'domain.diagnosticStale',
    'domain.diagnosticBudget',
    'domain.diagnosticTimeout',
    'domain.diagnosticIdentity',
    'domain.diagnosticUnavailable',
    'domain.diagnosticVariables',
    'domain.diagnosticExplained',
    'domain.diagnosticLimited',
    'domain.diagnosticIncomplete',
  ],
  'src/features/calculation/endpointBoundary.ts': [
    'domain.boundaryEdit',
    'domain.advancedSemantics',
  ],
  'src/features/calculation/hooks/useCalculation.ts': ['domain.totalBudget'],
  'src/features/file-io/canvasDocument.ts': ['domain.migrationEdge'],
  'src/features/modifier/modifiers/gregtech/gtOverclocker.ts': ['domain.powerInsufficient'],
  'src/features/modifier/modifiers/gregtech/gtParallel.ts': ['domain.powerInsufficient'],
}

const storedCategories = ['物品', '流体', '能源', '应力', '热能']
const dataLiterals = {
  'src/common/units/defaults.ts': ['legacy unit symbol', ['个']],
  'src/data/recipeTypes/customGeneric.ts': ['localized type metadata', ['通用自定义配方类型']],
  'src/data/recipeTypes/fluidNetworked.ts': ['localized type metadata', ['流体公用配方类型']],
  'src/data/recipeTypes/gtElectric.ts': ['localized type metadata', ['格雷电力配方类型']],
  'src/features/canvas/canvas.initialState.ts': [
    'starter machine names',
    ['电解机', '粉碎机', '电力高炉'],
  ],
  'src/features/file-io/compactBuiltinCatalog.ts': [
    'compact document defaults',
    [...storedCategories, '个'],
  ],
  'src/features/resource-registry/registry.defaults.ts': [
    'resource category defaults',
    [...storedCategories, '未定义', '个'],
  ],
}

/** Build the per-file inventory of approved source text. */
function buildAllowlist() {
  const allowlist = new Map()
  /** Register a classified literal or template under its stable identity. */
  function add(file, kind, parts, classification) {
    const identity = JSON.stringify([kind, ...parts])
    if (
      !isSource(file) ||
      parts.some(part => typeof part !== 'string') ||
      !parts.some(part => han.test(part))
    ) {
      throw new Error(`Invalid i18n allowance: ${file} ${identity}`)
    }
    if (!allowlist.has(file)) allowlist.set(file, new Map())
    const entries = allowlist.get(file)
    if (entries.has(identity)) throw new Error(`Duplicate i18n allowance: ${file} ${identity}`)
    entries.set(identity, classification)
  }
  for (const [file, keys] of Object.entries(diagnosticKeys)) {
    for (const key of keys) {
      const template = domainZhCN[key]
      if (typeof template !== 'string') throw new Error(`Unknown diagnostic catalog key: ${key}`)
      const parts = template.split(/\{[a-zA-Z]+\}/g)
      add(file, parts.length > 1 ? 'template' : 'literal', parts, { category: 'diagnostic', key })
    }
  }
  for (const [file, [reason, literals]] of Object.entries(dataLiterals)) {
    for (const literal of literals) add(file, 'literal', [literal], { category: 'data', reason })
  }
  return allowlist
}

/** Walk the production source tree and yield eligible files. */
function* sourceFiles(root, directory = 'src') {
  for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
    const file = `${directory}/${entry.name}`
    if (entry.isDirectory() && !excludedPath(file)) yield* sourceFiles(root, file)
    else if (entry.isFile() && isSource(file)) yield file
  }
}

/** Decode JSX numeric character references before checking the text. */
function decodeJsxText(text) {
  return text.replace(/&#(x[0-9a-fA-F]+|[0-9]+);/g, (entity, digits) => {
    const code = digits.startsWith('x') ? Number.parseInt(digits.slice(1), 16) : Number(digits)
    return code <= 0x10ffff ? String.fromCodePoint(code) : entity
  })
}

/** Identify TypeScript declarations erased from emitted JavaScript. */
function isErased(node) {
  if (
    ts.canHaveModifiers(node) &&
    ts
      .getModifiers(node)
      ?.some(
        modifier =>
          modifier.kind === ts.SyntaxKind.DeclareKeyword ||
          (modifier.kind === ts.SyntaxKind.AbstractKeyword && ts.isClassElement(node)),
      )
  )
    return true
  if (ts.isImportDeclaration(node)) return Boolean(node.importClause?.isTypeOnly)
  if (
    ts.isExportDeclaration(node) ||
    ts.isImportEqualsDeclaration(node) ||
    ts.isImportSpecifier(node) ||
    ts.isExportSpecifier(node)
  )
    return node.isTypeOnly
  if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return true
  if (ts.isFunctionLike(node) && !node.body) return true
  if (ts.isExpressionWithTypeArguments(node)) {
    // Standalone instantiations and class extends expressions can have runtime operands.
    const heritage = node.parent
    return (
      ts.isHeritageClause(heritage) &&
      (heritage.token !== ts.SyntaxKind.ExtendsKeyword || !ts.isClassLike(heritage.parent))
    )
  }
  return ts.isTypeNode(node)
}

/** Collect occurrences of Han characters in runtime text. */
function scanSource(source, entries) {
  const occurrences = []
  /** Record the source position and classification of a matching occurrence. */
  function record(node, kind, parts, start = node.getStart(source)) {
    if (!parts.some(part => han.test(part))) return
    const position = source.getLineAndCharacterOfPosition(start)
    occurrences.push({
      file: source.fileName,
      line: position.line + 1,
      column: position.character + 1,
      kind,
      text: parts.join('${}'),
      ...(entries?.get(JSON.stringify([kind, ...parts])) ?? { category: 'unverified' }),
    })
  }
  /** Traverse runtime expressions while skipping erased type syntax. */
  function visit(node) {
    if (isErased(node)) return
    if (ts.isTemplateExpression(node)) {
      const kind = ts.isTaggedTemplateExpression(node.parent) ? 'tagged-template' : 'template'
      record(
        node,
        kind,
        [node.head, ...node.templateSpans.map(span => span.literal)].map(part => part.text),
      )
    } else if (ts.isNoSubstitutionTemplateLiteral(node)) {
      record(node, ts.isTaggedTemplateExpression(node.parent) ? 'tagged-template' : 'literal', [
        node.text,
      ])
    } else if (ts.isJsxText(node)) {
      const text = node.text.trimStart()
      record(
        node,
        'jsx-text',
        [decodeJsxText(text).trimEnd()],
        node.pos + node.text.length - text.length,
      )
    } else if (ts.isStringLiteral(node)) {
      const jsx = ts.isJsxAttribute(node.parent)
      record(node, jsx ? 'jsx-attribute' : 'literal', [jsx ? decodeJsxText(node.text) : node.text])
    }
    // Template tokens are recorded once above. Walking substitutions still finds nested literals.
    ts.forEachChild(node, visit)
  }
  visit(source)
  return occurrences
}

/** Compare source occurrences with the approved inventory. */
function scan(root) {
  const allowlist = buildAllowlist()
  const files = [...sourceFiles(root)].sort()
  const counts = { files: files.length, occurrences: 0, diagnostic: 0, data: 0, unverified: 0 }
  const occurrences = []
  for (const file of files) {
    const source = ts.createSourceFile(
      file,
      fs.readFileSync(path.join(root, file), 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    )
    const [error] = source.parseDiagnostics
    if (error) {
      const { line, character } = source.getLineAndCharacterOfPosition(error.start ?? 0)
      throw new Error(
        `${file}:${line + 1}:${character + 1}: ${ts.flattenDiagnosticMessageText(error.messageText, ' ')}`,
      )
    }
    for (const item of scanSource(source, allowlist.get(file))) {
      counts[item.category]++
      counts.occurrences++
      occurrences.push(item)
    }
  }
  return { root, catalog: catalogPath, typescriptVersion: ts.version, counts, occurrences }
}

/** Run the scan and print findings in the requested format. */
function main() {
  const { values } = parseArgs({ options: { root: { type: 'string' }, json: { type: 'boolean' } } })
  if (values.root === '') throw new Error('Expected a directory after --root')
  const root = path.resolve(values.root ?? repository)
  const report = scan(root)
  if (values.json) {
    console.log(JSON.stringify(report, null, 2))
    return
  }
  const { files, occurrences, diagnostic, data, unverified } = report.counts
  console.log(
    `i18n scan: ${files} files, ${occurrences} occurrences (${diagnostic} diagnostics, ${data} data, ${unverified} unverified)`,
  )
  for (const item of report.occurrences) {
    if (item.category === 'unverified') {
      console.warn(
        `Warning: ${item.file}:${item.line}:${item.column} [${item.kind}] ${JSON.stringify(item.text)}`,
      )
    }
  }
}

try {
  main()
} catch (error) {
  console.error(`i18n scan failed: ${error.message}`)
  process.exitCode = 1
}
