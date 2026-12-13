#!/usr/bin/env node
/**
 * Static React Rules-of-Hooks checker using the TypeScript AST.
 * Catches React Error #310 patterns before build/deploy:
 *  1. Hook called after an early `return` (or conditional `return`) in a component/hook body
 *  2. Hook called inside `if/else`, loops, `switch`, `try/catch`, ternary `? :`, or `&&`/`||`/`??`
 *  3. Hook called inside a nested non-component / non-hook callback function
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const SRC_DIR = path.resolve(process.cwd(), 'src');
const HOOK_NAME_RE = /^use[A-Z][A-Za-z0-9_]*$/;

function collectFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, out);
    } else if (/\.(tsx|ts)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

function getCalleeHookName(callExpr) {
  const expr = callExpr.expression;
  if (ts.isIdentifier(expr) && HOOK_NAME_RE.test(expr.text)) {
    return expr.text;
  }
  if (
    ts.isPropertyAccessExpression(expr) &&
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === 'React' &&
    HOOK_NAME_RE.test(expr.name.text)
  ) {
    return `React.${expr.name.text}`;
  }
  return null;
}

function getFunctionDisplayName(fnNode) {
  if (fnNode.name && ts.isIdentifier(fnNode.name)) {
    return fnNode.name.text;
  }
  const parent = fnNode.parent;
  if (parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
    return parent.name.text;
  }
  if (
    parent &&
    ts.isCallExpression(parent) &&
    parent.parent &&
    ts.isVariableDeclaration(parent.parent) &&
    ts.isIdentifier(parent.parent.name)
  ) {
    // e.g. const Foo = React.memo((...) => ...) or React.forwardRef((...) => ...)
    return parent.parent.name.text;
  }
  if (parent && ts.isPropertyAssignment(parent) && ts.isIdentifier(parent.name)) {
    return parent.name.text;
  }
  return '<anonymous>';
}

function isLikelyComponentOrHookName(name) {
  return /^[A-Z]/.test(name) || HOOK_NAME_RE.test(name);
}

function isFunctionLike(node) {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node)
  );
}

/** Check if a statement or any nested control-flow block (without crossing into nested functions) contains a return/throw. */
function statementMayReturn(node) {
  let found = false;
  function visit(n) {
    if (found) return;
    if (isFunctionLike(n)) return;
    if (ts.isReturnStatement(n)) {
      found = true;
      return;
    }
    ts.forEachChild(n, visit);
  }
  visit(node);
  return found;
}

function checkFile(filePath, violations) {
  const sourceText = fs.readFileSync(filePath, 'utf8');
  const scriptKind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, scriptKind);

  function record(node, message) {
    const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    violations.push({
      file: path.relative(process.cwd(), filePath),
      line: pos.line + 1,
      col: pos.character + 1,
      message,
    });
  }

  function inspectFunction(fnNode) {
    const fnName = getFunctionDisplayName(fnNode);
    const body = fnNode.body;
    if (!body) return;

    // For block bodies, walk top-level statements sequentially to catch hooks after early return
    if (ts.isBlock(body)) {
      let sawReturn = false;
      let firstReturnLine = -1;

      function scanExprOrStmt(node, conditionalReason) {
        if (isFunctionLike(node)) {
          inspectFunction(node);
          return;
        }

        if (ts.isCallExpression(node)) {
          const hookName = getCalleeHookName(node);
          if (hookName) {
            if (!isLikelyComponentOrHookName(fnName)) {
              record(
                node,
                `Hook '${hookName}' called inside non-component/non-hook function '${fnName}'.`,
              );
            } else if (conditionalReason) {
              record(
                node,
                `Hook '${hookName}' called conditionally (${conditionalReason}) in '${fnName}'.`,
              );
            } else if (sawReturn) {
              record(
                node,
                `Hook '${hookName}' called after an earlier return (line ${firstReturnLine}) in '${fnName}' (causes React error #310).`,
              );
            }
          }
        }

        // Control-flow branches make any nested hook call conditional
        if (
          ts.isIfStatement(node) ||
          ts.isForStatement(node) ||
          ts.isForInStatement(node) ||
          ts.isForOfStatement(node) ||
          ts.isWhileStatement(node) ||
          ts.isDoStatement(node) ||
          ts.isSwitchStatement(node) ||
          ts.isTryStatement(node) ||
          ts.isConditionalExpression(node)
        ) {
          const reason = ts.isIfStatement(node)
            ? 'if/else branch'
            : ts.isSwitchStatement(node)
              ? 'switch statement'
              : ts.isTryStatement(node)
                ? 'try/catch block'
                : ts.isConditionalExpression(node)
                  ? 'ternary ? : expression'
                  : 'loop';

          // For if/while/for/ternary, condition/initializer executes unconditionally? No, in loops/branches we flag all inner hooks except the condition of a single top-level `if` — still safer to flag condition hooks in loops too.
          if (ts.isIfStatement(node)) {
            scanExprOrStmt(node.expression, conditionalReason);
            scanExprOrStmt(node.thenStatement, conditionalReason ?? reason);
            if (node.elseStatement) {
              scanExprOrStmt(node.elseStatement, conditionalReason ?? reason);
            }
            return;
          }
          if (ts.isConditionalExpression(node)) {
            scanExprOrStmt(node.condition, conditionalReason);
            scanExprOrStmt(node.whenTrue, conditionalReason ?? reason);
            scanExprOrStmt(node.whenFalse, conditionalReason ?? reason);
            return;
          }
          ts.forEachChild(node, (child) => scanExprOrStmt(child, conditionalReason ?? reason));
          return;
        }

        if (
          ts.isBinaryExpression(node) &&
          (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
            node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
            node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
        ) {
          scanExprOrStmt(node.left, conditionalReason);
          scanExprOrStmt(node.right, conditionalReason ?? 'short-circuit logical expression');
          return;
        }

        ts.forEachChild(node, (child) => scanExprOrStmt(child, conditionalReason));
      }

      for (const stmt of body.statements) {
        scanExprOrStmt(stmt, null);
        if (!sawReturn && statementMayReturn(stmt)) {
          sawReturn = true;
          firstReturnLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
        }
      }
      return;
    }

    // Concise arrow body `() => expr`
    function scanConcise(node, conditionalReason) {
      if (isFunctionLike(node)) {
        inspectFunction(node);
        return;
      }
      if (ts.isCallExpression(node)) {
        const hookName = getCalleeHookName(node);
        if (hookName) {
          if (!isLikelyComponentOrHookName(fnName)) {
            record(
              node,
              `Hook '${hookName}' called inside non-component/non-hook function '${fnName}'.`,
            );
          } else if (conditionalReason) {
            record(
              node,
              `Hook '${hookName}' called conditionally (${conditionalReason}) in '${fnName}'.`,
            );
          }
        }
      }
      ts.forEachChild(node, (child) => scanConcise(child, conditionalReason));
    }
    scanConcise(body, null);
  }

  function walkTop(node) {
    if (isFunctionLike(node)) {
      inspectFunction(node);
      return;
    }
    ts.forEachChild(node, walkTop);
  }

  walkTop(sf);
}

const files = collectFiles(SRC_DIR);
const violations = [];
for (const f of files) {
  checkFile(f, violations);
}

if (violations.length > 0) {
  console.error(`\n[check-hooks] Found ${violations.length} React Rules-of-Hooks violation(s):\n`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line}:${v.col} — ${v.message}`);
  }
  console.error('');
  process.exit(1);
}

console.log(`[check-hooks] OK — checked ${files.length} source files, 0 hook rule violations.`);
