import SmeDashboard from "./SmeDashboard";

export const metadata = {
  title: "SME workspace",
  description: "Track invoices issued by your connected wallet, their funding progress and ready escrow actions.",
  robots: { index: false },
};

export default function SmePage() {
  return <SmeDashboard />;
}
