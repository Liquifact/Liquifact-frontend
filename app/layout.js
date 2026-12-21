import "./globals.css";
import { NotificationsProvider } from "@/components/NotificationsProvider";
import SiteHeader from "@/components/SiteHeader";
import CommandPalette from "@/components/CommandPalette";
import ServiceWorkerRegistrar from "@/components/pwa/ServiceWorkerRegistrar";
import SiteFooter from "@/components/SiteFooter";
import SkipLink from "@/components/SkipLink";
import ToastProvider from "@/components/toast/ToastProvider";
import OutboxSync from "@/components/OutboxSync";
import { TxTrackerProvider } from "@/components/TxTrackerProvider";
import { WalletProvider } from "@/components/wallet/WalletProvider";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import { headers } from "next/headers";
import { getDictionary } from "@/lib/i18n";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { getLocale } from "@/lib/i18n/server";
import GlobalErrorListener from "@/components/observability/GlobalErrorListener";

export const metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://liquifact-frontend.vercel.app"),
  title: { default: "LiquiFact — Invoice liquidity on Stellar", template: "%s · LiquiFact" },
  description:
    "LiquiFact turns unpaid invoices into instant liquidity. SMEs tokenize invoices, investors fund them, and a Soroban escrow on Stellar holds funds until settlement.",
  openGraph: { title: "LiquiFact", description: "Invoice liquidity on Stellar", type: "website" },
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f8fc" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0e1f" },
  ],
};

export default async function RootLayout({ children }) {
  const headersList = await headers();
  const nonce = headersList.get("x-nonce") || undefined;

  const locale = await getLocale();
  const dict = getDictionary(locale);
  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        {/* eslint-disable react/no-danger -- Approved exception: Pre-hydration theme script uses static compile-time constant (THEME_INIT_SCRIPT) with no user input */}
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
        {/* eslint-enable react/no-danger */}
      </head>
      <body>
        <I18nProvider locale={locale} dict={dict}>
          <GlobalErrorListener />
          <SkipLink />
          <ToastProvider>
            <OutboxSync />
            <TxTrackerProvider>
              <WalletProvider>
                <NotificationsProvider>
                  <SiteHeader />
                  <CommandPalette />
                  <main id="main" tabIndex={-1}>{children}</main>
                  <SiteFooter />
                </NotificationsProvider>
              </WalletProvider>
            </TxTrackerProvider>
          </ToastProvider>
          <ServiceWorkerRegistrar />
        </I18nProvider>
      </body>
    </html>
  );
}
