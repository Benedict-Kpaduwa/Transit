import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/** Attributes that are read out or shown. */
const SPOKEN = new Set(["aria-label", "title", "placeholder", "alt", "label", "aria-description", "aria-roledescription"]);
const hasWords = (text: string) => /[A-Za-z]{2,}/.test(text);

export function sourceFiles(folder = "src"): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.tsx?$/.test(name) && !name.endsWith(".d.ts"))
    .map((name) => join(folder, name));
}

const parse = (path: string) =>
  ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

function walk(node: ts.Node, visit: (node: ts.Node) => void) {
  visit(node);
  node.forEachChild((child) => walk(child, visit));
}

/** Text written straight into the markup, which nobody will translate. */
export function untranslated(path: string): string[] {
  const file = parse(path);
  const found: string[] = [];
  const report = (node: ts.Node, text: string) => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart());
    found.push(`${path}:${line + 1} ${text.trim().replace(/\s+/g, " ")}`);
  };
  /** The literals an expression can come to, not those it only compares with. */
  const results = (node: ts.Expression): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (hasWords(node.text)) report(node, node.text);
    } else if (ts.isTemplateExpression(node)) {
      if (hasWords([node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(" "))) {
        report(node, node.getText());
      }
    } else if (ts.isConditionalExpression(node)) {
      results(node.whenTrue);
      results(node.whenFalse);
    } else if (ts.isBinaryExpression(node)) {
      if (["&&", "||", "??", "+"].includes(node.operatorToken.getText())) results(node.right);
      if (["||", "??", "+"].includes(node.operatorToken.getText())) results(node.left);
    } else if (ts.isParenthesizedExpression(node)) results(node.expression);
  };
  walk(file, (node) => {
    if (ts.isJsxText(node) && hasWords(node.text)) report(node, node.text);
    if (ts.isJsxAttribute(node) && SPOKEN.has(node.name.getText()) && node.initializer) {
      if (ts.isStringLiteral(node.initializer)) results(node.initializer);
      else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) results(node.initializer.expression);
    }
    if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent) && node.expression) results(node.expression);
  });
  return found;
}

/** Every sentence given to t() or plural(), either branch of a condition included. */
export function sentences(path: string): string[] {
  const found: string[] = [];
  const take = (node: ts.Expression): void => {
    if (ts.isStringLiteral(node)) found.push(node.text);
    else if (ts.isConditionalExpression(node)) [node.whenTrue, node.whenFalse].forEach(take);
    else if (ts.isParenthesizedExpression(node)) take(node.expression);
  };
  walk(parse(path), (node) => {
    if (!ts.isCallExpression(node) || !["t", "plural"].includes(node.expression.getText())) return;
    node.arguments.forEach(take);
  });
  return found;
}
