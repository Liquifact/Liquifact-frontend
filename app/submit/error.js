"use client";

import { useEffect } from "react";
import ErrorState from "@/components/ErrorState";
import { reportError } from "@/lib/observability/reportError";
import { useT } from "@/lib/i18n/I18nProvider";

export default function SubmitError({ error, reset }) {
  const t = useT();

  useEffect(() => {
    reportError(error, { boundary: "submit" });
  }, [error]);

  const draftReminder = (
    <div className="notice notice-warn" role="status">
      <strong>Note:</strong> {t("error.submit.draft")}
    </div>
  );

  return (
    <ErrorState
      error={error}
      reset={reset}
      title={t("error.submit.title")}
      message={t("error.submit.message")}
      extra={draftReminder}
    />
  );
}
