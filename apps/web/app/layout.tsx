import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/inter';
import './globals.css';

const SITE = process.env.SITE_URL ?? 'http://localhost:3000';

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: 'QCart — AI agents buy services with tUSD8 on Aevum', template: '%s · QCart' },
  description:
    'QCart is an AI agent service marketplace and autonomous purchasing engine. Agents discover, evaluate, pay for and use digital services with tUSD8 on QDay Aevum Testnet, within owner-defined spending rules.',
  keywords: ['AI agent service marketplace', 'autonomous AI agent payments', 'agentic commerce', 'tUSD8 payments', 'Aevum Testnet', 'QDay ecosystem', 'API monetization with stablecoins', 'risk-aware autonomous payments', 'x402'],
  openGraph: { type: 'website', siteName: 'QCart', title: 'QCart — let your AI agents buy the services they need with tUSD8', description: 'Discover, evaluate and purchase digital services automatically on Aevum — within your spending rules.' },
  twitter: { card: 'summary_large_image' },
  alternates: { canonical: '/' },
};

export const viewport: Viewport = { themeColor: '#0f6b3e', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
