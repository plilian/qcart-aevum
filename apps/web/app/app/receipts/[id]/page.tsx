'use client';
import Link from 'next/link';
import { use } from 'react';
import { ArrowLeft, Printer } from 'lucide-react';
import { Alert, Button } from '@/components/ui';
import { ReceiptCard, usePurchase } from '@/components/execution';

export default function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: p, error } = usePurchase(`/v1/owner/purchases/${id}`, 1500);
  if (error) return <Alert tone="error">{error}</Alert>;
  if (!p) return null;
  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-4 flex items-center justify-between print:hidden">
        <Link href={`/app/purchases/${id}`} className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft className="size-4" />Purchase {p.reference}</Link>
        <Button variant="secondary" size="sm" onClick={() => window.print()}><Printer className="size-4" />Print / save PDF</Button>
      </div>
      {p.receipt ? <ReceiptCard r={p.receipt} /> : <Alert tone="info">This purchase has no payment receipt (it stopped before payment).</Alert>}
      {p.receipt && <p className="mt-4 text-xs text-muted">Purchase id {p.purchase_id} · on-chain id <span className="font-mono">{p.payment.onchain_purchase_id}</span> · quote hash <span className="font-mono">{p.receipt.quote_hash}</span> · result hash <span className="font-mono">{p.receipt.result_hash}</span></p>}
    </div>
  );
}
