import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/** Return source paths in the translation-bearing application directories. */
export function sourceFiles(root) {
  const files = [];
  function visit(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (/\.[cm]?[jt]sx?$/.test(entry.name)) files.push(path);
    }
  }
  for (const dir of ["app", "components", "lib"]) visit(join(root, dir));
  return files.sort();
}

/**
 * Collect literal keys and static template prefixes from real t() calls.
 * Accept file paths or { file, source } fixtures. Dynamic variables are not
 * resolved; a template prefix only proves that its key family exists.
 */
export function collectUsedKeys(files) {
  const used = [];
  for (const input of files) {
    const file = typeof input === "string" ? input : input.file;
    const source = typeof input === "string" ? readFileSync(file, "utf8") : input.source;
    const kind = /\.[cm]?ts$/.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.TSX;
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
    // Server components import the unbound t(dict, key) helper directly.
    const dictionaryHelpers = new Set();
    for (const statement of tree.statements) {
      if (!ts.isImportDeclaration(statement) || !/i18n/.test(statement.moduleSpecifier.text)) continue;
      const bindings = statement.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const specifier of bindings.elements) {
          if ((specifier.propertyName || specifier.name).text === "t") dictionaryHelpers.add(specifier.name.text);
        }
      }
    }
    function visit(node) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const name = node.expression.text;
        const arg = node.arguments[dictionaryHelpers.has(name) ? 1 : 0];
        if ((name === "t" || dictionaryHelpers.has(name)) && arg) {
          const literal = ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg);
          const template = ts.isTemplateExpression(arg);
          if (literal || template) {
            const key = literal ? arg.text : arg.head.text;
            const { line } = tree.getLineAndCharacterOfPosition(arg.getStart(tree));
            used.push({ file, line: line + 1, key, prefix: template });
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(tree);
  }
  return used;
}

export function missingUsedKeys(used, dictionary) {
  const keys = Object.keys(dictionary);
  return used.filter(({ key, prefix }) => prefix
    ? !keys.some((candidate) => candidate.startsWith(key))
    : !Object.prototype.hasOwnProperty.call(dictionary, key));
}
