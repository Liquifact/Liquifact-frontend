"use client";

import { useEffect } from "react";
import ErrorState from "@/components/ErrorState";
import { reportError } from "@/lib/observability/reportError";
import { useT } from "@/lib/i18n/I18nProvider";

export default function InvoiceDetailError({ error, reset }) {
  const t = useT();

  useEffect(() => {
    reportError(error, { boundary: "marketplace-detail" });
  }, [error]);

  return (
    <ErrorState
      error={error}
      reset={reset}
      title={t("error.invoice.title")}
      message={t("error.invoice.message")}
    />
  );
}
