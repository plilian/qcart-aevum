import type { Metadata } from 'next';
import { AppShell } from '@/components/app-shell';

export const metadata: Metadata = { title: 'Provider portal', robots: { index: false, follow: false } };

export default function ProviderLayout({ children }: { children: React.ReactNode }) {
  return <AppShell area="provider">{children}</AppShell>;
}
