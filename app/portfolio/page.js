import Portfolio from "./Portfolio";

export const metadata = {
  title: "Portfolio",
  description: "See the invoices your wallet funded on LiquiFact, with on-chain contributions and exit status.",
  robots: { index: false, follow: true },
};

export default function PortfolioPage() {
  return <Portfolio />;
}
