import { test } from "node:test";
import assert from "node:assert/strict";
import en from "../lib/i18n/dictionaries/en.js";
import es from "../lib/i18n/dictionaries/es.js";
import pt from "../lib/i18n/dictionaries/pt.js";
import { SUPPORTED_LOCALES, getDictionary, parseAcceptLanguage, resolveLocale, t } from "../lib/i18n/index.js";

test("t() interpolates {var} placeholders", () => {
  assert.equal(t(en, "invoice.debtor", { name: "Acme" }), "Debtor: Acme");
  assert.equal(t(es, "invoice.debtor", { name: "Acme" }), "Deudor: Acme");
  assert.equal(t(pt, "invoice.debtor", { name: "Acme" }), "Devedor: Acme");
  assert.equal(t({ a: "Hi {who}, {missing}" }, "a", { who: "Ana" }), "Hi Ana, {missing}");
});

test("t() picks plural forms with Intl.PluralRules", () => {
  const dict = { items: { one: "{count} invoice", other: "{count} invoices" } };
  assert.equal(t(dict, "items", { count: 1, locale: "en" }), "1 invoice");
  assert.equal(t(dict, "items", { count: 3, locale: "en" }), "3 invoices");
  const esDict = { items: { one: "{count} factura", many: "{count} de facturas", other: "{count} facturas" } };
  assert.equal(t(esDict, "items", { count: 1, locale: "es" }), "1 factura");
  assert.equal(t(esDict, "items", { count: 1000000, locale: "es" }), "1000000 de facturas");
  assert.equal(t(esDict, "items", { count: 5, locale: "es" }), "5 facturas");
  assert.equal(t(pt, "invoice.dueStatus.overdue", { count: 1, locale: "pt" }), "Em atraso há 1 dia");
  assert.equal(t(pt, "invoice.dueStatus.overdue", { count: 3, locale: "pt" }), "Em atraso há 3 dias");
  assert.equal(t(pt, "invoice.dueStatus.overdue", { count: 1000000, locale: "pt" }), "Em atraso há 1000000 de dias");
});

test("t() falls back to English for a missing key, then to the key itself", () => {
  assert.equal(t({}, "nav.home"), "Home");
  assert.equal(t({}, "does.not.exist"), "does.not.exist");
});

test("missing-key warning is logged once in development only", () => {
  const original = console.warn;
  const prevEnv = process.env.NODE_ENV;
  const calls = [];
  console.warn = (m) => calls.push(m);
  try {
    process.env.NODE_ENV = "development";
    t({}, "nav.docs");
    t({}, "nav.docs");
    assert.equal(calls.length, 1);
    process.env.NODE_ENV = "production";
    t({}, "nav.toggle");
    assert.equal(calls.length, 1);
  } finally {
    console.warn = original;
    process.env.NODE_ENV = prevEnv;
  }
});

test("supported locales expose identical key sets", () => {
  assert.deepEqual(SUPPORTED_LOCALES, ["en", "es", "pt"]);
  const reference = Object.keys(en).sort();
  for (const locale of SUPPORTED_LOCALES) {
    assert.deepEqual(Object.keys(getDictionary(locale)).sort(), reference, `${locale} keys differ from en`);
  }
  assert.deepEqual(Object.keys(es).sort(), reference);
  assert.deepEqual(Object.keys(pt).sort(), reference);
});

test("locale resolution: cookie -> Accept-Language -> en", () => {
  assert.equal(resolveLocale({ cookie: "es", acceptLanguage: "en-US" }), "es");
  assert.equal(resolveLocale({ cookie: "pt", acceptLanguage: "en-US" }), "pt");
  assert.equal(resolveLocale({ cookie: "fr", acceptLanguage: "es-MX,es;q=0.9" }), "es");
  assert.equal(resolveLocale({ acceptLanguage: "fr-FR,es;q=0.8,en;q=0.5" }), "es");
  assert.equal(resolveLocale({ acceptLanguage: "pt-BR" }), "pt");
  assert.equal(resolveLocale({ acceptLanguage: "de,fr" }), "en");
  assert.equal(resolveLocale({}), "en");
  assert.equal(resolveLocale(), "en");
});

test("parseAcceptLanguage honours q-values, ignores q=0, and maps regional Portuguese", () => {
  assert.equal(parseAcceptLanguage("en;q=0.4,es;q=0.9"), "es");
  assert.equal(parseAcceptLanguage("es;q=0,en"), "en");
  assert.equal(parseAcceptLanguage("pt-BR"), "pt");
  assert.equal(parseAcceptLanguage("pt-PT"), "pt");
  assert.equal(parseAcceptLanguage("pt-BR,pt;q=0.9,en;q=0.8"), "pt");
  assert.equal(parseAcceptLanguage("fr-FR,pt-PT;q=0.7,en;q=0.5"), "pt");
  assert.equal(parseAcceptLanguage(""), null);
});

test("getDictionary falls back to English for unsupported locales", () => {
  assert.equal(getDictionary("es"), es);
  assert.equal(getDictionary("pt"), pt);
  assert.equal(getDictionary("xx"), en);
});
