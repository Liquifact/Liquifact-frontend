# Settings component API

`/settings` provides device preferences and a confirmed local-data reset. It is linked from the product links in `components/SiteFooter.jsx`.

## Route and component

- `app/settings/page.js` exports `SettingsRoute` and localized `generateMetadata()`.
- `app/settings/SettingsView.jsx` exports the client `SettingsView`. It takes no props and runs within the existing `I18nProvider`, `ToastProvider` and `NotificationsProvider` from the application layout.
- Appearance uses labelled native theme radio inputs: light, dark and system. Changes apply immediately, persist using `liquifact-theme`, and synchronize the existing header toggle. System follows the browser's color preference.
- Language reuses `components/LocaleSwitcher.jsx`. Its optional `id` prop defaults to `locale-select`; settings uses `settings-locale` so the footer select has a distinct label target. Changes set the existing `liquifact-locale` cookie and refresh the route. English, Spanish and Brazilian Portuguese are supported.
- Browser alerts use the existing notification provider. Permission is requested only on an explicit enable action and only if the browser has not already decided. Users can disable LiquiFact alerts without revoking browser permission. Blocked permission explains how to enable it in browser site settings; unsupported browsers keep the control disabled.
- Local data shows the number of known stored entries and an approximate byte count. A native modal dialog requires confirmation before deletion, focuses Cancel on opening, supports Escape and returns focus to the trigger. Success or partial failure appears through the existing accessible toast provider.
- Backup adds Export (downloads a JSON file) and Import (file picker plus a confirmation dialog showing a per-key report and a merge/replace choice) to the same card. Import writes nothing until confirmed and fires `LOCAL_DATA_CHANGED_EVENT` afterwards so providers refresh.

## Local-data helpers

`lib/localData.js` exports:

| Export | Contract |
| --- | --- |
| `STORAGE_KEYS` | Frozen list of known theme, notification, transaction, invoice-draft and browser-alert preference keys. |
| `describeLocalData(storage, keys = STORAGE_KEYS)` | Returns `{ entries, count, bytes, available }`. Each entry is `{ key, present, bytes, readable }`. Bytes estimate UTF-16 key/value storage, not an exact browser quota measurement. Optional keys are filtered against the known list. Raw values are never returned. Throwing or missing storage produces unreadable entries and `available: false`. |
| `clearLocalData(storage, keys = STORAGE_KEYS)` | Deduplicates and filters the requested keys through `STORAGE_KEYS`, calls only `removeItem`, and returns `{ removed, failed, success }`. It continues after individual failures. Unknown keys are never removed; `storage.clear()` is never used. `removed` means removal succeeded, including an already absent key. |
| `BROWSER_NOTIFICATIONS_KEY` | `liquifact-browser-notifications`; stores an explicit `true`/`false` alert preference. |
| `LOCAL_DATA_CHANGED_EVENT` | `liquifact-local-data-changed`; dispatched after settings changes with `{ detail: { keys } }` listing successfully changed keys. Providers listen to synchronize memory in the current tab. |

The reset inspects/clears known localStorage keys and also the current tab’s `liquifact-submit-draft` in sessionStorage, where the invoice form actually saves drafts. It does not clear other sessionStorage keys or drafts in other tabs.

Known keys are `liquifact-theme`, `liquifact.notifications.v1`, `liquifact-txs`, `liquifact-submit-draft` and `liquifact-browser-notifications`. Other apps' data, unknown keys, language cookies, wallet access and on-chain invoices are preserved. Clearing does not change a browser's notification permission. Alerts remain disabled until explicitly enabled again.

The notification store exposes `reload()` to rehydrate after deletion. Notification memory and followed invoices refresh immediately; a poll that finishes after all followed invoices are cleared does not recreate deleted state. Transaction and theme widgets also refresh after settings changes. The reset clears local history only; it does not cancel, alter or initiate any Stellar transaction.

## Backup helpers

`lib/backup.js` exports a validated JSON backup of local preferences (no backend involved):

| Export | Contract |
| --- | --- |
| `BACKUP_KEYS` | Frozen allowlist: `liquifact-theme`, `liquifact.notifications.v1`, `liquifact-saved-searches`, `liquifact-browser-notifications`. Transaction history, the submit draft and wallet identifiers are never exported. |
| `exportBackup(storage, { now })` | Returns `{ app: "liquifact", version, createdAt, data }` where `data` maps each present allowlisted key to its raw stored string. Missing or unreadable keys are omitted. |
| `inspectBackup(json)` | Parses and validates file text (or an already-parsed object): JSON shape, `app`, `version` and the 256 KB size cap. Returns `{ ok, backup }` or `{ ok: false, error }` with a stable error code; never writes. |
| `planBackupImport(storage, backup, { mode })` | Validates each entry against its store schema and computes the value to write, without writing. Entries are `{ key, action: "set" \| "merge" \| "skip", reason?, value?, ... }`; unknown keys and invalid values are skipped. Merge unions collections (saved searches up to `MAX_SAVED_SEARCHES`, followed ids and deduped events up to `MAX_EVENTS`) while scalars take the incoming value. |
| `importBackup(storage, json, { mode })` | `inspectBackup` + `planBackupImport` + writes, returning `{ ok, mode, error?, imported, results }` — a per-key report. Malformed, oversize or wrong-app files are rejected before anything is written. |

`mode` is `"merge"` (default) or `"replace"`. SettingsView previews the plan in its confirmation dialog and only calls `importBackup` on confirm.

## Verification

```sh
node --test tests/localData.test.mjs
node scripts/check-i18n.mjs
npm run test:ui -- tests-ui/SettingsView.test.jsx
npm test
npm run build
```

Tests use injected/throwing storage, synthetic notification and transaction data, and mocked browser permission calls. No production credentials or funded transactions are required.
