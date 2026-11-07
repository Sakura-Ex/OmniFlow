import ts from 'typescript'

export function countGetStateCalls(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  if (source.parseDiagnostics.length) throw new Error(`Invalid TypeScript: ${file}`)
  let getStateCalls = 0
  function visit(node) {
    if (ts.isCallExpression(node)) {
      let callee = node.expression
      while (ts.isParenthesizedExpression(callee)) callee = callee.expression
      if (
        (ts.isPropertyAccessExpression(callee) && callee.name.text === 'getState') ||
        (ts.isElementAccessExpression(callee) &&
          ts.isStringLiteral(callee.argumentExpression) &&
          callee.argumentExpression.text === 'getState') ||
        (ts.isIdentifier(callee) && callee.text === 'getState')
      )
        getStateCalls++
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return getStateCalls
}
