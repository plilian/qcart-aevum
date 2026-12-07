import type { Metadata } from 'next';
import { AppShell } from '@/components/app-shell';

export const metadata: Metadata = { title: 'Dashboard', robots: { index: false, follow: false } };

export default function BuyerLayout({ children }: { children: React.ReactNode }) {
  return <AppShell area="buyer">{children}</AppShell>;
}
