import type { Metadata } from 'next';
import { SessionProvider } from '@/components/session';
import { SetupWizard } from '@/components/setup-wizard';

export const metadata: Metadata = { title: 'Connect your agent', description: 'Connect an AI agent, set tUSD8 spending rules on Aevum and run its first autonomous purchase.', robots: { index: false } };

export default function SetupPage() {
  return (
    <div className="mx-auto max-w-6xl px-5 py-12">
      <p className="text-sm font-semibold text-brand-700">Agent setup</p>
      <h1 className="mt-1 text-4xl font-bold tracking-tight">Connect your agent in three steps</h1>
      <p className="mt-2 text-muted">Connect Agent → Set Spending Rules → First Purchase. Activation is a delivered, paid service bought by your authorized agent.</p>
      <SessionProvider>
        <SetupWizard />
      </SessionProvider>
    </div>
  );
}
