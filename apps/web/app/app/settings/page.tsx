'use client';
import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { api } from '@/lib/api';
import { PageTitle } from '@/components/app-shell';
import { useSession } from '@/components/session';
import { Card, CardHeader, KV } from '@/components/ui';

export default function SettingsPage() {
  const { owner, network } = useSession();
  const [w, setW] = useState<any>(null);
  useEffect(() => {
    api('/v1/owner/wallet').then(setW).catch(() => {});
  }, []);
  const ex = network?.explorerUrl;
  return (
    <>
      <PageTitle title="Settings" description="Wallet, network and privacy." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Wallet" description={owner?.is_demo ? 'Shared demo wallet (testnet only). Use “Use my own wallet” at the top to switch to your own.' : 'Your owner wallet. QCart never holds its key.'} />
          <div className="px-5 py-2">
            <KV items={[
              ['Address', <span key="a" className="font-mono text-xs">{owner?.wallet_address}</span>],
              ['tUSD8 balance', w?.tusd8 ?? '—'],
              ['Allowance to settlement', w?.allowance ?? '—'],
              ['tQDAY (gas)', w?.tqday_wei ? (Number(BigInt(w.tqday_wei) / 10n ** 14n) / 10_000).toFixed(4) : '—'],
              ['Explorer', ex ? <a key="e" className="inline-flex items-center gap-1 text-brand-700" href={`${ex}/address/${owner?.wallet_address}`} target="_blank" rel="noreferrer">view <ExternalLink className="size-3" /></a> : '—'],
            ]} />
          </div>
        </Card>
        <Card>
          <CardHeader title="Network configuration" description="QCart supports exactly one network and token." />
          <div className="px-5 py-2">
            <KV items={[
              ['Network', network?.chainId === 44005 ? 'QDay Aevum Testnet' : network?.name ?? '—'],
              ['Chain ID', network?.chainId ?? '—'],
              ['RPC', network?.rpcUrl ?? '—'],
              ['Payment token', `tUSD8 · ${network?.token?.address ?? ''}`],
              ['Settlement contract', network?.settlementAddress ? (ex ? <a key="s" className="font-mono text-xs text-brand-700" href={`${ex}/address/${network.settlementAddress}`} target="_blank" rel="noreferrer">{network.settlementAddress}</a> : network.settlementAddress) : 'not configured (simulation)'],
              ['Relayer (pays gas)', network?.relayerAddress ?? '—'],
            ]} />
          </div>
        </Card>
        <Card>
          <CardHeader title="Credentials" />
          <p className="p-5 text-sm text-muted">API keys are scoped per agent (purchase, discover, read), expire after at most 90 days, and are stored as SHA-256 hashes. Manage them on each agent’s page.</p>
        </Card>
        <Card>
          <CardHeader title="Privacy & notifications" />
          <div className="space-y-2 p-5 text-sm text-muted">
            <p>Analytics record event names only, never task contents, inputs or results. Provider credentials and agent session keys are encrypted at rest (AES-256-GCM) and never sent to the browser, logs or any AI model.</p>
            <p>Email and webhook notifications are not part of this build. Watch live activity in the dashboard instead.</p>
          </div>
        </Card>
      </div>
    </>
  );
}
