import { test } from "node:test";
import assert from "node:assert/strict";
import en from "../lib/i18n/dictionaries/en.js";
import es from "../lib/i18n/dictionaries/es.js";
import pt from "../lib/i18n/dictionaries/pt.js";
import { SUPPORTED_LOCALES } from "../lib/i18n/index.js";
import { checkDictionaries } from "../scripts/check-i18n.mjs";
import { comparePlaceholders, extractPlaceholders } from "../scripts/i18n-placeholders.mjs";

test("extractPlaceholders returns sorted unique placeholder names", () => {
  assert.deepEqual(extractPlaceholders("No variables here"), []);
  assert.deepEqual(extractPlaceholders("© {year} LiquiFact"), ["year"]);
  assert.deepEqual(extractPlaceholders("Hello {name}, welcome to {city}! Bye {name}."), ["city", "name"]);
  assert.deepEqual(
    extractPlaceholders({ one: "{count} invoice for {name}", other: "{count} invoices for {name}" }),
    ["count", "name"],
  );
});

test("comparePlaceholders passes when shared keys have identical placeholder sets", () => {
  const ref = {
    "footer.legal": "© {year} LiquiFact",
    "locale.changed": "Language changed to {language}",
    "greeting.full": "Hello {first} {last}",
    "nav.home": "Home",
  };
  const target = {
    "footer.legal": "LiquiFact © {year}",
    "locale.changed": "Idioma cambiado a {language}",
    "greeting.full": "Hola {last}, {first}",
    "nav.home": "Inicio",
  };

  const result = comparePlaceholders(ref, { es: target });
  assert.equal(result.ok, true);
  assert.deepEqual(result.mismatches, []);
  assert.deepEqual(result.errors, []);
});

test("comparePlaceholders fails when a translation drops a placeholder", () => {
  const ref = {
    "footer.legal": "© {year} LiquiFact",
    "locale.changed": "Language changed to {language}",
  };
  const target = {
    "footer.legal": "© LiquiFact",
    "locale.changed": "Idioma cambiado a {language}",
  };

  const result = comparePlaceholders(ref, { es: target });
  assert.equal(result.ok, false);
  assert.equal(result.mismatches.length, 1);
  assert.equal(result.mismatches[0].key, "footer.legal");
  assert.deepEqual(result.mismatches[0].expected, ["year"]);
  assert.deepEqual(result.mismatches[0].actual, []);
  assert.match(result.mismatches[0].message, /footer\.legal/);
  assert.match(result.mismatches[0].message, /\{year\}/);
  assert.match(result.mismatches[0].message, /\(none\)/);
});

test("comparePlaceholders fails when a translation renames or adds an extra placeholder", () => {
  const ref = {
    "locale.changed": "Language changed to {language}",
    "invoice.debtor": "Debtor: {name}",
  };
  const target = {
    "locale.changed": "Idioma cambiado a {idioma}",
    "invoice.debtor": "Deudor: {name} ({company})",
  };

  const result = comparePlaceholders(ref, { es: target });
  assert.equal(result.ok, false);
  assert.equal(result.mismatches.length, 2);

  const byKey = Object.fromEntries(result.mismatches.map((m) => [m.key, m]));
  assert.deepEqual(byKey["locale.changed"].expected, ["language"]);
  assert.deepEqual(byKey["locale.changed"].actual, ["idioma"]);
  assert.match(byKey["locale.changed"].message, /locale\.changed/);
  assert.match(byKey["locale.changed"].message, /\{language\}/);
  assert.match(byKey["locale.changed"].message, /\{idioma\}/);

  assert.deepEqual(byKey["invoice.debtor"].expected, ["name"]);
  assert.deepEqual(byKey["invoice.debtor"].actual, ["company", "name"]);
  assert.match(byKey["invoice.debtor"].message, /invoice\.debtor/);
  assert.match(byKey["invoice.debtor"].message, /\{name\}/);
  assert.match(byKey["invoice.debtor"].message, /\{company\}/);
});

test("comparePlaceholders ignores non-shared keys so key-parity and placeholder-parity stay orthogonal", () => {
  const ref = {
    "shared.key": "Value {x}",
    "only.in.en": "Missing {y}",
  };
  const target = {
    "shared.key": "Valor {x}",
    "only.in.es": "Extra {z}",
  };

  const result = comparePlaceholders(ref, { es: target });
  assert.equal(result.ok, true);
  assert.deepEqual(result.mismatches, []);
});

test("comparePlaceholders accepts a single target dictionary directly", () => {
  const ref = { "invoice.fundedAria": "{pct}% funded" };
  const badTarget = { "invoice.fundedAria": "{percent}% financiado" };

  const result = comparePlaceholders(ref, badTarget);
  assert.equal(result.ok, false);
  assert.equal(result.mismatches.length, 1);
  assert.equal(result.mismatches[0].key, "invoice.fundedAria");
  assert.match(result.mismatches[0].message, /invoice\.fundedAria/);
  assert.match(result.mismatches[0].message, /\{pct\}/);
  assert.match(result.mismatches[0].message, /\{percent\}/);
});

test("checkDictionaries checks every supported locale, including pt", () => {
  const result = checkDictionaries();
  assert.equal(result.ok, true, `Unexpected errors:\n${result.errors.join("\n")}`);
  assert.deepEqual(result.locales, SUPPORTED_LOCALES);
  assert.ok(result.locales.includes("pt"));
  assert.equal(result.referenceName, "en");
  assert.ok(result.keyCount > 0);
});

test("checkDictionaries detects key and placeholder drift for arbitrary locale sets", () => {
  const result = checkDictionaries(
    {
      en: { "nav.home": "Home", "nav.docs": "Docs", "invoice.debtor": "Debtor: {name}" },
      xx: { "nav.home": "Início", "invoice.debtor": "Devedor: {nome}", "extra.key": "Extra" },
    },
    "en",
  );
  assert.equal(result.ok, false);
  assert.deepEqual(result.locales, ["en", "xx"]);
  assert.ok(result.errors.some((error) => /"xx" is missing keys: nav\.docs/.test(error)));
  assert.ok(result.errors.some((error) => /"xx" has keys not in "en": extra\.key/.test(error)));
  assert.ok(
    result.errors.some(
      (error) => /invoice\.debtor/.test(error) && /\{name\}/.test(error) && /\{nome\}/.test(error),
    ),
  );
});

test("current en, es and pt dictionaries pass placeholder parity", () => {
  const result = comparePlaceholders(en, { es, pt });
  assert.equal(result.ok, true, `Unexpected mismatches:\n${result.errors.join("\n")}`);
  assert.deepEqual(result.mismatches, []);
});

test("check-i18n CLI rejects missing source keys with file and line and accepts matching prefixes", async () => {
  const { mkdtemp, mkdir, readFile, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const root = await mkdtemp(join(tmpdir(), "liquifact-i18n-"));
  try {
    for (const dir of ["scripts", "app", "components", "lib/i18n/dictionaries"]) {
      await mkdir(join(root, dir), { recursive: true });
    }
    await writeFile(join(root, "package.json"), '{"type":"module"}');
    const scanner = new URL("../scripts/i18n-used-keys.mjs", import.meta.url).href;
    const check = (await readFile(new URL("../scripts/check-i18n.mjs", import.meta.url), "utf8"))
      .replace('"./i18n-used-keys.mjs"', JSON.stringify(scanner));
    await writeFile(join(root, "scripts/check-i18n.mjs"), check);
    await writeFile(join(root, "scripts/i18n-placeholders.mjs"),
      await readFile(new URL("../scripts/i18n-placeholders.mjs", import.meta.url)));
    for (const locale of ["en", "es"]) {
      await writeFile(join(root, `lib/i18n/dictionaries/${locale}.js`),
        'export default {"invoice.constraint.ok": "OK"};');
    }
    const source = join(root, "components/example.jsx");
    await writeFile(source, '// fixture\nt("invoice.contsraint");\n');
    const run = () => spawnSync(process.execPath, [join(root, "scripts/check-i18n.mjs")], { encoding: "utf8" });
    const missing = run();
    assert.equal(missing.status, 1, missing.stderr);
    assert.ok(missing.stderr.includes(`${source}:2:`), missing.stderr);
    assert.match(missing.stderr, /invoice\.contsraint/);
    await writeFile(source, 't(`invoice.constraint.${code}`);');
    const valid = run();
    assert.equal(valid.status, 0, valid.stderr);
    await writeFile(source, 't(`invalid.prefix.${code}`);');
    const invalidPrefix = run();
    assert.equal(invalidPrefix.status, 1);
    assert.match(invalidPrefix.stderr, /missing English key prefix "invalid\.prefix\."/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
