import Receipt from "./Receipt";
import { getDictionary, t } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";

export async function generateMetadata({ params }) {
  const { id } = await params;
  const dict = getDictionary(await getLocale());
  return {
    title: t(dict, "receipt.metaTitle", { id }),
    description: t(dict, "receipt.metaDescription", { id }),
  };
}

export default async function ReceiptPage({ params, searchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const txHash = typeof sp?.tx === "string" ? sp.tx.trim() : "";

  return <Receipt invoiceId={id} txHash={txHash} />;
}
