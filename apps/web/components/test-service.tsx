'use client';
import { useState } from 'react';
import { Play, X } from 'lucide-react';
import { api } from '@/lib/api';
import { Alert, Badge, Button, Json } from './ui';
import { DecisionPanel, StepTracker, usePurchase } from './execution';

/** "Test service": a purchase pinned to this service, on Aevum when the shared demo wallet may pay it, otherwise simulated (labelled). */
export function TestService({ serviceSlug }: { serviceSlug: string }) {
  const [open, setOpen] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [simulated, setSimulated] = useState<string | null>(null);
  const { data: p } = usePurchase(runId ? `/v1/playground/runs/${runId}` : null);
  const start = async () => {
    setOpen(true);
    setErr(null);
    setBusy(true);
    try {
      const r = await api('/v1/playground/run', { body: { service_id: serviceSlug, max_budget: '1.00' } });
      setSimulated(r.simulated ? r.simulation_reason ?? 'Simulated payment.' : null);
      setRunId(r.purchase_id);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button onClick={start} loading={busy}><Play className="size-4" />Test service</Button>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/30" role="dialog" aria-modal="true" aria-label="Test service" onClick={() => setOpen(false)}>
          <div className="h-full w-full max-w-lg overflow-y-auto bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Test run</h2>
              <button onClick={() => setOpen(false)} aria-label="Close"><X className="size-5" /></button>
            </div>
            <div className="mt-2">{runId && (simulated ? <Badge tone="violet">Simulated payment — no blockchain transaction</Badge> : <Badge tone="green">Real payment on Aevum Testnet</Badge>)}</div>
            {simulated && <p className="mt-2 text-xs text-muted">{simulated}</p>}
            <p className="mt-2 text-sm text-muted">Runs the real discovery, risk, policy and adapter pipeline against this provider’s real API, using the public playground agent’s policy.</p>
            {err && <div className="mt-4"><Alert tone="error">{err}</Alert></div>}
            {p && (
              <div className="mt-5 space-y-5">
                <StepTracker p={p} />
                {p.status === 'blocked' && <Alert tone="warn" title="Blocked by policy">{p.error?.message}</Alert>}
                {p.decision && <DecisionPanel p={p} />}
                {p.result && <Json value={p.result} title="Result" />}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
