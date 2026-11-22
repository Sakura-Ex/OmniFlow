import ts from 'typescript'
import prettier from 'prettier'

const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed })

// These options define schema 3 line allowances independently of worktree formatting settings.
const layout = {
  parser: 'typescript',
  semi: false,
  singleQuote: true,
  printWidth: 100,
  arrowParens: 'avoid',
  trailingComma: 'all',
  tabWidth: 2,
  endOfLine: 'lf',
  objectWrap: 'collapse',
}

/** Parse production TypeScript once for the syntax-based checks. */
export function parseTypeScript(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  if (source.parseDiagnostics.length) throw new Error(`Invalid TypeScript: ${file}`)
  return source
}

/** Measure spacing between syntax tokens after removing intervening comments. */
function spacing(gap, atLineStart) {
  const leading = gap.match(/^\s*/)[0].length
  if (atLineStart || leading === gap.length) return leading
  return Math.max(leading, gap.match(/\s*$/)[0].length)
}

/** Return concrete token ranges, including the original text of JSX and literal tokens. */
function syntaxTokens(source) {
  const tokens = []
  /** Walk concrete tokens, bypassing docstrings and JSX comment wrappers. */
  function visit(node) {
    if (ts.isJSDoc(node) || (ts.isJsxExpression(node) && !node.expression)) return
    if (ts.isJsxText(node)) {
      // JSX text can begin with characters the normal scanner would read as trivia.
      tokens.push({ start: node.pos, end: node.end, jsxText: true })
      return
    }
    const children = node.getChildren(source)
    if (children.length) {
      children.forEach(visit)
    } else if (ts.isToken(node) && node.kind !== ts.SyntaxKind.EndOfFileToken) {
      tokens.push({ start: node.getStart(source), end: node.end, jsxText: false })
    }
  }
  visit(source)
  return tokens
}

/** Measure the widths of actual code lines without comment or trailing whitespace. */
function measureWidths(source, tokens, widthLimit) {
  const text = source.text
  const starts = source.getLineStarts()
  const widths = new Map()

  /** Record a token's contribution to each physical line it occupies. */
  function record(start, end, jsxText) {
    let line = source.getLineAndCharacterOfPosition(start).line
    while (start < end) {
      const next = starts[line + 1] ?? text.length + 1
      const fragmentEnd = Math.min(end, next - 1)
      const fragment = text.slice(start, fragmentEnd)
      if (fragment && (!jsxText || fragment.trim())) {
        const previous = widths.get(line)
        const gap = text.slice(previous?.end ?? starts[line], start)
        const width = (previous?.width ?? 0) + spacing(gap, !previous) + fragment.length
        widths.set(line, { end: fragmentEnd, width })
      }
      line++
      start = next
    }
  }

  for (const { start, end, jsxText } of tokens) record(start, end, jsxText)

  const metrics = { maxLineLength: 0, longLines: 0 }
  for (const { width } of widths.values()) {
    metrics.maxLineLength = Math.max(metrics.maxLineLength, width)
    if (width > widthLimit) metrics.longLines++
  }
  return metrics
}

/** Count code in its canonical layout and enforce width on the actual source layout. */
export async function measureCodeLines(source, widthLimit) {
  if (prettier.version !== '3.9.10' || ts.version !== '6.0.3')
    throw new Error('Schema 3 structure layout requires TypeScript 6.0.3 and Prettier 3.9.10')
  // Print the parsed tree so trivia changes cannot create or remove an ASI boundary.
  const code = printer.printFile(source)
  // Prettier 3.9.10 can reflow method chains on a second pass.
  const options = { ...layout, filepath: source.fileName }
  const formatted = await prettier.format(await prettier.format(code, options), options)
  return {
    lines: formatted.split('\n').filter(line => line.trim()).length,
    ...measureWidths(source, syntaxTokens(source), widthLimit),
  }
}
