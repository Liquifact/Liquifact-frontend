import Statement from "./Statement";

export const metadata = {
  title: "Investor Statement",
  description: "Per-year summary of funded, unfunded, refunded, and claimed invoice events for accounting.",
  robots: { index: false, follow: false },
};

export default function StatementPage() {
  return <Statement />;
}
