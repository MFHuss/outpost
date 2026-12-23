import ts from 'typescript';

/**
 * Finds the action of every audit row the code writes, for `audit-meta.spec.ts`.
 * It reads the source instead of running it, and follows the shapes the code uses:
 * a literal, a choice of two, a `family.${kind}` template, a row built by a helper
 * function, and an action passed as a parameter of a private method. Anything else
 * is reported in `problems`, so a write it cannot read fails the test too.
 */
export function auditWrites(files: ReadonlyMap<string, string>): {
  actions: Set<string>;
  problems: string[];
} {
  const sources = [...files].map(([path, text]) =>
    ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true),
  );
  const actions = new Set<string>();
  const problems: string[] = [];

  const problem = (node: ts.Node, why: string) => {
    const source = node.getSourceFile();
    const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    problems.push(`${source.fileName}:${line}: ${why}`);
  };

  function walk(node: ts.Node, visit: (n: ts.Node) => void) {
    visit(node);
    node.forEachChild((child) => walk(child, visit));
  }

  function property(object: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
    for (const p of object.properties) {
      if (!p.name || p.name.getText() !== name) continue;
      if (ts.isPropertyAssignment(p)) return p.initializer;
      if (ts.isShorthandPropertyAssignment(p)) return p.name;
    }
    return undefined;
  }

  function plain(node: ts.Expression): ts.Expression {
    return ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node)
      ? plain(node.expression)
      : node;
  }

  /** The `data` of a write: one row, several, or a call that builds them. */
  function readRows(raw: ts.Expression) {
    const node = plain(raw);
    if (ts.isObjectLiteralExpression(node)) {
      const action = property(node, 'action');
      if (action) readAction(action);
      else problem(node, 'an audit row with no readable action');
      return;
    }
    if (ts.isArrayLiteralExpression(node)) {
      node.elements.forEach(readRows);
      return;
    }
    if (ts.isCallExpression(node)) {
      const [arg] = node.arguments;
      if (
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'map' &&
        arg &&
        ts.isArrowFunction(arg) &&
        !ts.isBlock(arg.body)
      ) {
        readRows(arg.body);
        return;
      }
      if (ts.isIdentifier(node.expression) && readHelper(node.expression.text)) return;
    }
    problem(node, 'an audit row this test cannot read');
  }

  /** A function that returns the row, such as `exportAudit`. */
  function readHelper(name: string): boolean {
    let found = false;
    for (const source of sources) {
      for (const statement of source.statements) {
        if (!ts.isFunctionDeclaration(statement) || statement.name?.text !== name) continue;
        walk(statement, (n) => {
          if (!ts.isReturnStatement(n) || !n.expression) return;
          found = true;
          readRows(n.expression);
        });
      }
    }
    return found;
  }

  function readAction(raw: ts.Expression) {
    const node = plain(raw);
    if (ts.isStringLiteralLike(node)) {
      actions.add(node.text);
    } else if (ts.isConditionalExpression(node)) {
      readAction(node.whenTrue);
      readAction(node.whenFalse);
    } else if (ts.isTemplateExpression(node) && node.head.text.endsWith('.')) {
      actions.add(node.head.text);
    } else if (!ts.isIdentifier(node) || !readParameter(node)) {
      problem(node, 'an audit action this test cannot read');
    }
  }

  /** An action passed to a private method: read it at each call in the file. */
  function readParameter(node: ts.Identifier): boolean {
    const method = ts.findAncestor(node, ts.isMethodDeclaration);
    if (!method?.modifiers?.some((m) => m.kind === ts.SyntaxKind.PrivateKeyword)) return false;
    const index = method.parameters.findIndex((p) => p.name.getText() === node.text);
    if (index < 0) return false;
    let calls = 0;
    walk(node.getSourceFile(), (n) => {
      if (
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        n.expression.expression.kind === ts.SyntaxKind.ThisKeyword &&
        n.expression.name.text === method.name.getText() &&
        n.arguments[index]
      ) {
        calls += 1;
        readAction(n.arguments[index]);
      }
    });
    return calls > 0;
  }

  const READS = /^(find|count|aggregate|groupBy)/;
  const WRITES = ['create', 'createMany', 'createManyAndReturn'];
  for (const source of sources) {
    if (/INSERT\s+INTO\s+"?audit_log"?[\s(]/i.test(source.text)) {
      problems.push(`${source.fileName}: writes audit_log with SQL, which this test cannot read`);
    }
    walk(source, (n) => {
      if (!ts.isPropertyAccessExpression(n) || n.name.text !== 'auditLogEntry') return;
      const method = ts.isPropertyAccessExpression(n.parent) ? n.parent : undefined;
      if (method && READS.test(method.name.text)) return;
      const call = method && ts.isCallExpression(method.parent) ? method.parent : undefined;
      const arg = call?.arguments[0];
      const data =
        arg && ts.isObjectLiteralExpression(arg) && WRITES.includes(method!.name.text)
          ? property(arg, 'data')
          : undefined;
      if (data) readRows(data);
      else problem(n, 'a use of auditLogEntry this test cannot read');
    });
  }
  return { actions, problems };
}
