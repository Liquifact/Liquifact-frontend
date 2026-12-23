"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useT } from "@/lib/i18n/I18nProvider";
import { loadAttestations, matchDigest } from "@/lib/escrow/attestation";
import { PDF_MAX_BYTES, sha256Hex, validatePdfFile } from "@/lib/validation/pdf";

function formatMegabytes(bytes) {
  return String(Number((bytes / (1024 * 1024)).toFixed(2)));
}

/**
 * Verify a local PDF fingerprint against one escrow's on-chain attestations.
 * @param {object} props
 * @param {string} props.contractId
 * @param {number} [props.pageSize]
 * @param {function} [props.loadAttestationsFn]
 * @param {number} [props.maxBytes]
 */
export default function DocumentVerifier({
  contractId,
  pageSize,
  loadAttestationsFn = loadAttestations,
  maxBytes = PDF_MAX_BYTES,
}) {
  const t = useT();
  const id = useId();
  const inputRef = useRef(null);
  const zoneRef = useRef(null);
  const fileRequestRef = useRef(0);
  const loadRequestRef = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [fileState, setFileState] = useState({ status: "idle", hash: null, error: null });
  const [attestationState, setAttestationState] = useState({ status: "loading", records: [], error: null });

  const load = useCallback(async () => {
    const request = loadRequestRef.current + 1;
    loadRequestRef.current = request;
    setAttestationState((current) => ({ ...current, status: "loading", error: null }));
    try {
      const records = await loadAttestationsFn({ contractId, pageSize });
      if (loadRequestRef.current === request) {
        setAttestationState({ status: "ready", records, error: null });
      }
    } catch (error) {
      if (loadRequestRef.current === request) {
        setAttestationState({ status: "error", records: [], error: error?.message || String(error) });
      }
    }
  }, [contractId, loadAttestationsFn, pageSize]);

  useEffect(() => {
    load();
    return () => {
      loadRequestRef.current += 1;
    };
  }, [load]);

  function openPicker() {
    inputRef.current?.click();
  }

  function onKeyDown(event) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    openPicker();
  }

  function validationMessage({ code, details }) {
    if (code === "pdf.type") return t("upload.error.pdf.type", { type: details?.type || "unknown" });
    if (code === "pdf.size") {
      return t("upload.error.pdf.size", {
        sizeMb: formatMegabytes(details?.size ?? 0),
        maxSizeMb: formatMegabytes(details?.maxBytes ?? maxBytes),
      });
    }
    return t(`upload.error.${code}`);
  }

  async function handleFile(file) {
    if (!file) return;
    const request = fileRequestRef.current + 1;
    fileRequestRef.current = request;
    setFileState({ status: "validating", hash: null, error: null });

    const validation = await validatePdfFile(file, { maxBytes });
    if (fileRequestRef.current !== request) return;
    if (!validation.valid) {
      setFileState({ status: "error", hash: null, error: validation });
      return;
    }

    try {
      const hash = await sha256Hex(file);
      if (fileRequestRef.current === request) setFileState({ status: "matched", hash, error: null });
    } catch (error) {
      if (fileRequestRef.current === request) {
        setFileState({
          status: "error",
          hash: null,
          error: { code: error?.code || "pdf.hashFailed", details: error?.details || {} },
        });
      }
    }
  }

  function onInputChange(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    handleFile(file);
  }

  function onDrop(event) {
    event.preventDefault();
    setDragging(false);
    handleFile(event.dataTransfer?.files?.[0]);
  }

  function onDragOver(event) {
    event.preventDefault();
    setDragging(true);
  }

  const instructionsId = `${id}-instructions`;
  const statusId = `${id}-status`;
  const errorId = `${id}-error`;
  const match = fileState.status === "matched"
    ? matchDigest(fileState.hash, attestationState.records)
    : null;
  const matchedRecord = match
    ? attestationState.records.find((record) =>
        record.digest === fileState.hash && (match === "revoked" ? record.revoked : !record.revoked))
    : null;
  const statusText = fileState.status === "validating"
    ? t("verifier.status.hashing")
    : fileState.status === "matched" && attestationState.status === "ready"
      ? t(`verifier.match.${match}`, {
          index: matchedRecord?.index ?? "",
          revoked: matchedRecord?.revoked ? t("verifier.revoked.yes") : t("verifier.revoked.no"),
        })
      : fileState.status === "matched" && attestationState.status === "loading"
        ? t("verifier.status.waiting")
        : "";
  const describedBy = [instructionsId, statusId, fileState.error ? errorId : null].filter(Boolean).join(" ");

  return (
    <section className="card document-verifier" aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`}>{t("verifier.heading")}</h3>
      <p className="muted">{t("verifier.instructions", { maxSizeMb: formatMegabytes(maxBytes) })}</p>

      <div
        ref={zoneRef}
        role="button"
        tabIndex={0}
        aria-label={t("verifier.dropLabel")}
        aria-describedby={describedBy}
        className={`upload-drop${dragging ? " is-dragging" : ""}`}
        onClick={openPicker}
        onKeyDown={onKeyDown}
        onDragEnter={onDragOver}
        onDragOver={onDragOver}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <span aria-hidden="true" style={{ fontSize: "1.6rem" }}>📄</span>
        <span style={{ fontWeight: 600 }}>{t("verifier.dropHint")}</span>
        <span className="muted" style={{ fontSize: "0.85rem" }}>{t("verifier.browse")}</span>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="sr-only"
        tabIndex={-1}
        aria-label={t("verifier.inputLabel")}
        onChange={onInputChange}
      />
      <p id={instructionsId} role="note" className="hint">{t("verifier.requirementsLabel")}</p>
      <div id={statusId} role="status" aria-live="polite" className="hint">{statusText}</div>
      {fileState.error && (
        <p id={errorId} role="alert" aria-live="assertive" className="err">
          {validationMessage(fileState.error)}
        </p>
      )}
      {fileState.hash && (
        <p>
          <span>{t("verifier.fingerprint")}: </span>
          <code className="mono" style={{ wordBreak: "break-all" }}>{fileState.hash}</code>
        </p>
      )}

      {attestationState.status === "loading" && <p role="status" className="hint">{t("verifier.status.loading")}</p>}
      {attestationState.status === "error" && (
        <div className="notice notice-err" role="alert">
          <p>{t("verifier.loadError", { error: attestationState.error })}</p>
          <button type="button" className="btn btn-ghost" onClick={load}>{t("verifier.retry")}</button>
        </div>
      )}
      {attestationState.status === "ready" && (
        <details style={{ marginTop: 16 }}>
          <summary>{t("verifier.logHeading", { count: attestationState.records.length })}</summary>
          {attestationState.records.length ? (
            <div className="table-wrap">
              <table className="table">
                <caption>{t("verifier.logCaption")}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t("verifier.index")}</th>
                    <th scope="col">{t("verifier.digest")}</th>
                    <th scope="col">{t("verifier.revoked")}</th>
                  </tr>
                </thead>
                <tbody>
                  {attestationState.records.map((record) => (
                    <tr key={`${record.kind}-${record.index}-${record.digest}`}>
                      <td>{record.index}</td>
                      <td><code className="mono" style={{ wordBreak: "break-all" }}>{record.digest}</code></td>
                      <td>{record.revoked ? t("verifier.revoked.yes") : t("verifier.revoked.no")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="muted">{t("verifier.logEmpty")}</p>}
        </details>
      )}
    </section>
  );
}
