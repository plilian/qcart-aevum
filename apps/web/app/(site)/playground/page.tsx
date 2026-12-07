import type { Metadata } from 'next';
import { Playground } from '@/components/playground';

export const metadata: Metadata = {
  title: 'Interactive demo — watch an AI agent buy a service',
  description: 'Run QCart without a wallet: discovery, risk scoring, policy checks and provider selection on real provider APIs, with a clearly simulated tUSD8 payment.',
  alternates: { canonical: '/playground' },
};

export default function PlaygroundPage() {
  return (
    <div className="mx-auto max-w-7xl px-5 py-12">
      <p className="text-sm font-semibold text-brand-700">Interactive demo</p>
      <h1 className="mt-1 text-4xl font-bold tracking-tight">See QCart in action</h1>
      <p className="mt-2 max-w-2xl text-muted">No wallet or sign-up. The engines, policies and provider APIs are real; only the payment is simulated, and it is labelled that way. Real testnet settlement runs from your dashboard.</p>
      <Playground />
    </div>
  );
}
