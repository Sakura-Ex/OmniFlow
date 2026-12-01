import ts from 'typescript'

/** Count store getState calls in the TypeScript syntax tree. */
export function countGetStateCalls(source) {
  let getStateCalls = 0
  /** Inspect call expressions and recurse through their children. */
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
