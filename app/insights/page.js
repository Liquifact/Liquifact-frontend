import { pageMeta } from "@/lib/seo";
import Insights from "./Insights";

export const metadata = pageMeta({
  path: "/insights",
  title: "Market insights",
  description: "Explore invoice yields, upcoming maturities, currency capacity and risk across the LiquiFact marketplace.",
});

export default function InsightsPage() {
  return <Insights />;
}
