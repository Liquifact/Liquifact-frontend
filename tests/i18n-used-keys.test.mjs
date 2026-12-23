import { test } from "node:test";
import assert from "node:assert/strict";
import { collectUsedKeys, missingUsedKeys } from "../scripts/i18n-used-keys.mjs";

const scan = (source) => collectUsedKeys([{ file: "components/example.jsx", source }]);

test("collects real calls with exact lines, escaped strings and template prefixes", () => {
  const used = scan("t('nav.home');\n t(\"invoice.contsraint\");\n t(`invoice.constraint.${code}`);\n t(`static.key`);\n t('nav\\u002ehome');");
  assert.deepEqual(used.map(({ key, line, prefix }) => ({ key, line, prefix })), [
    { key: "nav.home", line: 1, prefix: false },
    { key: "invoice.contsraint", line: 2, prefix: false },
    { key: "invoice.constraint.", line: 3, prefix: true },
    { key: "static.key", line: 4, prefix: false },
    { key: "nav.home", line: 5, prefix: false },
  ]);
});

test("ignores comments, strings, regexes, JSX text and other functions", () => {
  const source = [
    '// t("comment")', '/* t("block") */',
    'const text = \'t("string")\';', 'const template = `t("template")`;',
    'const regex = /t("regex")/;', 'other("other"); obj.t("method");',
    'const view = <div title=\'t("attribute")\'>t("text"){t("real")}</div>;',
  ].join("\n");
  assert.deepEqual(scan(source).map((item) => item.key), ["real"]);
});

test("checks exact own keys and template families, leaving variable keys unresolved", () => {
  const used = scan('t("nav.home"); t("missing"); t("toString"); t(`invoice.${code}`); t(`typo.${code}`); t(key);');
  assert.deepEqual(missingUsedKeys(used, { "nav.home": "Home", "invoice.ok": "OK" }).map((item) => item.key),
    ["missing", "toString", "typo."]);
});

test("recognizes dictionary helpers imported by server components", () => {
  const used = scan('import { t as translate } from "../lib/i18n/index.js"; translate(dict, "server.key");');
  assert.equal(used[0].key, "server.key");
});

test("finds calls inside template expressions and multiline JSX expressions", () => {
  const used = scan('const value = `prefix ${t("nested.key")}`;\nconst view = <div>{t(\n "jsx.key"\n)}</div>;');
  assert.deepEqual(used.map(({ key, line }) => ({ key, line })), [
    { key: "nested.key", line: 1 }, { key: "jsx.key", line: 3 },
  ]);
});
