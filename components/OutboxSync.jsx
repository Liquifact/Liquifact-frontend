"use client";

import { useEffect, useRef } from "react";
import { createInvoice } from "@/lib/api";
import { createOutbox } from "@/lib/outbox";
import { useOptionalToast } from "@/components/toast/ToastProvider";
import { useT } from "@/lib/i18n/I18nProvider";

export default function OutboxSync() {
  const toast = useOptionalToast();
  const t = useT();
  const flushingRef = useRef(false);

  useEffect(() => {
    const outbox = createOutbox(window.localStorage);

    async function sync() {
      if (flushingRef.current) return;
      if (outbox.list().length === 0) return;
      flushingRef.current = true;
      try {
        const { delivered, dropped } = await outbox.flush((item) =>
          createInvoice(item.payload, { idempotencyKey: item.idempotencyKey })
        );
        for (const { result } of delivered) {
          const id = result?.data?.id;
          toast?.push({
            kind: "success",
            title: t("outbox.deliveredTitle"),
            description: id ? t("outbox.deliveredDescription", { id }) : t("outbox.deliveredDescriptionGeneric"),
          });
        }
        dropped.forEach(({ error }) => {
          toast?.push({
            kind: "error",
            title: t("outbox.droppedTitle"),
            description: error?.message
              ? t("outbox.droppedDescription", { error: error.message })
              : t("outbox.droppedDescriptionGeneric"),
          });
        });
      } finally {
        flushingRef.current = false;
      }
    }

    const onOnline = () => {
      sync();
    };

    window.addEventListener("online", onOnline);
    if (navigator.onLine) {
      sync();
    }

    return () => {
      window.removeEventListener("online", onOnline);
    };
  }, [t, toast]);

  return null;
}
