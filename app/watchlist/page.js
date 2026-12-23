import Watchlist from "./Watchlist";

export const metadata = {
  title: "Watchlist",
  description: "Track status updates and funding progress for invoices you follow on LiquiFact.",
  robots: { index: false, follow: true },
};

export default function WatchlistPage() {
  return <Watchlist />;
}
