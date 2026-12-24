import { fileURLToPath } from "node:url";
import { collectUsedKeys, missingUsedKeys, sourceFiles } from "./i18n-used-keys.mjs";
import { pathToFileURL } from "node:url";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, getDictionary } from "../lib/i18n/index.js";
import { comparePlaceholders } from "./i18n-placeholders.mjs";

function supportedDictionaries() {
  return Object.fromEntries(SUPPORTED_LOCALES.map((locale) => [locale, getDictionary(locale)]));
}

export function checkDictionaries(dictionaries = supportedDictionaries(), referenceName = DEFAULT_LOCALE) {
  const errors = [];
  const referenceDict = dictionaries[referenceName];
  if (!referenceDict) {
    return {
      ok: false,
      errors: [`[check-i18n] Reference locale "${referenceName}" is not in the dictionary set.`],
      locales: Object.keys(dictionaries),
      referenceName,
      keyCount: 0,
    };
  }

  const reference = Object.keys(referenceDict).sort();

  for (const [name, dict] of Object.entries(dictionaries)) {
    if (name === referenceName) continue;
    const keys = new Set(Object.keys(dict));
    const missing = reference.filter((k) => !keys.has(k));
    const extra = [...keys].filter((k) => !(k in referenceDict));
    if (missing.length || extra.length) {
      if (missing.length) errors.push(`[check-i18n] "${name}" is missing keys: ${missing.join(", ")}`);
      if (extra.length) errors.push(`[check-i18n] "${name}" has keys not in "${referenceName}": ${extra.join(", ")}`);
    }
  }

  const placeholderCheck = comparePlaceholders(referenceDict, dictionaries, referenceName);
  if (!placeholderCheck.ok) errors.push(...placeholderCheck.errors);

  return { ok: errors.length === 0, errors, locales: Object.keys(dictionaries), referenceName, keyCount: reference.length };
}

const root = fileURLToPath(new URL("../", import.meta.url));
let failed = false;
for (const item of missingUsedKeys(collectUsedKeys(sourceFiles(root)), getDictionary(DEFAULT_LOCALE))) {
  failed = true;
  console.error(`[check-i18n] ${item.file}:${item.line}: missing English ${item.prefix ? "key prefix" : "key"} "${item.key}"`);
}

const isEntryPoint = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntryPoint) {
  const result = checkDictionaries();
  if (!result.ok) {
    for (const error of result.errors) console.error(error);
    process.exit(1);
  }
  console.log(
    `[check-i18n] OK — ${result.locales.join(", ")} share ${result.keyCount} keys with matching placeholders.`,
  );
}
