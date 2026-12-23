import { pageMeta } from "@/lib/seo";
import { getDictionary, t } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";
import ActivityHistory from "./ActivityHistory";

export const metadata = {
  ...pageMeta({
    path: "/activity",
    title: "Transaction history",
    description: "Review and export your recent Stellar transactions.",
  }),
  robots: { index: false, follow: true },
};

export default function ActivityPage() {
  return <ActivityHistory />;
}
