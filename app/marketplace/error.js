"use client";

import { useEffect } from "react";
import ErrorState from "@/components/ErrorState";
import { reportError } from "@/lib/observability/reportError";
import { useT } from "@/lib/i18n/I18nProvider";

export default function MarketplaceError({ error, reset }) {
  const t = useT();

  useEffect(() => {
    reportError(error, { boundary: "marketplace" });
  }, [error]);

  return (
    <ErrorState
      error={error}
      reset={reset}
      title={t("error.marketplace.title")}
      message={t("error.marketplace.message")}
    />
  );
}
