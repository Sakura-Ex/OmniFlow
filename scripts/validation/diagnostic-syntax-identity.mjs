import ts from 'typescript'

const trees = new WeakMap()
const namedKinds = new Set([
  ts.SyntaxKind.FunctionDeclaration,
  ts.SyntaxKind.FunctionExpression,
  ts.SyntaxKind.ClassDeclaration,
  ts.SyntaxKind.ClassExpression,
  ts.SyntaxKind.InterfaceDeclaration,
  ts.SyntaxKind.TypeAliasDeclaration,
  ts.SyntaxKind.ModuleDeclaration,
  ts.SyntaxKind.EnumDeclaration,
  ts.SyntaxKind.EnumMember,
  ts.SyntaxKind.MethodDeclaration,
  ts.SyntaxKind.MethodSignature,
  ts.SyntaxKind.GetAccessor,
  ts.SyntaxKind.SetAccessor,
  ts.SyntaxKind.PropertyDeclaration,
  ts.SyntaxKind.PropertySignature,
  ts.SyntaxKind.PropertyAssignment,
  ts.SyntaxKind.VariableDeclaration,
  ts.SyntaxKind.Parameter,
  ts.SyntaxKind.BindingElement,
])
const localKinds = new Set([
  ts.SyntaxKind.VariableDeclaration,
  ts.SyntaxKind.Parameter,
  ts.SyntaxKind.PropertyAssignment,
  ts.SyntaxKind.PropertyDeclaration,
  ts.SyntaxKind.PropertySignature,
  ts.SyntaxKind.BindingElement,
  ts.SyntaxKind.EnumMember,
  ts.SyntaxKind.JsxAttribute,
])

/** Recover meaningful JSX text for a stable syntax identity. */
function jsxTextValue(node) {
  if (ts.isJsxText(node)) {
    if (node.containsOnlyTriviaWhiteSpaces) return ''
    // Reuse TypeScript's JSX whitespace/entity semantics only for static text.
    // Dynamic expressions and their TypeScript syntax stay in the original AST.
    const emitted = ts.transpileModule('const text = <>' + node.text + '</>', {
      fileName: 'diagnostic-text.tsx',
      compilerOptions: {
        target: ts.ScriptTarget.ESNext,
        jsx: ts.JsxEmit.React,
        jsxFactory: '__jsx',
        jsxFragmentFactory: '__fragment',
      },
    }).outputText
    const parsed = ts.createSourceFile('diagnostic-text.js', emitted, ts.ScriptTarget.Latest)
    const statement = parsed.statements.find(ts.isVariableStatement)
    const argument = statement.declarationList.declarations[0].initializer.arguments[2]
    if (argument && !ts.isStringLiteral(argument))
      throw new Error('Unexpected TypeScript JSX text output')
    return argument?.text ?? ''
  }
  if (
    ts.isJsxExpression(node) &&
    !node.dotDotDotToken &&
    (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
  ) {
    if (!node.expression) return ''
    if (ts.isStringLiteral(node.expression)) return node.expression.text
  }
}

/** Represent syntax as structural data independent of incidental formatting. */
function syntaxTree(node, file) {
  if (ts.isParenthesizedExpression(node)) return syntaxTree(node.expression, file)
  if (ts.isParenthesizedTypeNode(node)) return syntaxTree(node.type, file)
  let cache = trees.get(file)
  if (!cache) trees.set(file, (cache = new WeakMap()))
  if (cache.has(node)) return cache.get(node)

  // getChildren includes the parser's tokens, unlike forEachChild: e.g. unary
  // operators, import phases, type operators and var/let/const/using keywords.
  // This keeps syntax/flags authoritative in TypeScript rather than maintaining
  // a second AST schema with a hand-picked list of scalar properties.
  const jsxText = jsxTextValue(node)
  if (jsxText !== undefined) {
    const tree = ['JsxText', 0, jsxText, []]
    cache.set(node, tree)
    return tree
  }
  const children = node.getChildren(file).flatMap(child => {
    if (ts.isJSDoc(child) || (ts.isJsxText(child) && child.containsOnlyTriviaWhiteSpaces)) return []
    if (child.kind === ts.SyntaxKind.OpenParenToken || child.kind === ts.SyntaxKind.CloseParenToken)
      return []
    if (child.kind === ts.SyntaxKind.CommaToken && node.kind === ts.SyntaxKind.SyntaxList) return []
    // For-loop separators identify initializer/condition/incrementor roles.
    if (child.kind === ts.SyntaxKind.SemicolonToken && !ts.isForStatement(node)) return []
    return [syntaxTree(child, file)]
  })
  // Prettier can split one JSX text run into text plus {" "}; retain the
  // resulting text, independent of that purely presentational segmentation.
  if (
    node.kind === ts.SyntaxKind.SyntaxList &&
    (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
  ) {
    for (let index = 0; index < children.length; index++) {
      if (children[index][0] !== 'JsxText') continue
      while (children[index + 1]?.[0] === 'JsxText') {
        children[index] = ['JsxText', 0, children[index][2] + children[index + 1][2], []]
        children.splice(index + 1, 1)
      }
      if (children[index][2] === '') children.splice(index--, 1)
    }
  }
  let value = ''
  if (ts.isTemplateLiteralToken(node)) value = node.getText(file)
  else if (
    ts.isIdentifier(node) ||
    ts.isPrivateIdentifier(node) ||
    ts.isLiteralExpression(node) ||
    ts.isJsxText(node)
  )
    value = node.text
  // Parentheses can terminate optional-chain propagation; the parser records
  // that distinction on the outer node, beyond its visible question-dot token.
  const tree = [ts.SyntaxKind[node.kind], node.flags & ts.NodeFlags.OptionalChain, value, children]
  cache.set(node, tree)
  return tree
}

/** Serialize a syntax subtree for diagnostic identity comparison. */
export function canonicalSyntax(node, file) {
  return JSON.stringify(syntaxTree(node, file))
}

/** Find the enclosing syntax path for a diagnostic offset. */
function diagnosticRoute(file, position) {
  const route = [file]
  /** Descend into children whose spans contain the offset. */
  function visit(node) {
    ts.forEachChild(node, child => {
      if (position >= child.getStart(file) && position < child.getEnd()) {
        route.push(child)
        visit(child)
      }
    })
  }
  visit(file)
  return route
}

/** Select the enclosing context used to distinguish similar diagnostics. */
function localContext(route, file) {
  for (let index = route.length - 1; index > 0; index--) {
    const node = route[index]
    if (localKinds.has(node.kind)) {
      const list = route[index - 1]
      const declaration =
        ts.isVariableDeclaration(node) && ts.isVariableDeclarationList(list)
          ? list
              .getChildren(file)
              .filter(child => child.kind !== ts.SyntaxKind.SyntaxList)
              .map(child => syntaxTree(child, file))
          : []
      return JSON.stringify([declaration, syntaxTree(node, file)])
    }
    if (ts.isStatement(node) && !ts.isBlock(node)) {
      // Stay inside the condition/header of control-flow and declaration
      // statements; their unrelated bodies do not own a header diagnostic.
      const unit =
        ts.isExpressionStatement(node) || ts.isReturnStatement(node) || ts.isThrowStatement(node)
          ? node
          : (route[index + 1] ?? node)
      return canonicalSyntax(unit, file)
    }
  }
  return canonicalSyntax(route.at(-1), file)
}

/** Format-stable TypeScript syntax identity for diagnostic fingerprints. */
export function diagnosticSyntaxIdentity(diagnostic) {
  const file = diagnostic.file
  if (!file) return { context: '', scope: [], span: '' }
  const start = diagnostic.start ?? 0
  const end = start + (diagnostic.length ?? 0)
  const route = diagnosticRoute(file, start)
  const covering = route.filter(node => node.getEnd() >= end)
  const scope = []
  // A diagnostic spanning an arrow must not acquire its first parameter as
  // an owner merely because formatting removed the parameter parentheses.
  for (const node of covering) {
    if (namedKinds.has(node.kind) && node.name)
      scope.push(`${ts.SyntaxKind[node.kind]}:${canonicalSyntax(node.name, file)}`)
    else if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      scope.push(
        `${ts.SyntaxKind[node.kind]}:${JSON.stringify(node.parameters.map(parameter => syntaxTree(parameter, file)))}`,
      )
    } else if (ts.isConstructorDeclaration(node)) scope.push('Constructor')
    if (ts.isCallExpression(node)) {
      const index = node.arguments.findIndex(
        argument => start >= argument.getStart(file) && start < argument.getEnd(),
      )
      if (
        index >= 0 &&
        (ts.isArrowFunction(node.arguments[index]) ||
          ts.isFunctionExpression(node.arguments[index]))
      ) {
        scope.push(
          `Call:${JSON.stringify([syntaxTree(node.expression, file), (node.typeArguments ?? []).map(argument => syntaxTree(argument, file)), node.arguments.slice(0, index).map(argument => syntaxTree(argument, file))])}`,
        )
      }
    }
  }
  return {
    context: localContext(covering, file),
    scope,
    span: canonicalSyntax(covering.at(-1), file),
  }
}
