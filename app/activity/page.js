import { pageMeta } from "@/lib/seo";
import { getDictionary, t } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";
import ActivityHistory from "./ActivityHistory";

export async function generateMetadata() {
  const dict = getDictionary(await getLocale());
  return pageMeta({
    path: "/activity",
    title: t(dict, "activity.metaTitle"),
    description: t(dict, "activity.metaDescription"),
  });
}

export default function ActivityPage() {
  return <ActivityHistory />;
}
