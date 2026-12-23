"use client";

import { useEffect, useRef, useState } from "react";
import LocaleSwitcher from "@/components/LocaleSwitcher";
import { useNotifications } from "@/components/NotificationsProvider";
import { useToast } from "@/components/toast/ToastProvider";
import { useLocale, useT } from "@/lib/i18n/I18nProvider";
import { clearLocalData, describeLocalData, BROWSER_NOTIFICATIONS_KEY, LOCAL_DATA_CHANGED_EVENT } from "@/lib/localData";
import { exportBackup, importBackup, inspectBackup, planBackupImport } from "@/lib/backup";
import { DEFAULT_KEY as NOTIFICATIONS_STORE_KEY } from "@/lib/notifications/store";
import { readPref, resolveTheme, THEME_KEY } from "@/lib/theme";
import { DRAFT_KEY } from "@/lib/submitWizard";

function browserStorage(area = "localStorage") {
  try { return window[area]; } catch { return null; }
}

function describeDeviceData() {
  const local = describeLocalData(browserStorage());
  const session = describeLocalData(browserStorage("sessionStorage"), [DRAFT_KEY]);
  return {
    count: local.count + session.count,
    bytes: local.bytes + session.bytes,
    available: local.available && session.available,
    pendingOutboxCount: local.pendingOutboxCount,
  };
}

// Friendly i18n suffix per allowlisted backup key (settings.backup.keys.*).
const BACKUP_KEY_LABELS = {
  [THEME_KEY]: "theme",
  [NOTIFICATIONS_STORE_KEY]: "notifications",
  "liquifact-saved-searches": "savedSearches",
  [BROWSER_NOTIFICATIONS_KEY]: "browserNotifications",
};

function backupEntryText(t, entry) {
  if (entry.action === "skip") return t(`settings.backup.skip.${entry.reason}`);
  if (entry.action === "merge") {
    const detail = entry.added !== undefined
      ? t("settings.backup.detail.searches", { count: entry.added })
      : t("settings.backup.detail.notifications", { followed: entry.addedFollowed ?? 0, events: entry.addedEvents ?? 0 });
    return `${t("settings.backup.action.merge")} — ${detail}`;
  }
  return t(`settings.backup.action.${entry.action}`);
}

function applyTheme(pref) {
  const theme = resolveTheme(pref, window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false);
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
    meta.setAttribute("content", theme === "dark" ? "#0a0e1f" : "#f7f8fc");
  });
}

export default function SettingsView() {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const notifications = useNotifications();
  const [pref, setPref] = useState("system");
  const [summary, setSummary] = useState(null);
  const [permissionBusy, setPermissionBusy] = useState(false);
  const [pendingBackup, setPendingBackup] = useState(null);
  const [importMode, setImportMode] = useState("merge");
  const dialog = useRef(null);
  const clearButton = useRef(null);
  const cancelButton = useRef(null);
  const importDialog = useRef(null);
  const importCancelButton = useRef(null);
  const importConfirmButton = useRef(null);
  const fileInput = useRef(null);

  useEffect(() => {
    const update = () => {
      const storage = browserStorage();
      setPref(readPref(storage));
      setSummary(describeDeviceData());
    };
    update();
    window.addEventListener("storage", update);
    window.addEventListener(LOCAL_DATA_CHANGED_EVENT, update);
    return () => {
      window.removeEventListener("storage", update);
      window.removeEventListener(LOCAL_DATA_CHANGED_EVENT, update);
    };
  }, []);

  function chooseTheme(next) {
    setPref(next);
    applyTheme(next);
    try {
      const storage = browserStorage();
      if (!storage) throw new Error("unavailable");
      storage.setItem(THEME_KEY, next);
      window.dispatchEvent(new CustomEvent(LOCAL_DATA_CHANGED_EVENT, { detail: { keys: [THEME_KEY] } }));
    } catch { toast.push({ kind: "error", title: t("settings.saveFailed") }); }
  }

  async function toggleNotifications() {
    if (permissionBusy) return;
    setPermissionBusy(true);
    try {
      const enabled = !notifications.browserEnabled;
      const result = await notifications.setBrowserEnabled(enabled);
      toast.push({ kind: result === "granted" || result === "disabled" ? "success" : "error",
        title: t(`settings.notifications.${result === "granted" ? "enabled" : result}`) });
      setSummary(describeDeviceData());
    } catch { toast.push({ kind: "error", title: t("settings.notifications.failed") }); }
    finally { setPermissionBusy(false); }
  }

  function closeDialog() {
    dialog.current?.close();
    clearButton.current?.focus();
  }

  // Show the import confirmation dialog whenever a backup file was accepted.
  useEffect(() => {
    if (pendingBackup) {
      importDialog.current?.showModal();
      importCancelButton.current?.focus();
    } else {
      importDialog.current?.close();
    }
  }, [pendingBackup]);

  function exportBackupFile() {
    try {
      const backup = exportBackup(browserStorage());
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      try {
        const a = document.createElement("a");
        a.href = url;
        a.download = `liquifact-backup-${new Date().toISOString().slice(0, 10)}.json`;
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        a.remove();
      } finally {
        URL.revokeObjectURL(url);
      }
      toast.push({ kind: "success", title: t("settings.backup.exported") });
    } catch {
      toast.push({ kind: "error", title: t("settings.backup.exportFailed") });
    }
  }

  function readFileText(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(reader.error || new Error("read failed"));
      reader.readAsText(file);
    });
  }

  async function onImportFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    let text;
    try {
      text = await readFileText(file);
    } catch {
      toast.push({ kind: "error", title: t("settings.backup.importFailed") });
      return;
    }
    const inspected = inspectBackup(text);
    if (!inspected.ok) {
      toast.push({ kind: "error", title: t(`settings.backup.error.${inspected.error}`) });
      return;
    }
    setImportMode("merge");
    setPendingBackup(inspected.backup);
  }

  function confirmImport() {
    if (!pendingBackup) return;
    const storage = browserStorage();
    const result = importBackup(storage, pendingBackup, { mode: importMode });
    const importedKeys = result.imported || [];
    if (importedKeys.includes(THEME_KEY)) applyTheme(readPref(storage));
    if (importedKeys.length) {
      window.dispatchEvent(new CustomEvent(LOCAL_DATA_CHANGED_EVENT, { detail: { keys: importedKeys } }));
    }
    setPendingBackup(null);
    const message = result.ok
      ? importedKeys.length ? "settings.backup.imported" : "settings.backup.nothingImported"
      : "settings.backup.importFailed";
    toast.push({ kind: result.ok ? "success" : "error", title: t(message) });
  }

  function confirmClear() {
    const storage = browserStorage();
    const result = clearLocalData(storage);
    const sessionResult = clearLocalData(browserStorage("sessionStorage"), [DRAFT_KEY]);
    window.dispatchEvent(new CustomEvent(LOCAL_DATA_CHANGED_EVENT, { detail: { keys: result.removed } }));
    if (result.removed.includes(THEME_KEY)) applyTheme("system");
    setPref(readPref(storage));
    setSummary(describeDeviceData());
    closeDialog();
    const success = result.success && sessionResult.success;
    toast.push({ kind: success ? "success" : "error", title: t(success ? "settings.cleared" : "settings.clearFailed") });
  }

  const notificationState = !notifications.supported ? "unsupported" : notifications.permission;
  const importPlan = pendingBackup ? planBackupImport(browserStorage(), pendingBackup, { mode: importMode }) : null;
  const importableCount = importPlan ? importPlan.entries.filter((entry) => entry.action !== "skip").length : 0;
  return (
    <section className="section-sm settings-page">
      <div className="container">
        <header className="settings-heading">
          <p className="eyebrow">LiquiFact</p>
          <h1>{t("settings.title")}</h1>
          <p className="lead">{t("settings.lead")}</p>
        </header>
        <div className="grid grid-2 settings-grid">
          <section className="card" aria-labelledby="settings-appearance">
            <h2 id="settings-appearance">{t("settings.appearance")}</h2>
            <fieldset className="settings-themes">
              <legend>{t("settings.theme")}</legend>
              {["light", "dark", "system"].map((value) => (
                <label key={value} className="settings-theme">
                  <input type="radio" name="settings-theme" value={value} checked={pref === value} onChange={() => chooseTheme(value)} />
                  {t(`settings.theme.${value}`)}
                </label>
              ))}
            </fieldset>
            <div className="settings-language"><LocaleSwitcher id="settings-locale" /></div>
          </section>
          <section className="card" aria-labelledby="settings-notifications">
            <h2 id="settings-notifications">{t("settings.notifications.title")}</h2>
            <p className="muted" id="settings-notification-help">{t("settings.notifications.help")}</p>
            <label className="settings-check">
              <input type="checkbox" checked={notifications.browserEnabled} disabled={!notifications.supported || notifications.permission === "denied" || permissionBusy}
                onChange={toggleNotifications} aria-describedby="settings-notification-help settings-permission" />
              {t("settings.notifications.label")}
            </label>
            <p id="settings-permission" className="muted">{t("settings.notifications.permission", { permission: t(`settings.notifications.${notificationState}`) })}</p>
            {notifications.permission === "denied" && <p>{t("settings.notifications.blockedHelp")}</p>}
          </section>
          <section className="card settings-data" aria-labelledby="settings-local-data">
            <h2 id="settings-local-data">{t("settings.localData")}</h2>
            <p className="muted">{t("settings.dataHelp")}</p>
            <p role="status">{summary ? summary.available
              ? t("settings.summary", { count: summary.count, bytes: new Intl.NumberFormat(locale).format(summary.bytes) })
              : t("settings.storageUnavailable") : t("settings.loading")}</p>
            <div className="btn-row" style={{ marginTop: 12 }}>
              <button type="button" className="btn btn-ghost" disabled={!summary || permissionBusy} onClick={exportBackupFile}>
                {t("settings.backup.export")}
              </button>
              <button type="button" className="btn btn-ghost" disabled={!summary || permissionBusy} onClick={() => fileInput.current?.click()}>
                {t("settings.backup.import")}
              </button>
            </div>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              tabIndex={-1}
              aria-label={t("settings.backup.inputLabel")}
              onChange={onImportFile}
            />
            {summary?.pendingOutboxCount > 0 && (
              <p className="muted" role="status">{t("settings.outboxPending", { count: summary.pendingOutboxCount })}</p>
            )}
            <button type="button" className="btn btn-ghost" ref={clearButton} disabled={!summary || permissionBusy} onClick={() => { dialog.current.showModal(); cancelButton.current?.focus(); }}>
              {t("settings.clear")}
            </button>
          </section>
        </div>
        <dialog ref={dialog} className="sme-confirm-dialog" aria-labelledby="settings-clear-title" aria-describedby="settings-clear-description"
          onCancel={(event) => { event.preventDefault(); closeDialog(); }}>
          <h2 id="settings-clear-title">{t("settings.confirmTitle")}</h2>
          <p id="settings-clear-description">{t("settings.confirmBody")}</p>
          {summary?.pendingOutboxCount > 0 && (
            <p className="muted">{t("settings.outboxPending", { count: summary.pendingOutboxCount })}</p>
          )}
          <div className="btn-row">
            <button type="button" ref={cancelButton} className="btn btn-ghost" onClick={closeDialog}>{t("settings.cancel")}</button>
            <button type="button" className="btn btn-primary" onClick={confirmClear}>{t("settings.confirmClear")}</button>
          </div>
        </dialog>
        <dialog ref={importDialog} className="sme-confirm-dialog" aria-labelledby="settings-import-title" aria-describedby="settings-import-description"
          onCancel={(event) => { event.preventDefault(); setPendingBackup(null); }}>
          <h2 id="settings-import-title">{t("settings.backup.confirmTitle")}</h2>
          <p id="settings-import-description">{t("settings.backup.confirmBody")}</p>
          <fieldset className="settings-themes">
            <legend>{t("settings.backup.modeLabel")}</legend>
            {(["merge", "replace"]).map((mode) => (
              <label key={mode} className="settings-theme">
                <input type="radio" name="settings-import-mode" checked={importMode === mode} onChange={() => setImportMode(mode)} />
                {t(`settings.backup.mode.${mode}`)}
              </label>
            ))}
          </fieldset>
          {importPlan && (
            <ul className="settings-backup-report">
              {importPlan.entries.map((entry) => (
                <li key={entry.key}>
                  <strong>{BACKUP_KEY_LABELS[entry.key] ? t(`settings.backup.keys.${BACKUP_KEY_LABELS[entry.key]}`) : entry.key}</strong>
                  {" — "}
                  {backupEntryText(t, entry)}
                </li>
              ))}
            </ul>
          )}
          <div className="btn-row">
            <button type="button" ref={importCancelButton} className="btn btn-ghost" onClick={() => setPendingBackup(null)}>{t("settings.cancel")}</button>
            <button type="button" ref={importConfirmButton} className="btn btn-primary" onClick={confirmImport} disabled={importableCount === 0}>
              {t("settings.backup.confirmImport")}
            </button>
          </div>
        </dialog>
      </div>
    </section>
  );
}
