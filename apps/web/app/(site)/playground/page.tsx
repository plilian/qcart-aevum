import type { Metadata } from 'next';
import { Playground } from '@/components/playground';

export const metadata: Metadata = {
  title: 'Interactive demo — watch an AI agent buy a service',
  description: 'Watch an AI agent buy a service with QCart: discovery, risk and policy checks, provider selection and a real tUSD8 payment on QDay Aevum Testnet. No wallet needed.',
  alternates: { canonical: '/playground' },
};

export default function PlaygroundPage() {
  return (
    <div className="mx-auto max-w-7xl px-5 py-12">
      <p className="text-sm font-semibold text-brand-700">Interactive demo</p>
      <h1 className="mt-1 text-4xl font-bold tracking-tight">See QCart in action</h1>
      <p className="mt-2 max-w-2xl text-muted">No wallet or sign-up needed. Every run is a real purchase on QDay Aevum Testnet, paid in tUSD8 by QCart’s shared demo wallet, with transactions you can check on the explorer.</p>
      <Playground />
    </div>
  );
}
