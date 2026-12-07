'use client';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { FlaskConical, Wallet } from 'lucide-react';
import { api } from '@/lib/api';
import { connectWallet, hasWallet, signText, type NetworkInfo } from '@/lib/wallet';
import { Alert, Button, Card } from './ui';

interface Owner {
  id: string;
  wallet_address: string;
  display_name: string | null;
  is_demo: boolean;
}

interface Ctx {
  owner: Owner | null;
  loading: boolean;
  network: (NetworkInfo & Record<string, any>) | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const SessionCtx = createContext<Ctx>({ owner: null, loading: true, network: null, refresh: async () => {}, signOut: async () => {} });
export const useSession = () => useContext(SessionCtx);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [owner, setOwner] = useState<Owner | null>(null);
  const [loading, setLoading] = useState(true);
  const [network, setNetwork] = useState<any>(null);
  const refresh = useCallback(async () => {
    try {
      const r = await api('/v1/auth/me');
      setOwner(r.owner);
    } catch {
      setOwner(null);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    refresh();
    api('/v1/network').then(setNetwork).catch(() => setNetwork(null));
  }, [refresh]);
  const signOut = async () => {
    await api('/v1/auth/logout', { body: {} }).catch(() => {});
    setOwner(null);
  };
  return <SessionCtx.Provider value={{ owner, loading, network, refresh, signOut }}>{children}</SessionCtx.Provider>;
}

/** Wallet sign-in (EIP-4361-style message, no transaction) or the seeded demo workspace. */
export function SignIn({ title = 'Sign in to continue', description }: { title?: string; description?: ReactNode }) {
  const { refresh, network } = useSession();
  const [busy, setBusy] = useState<'wallet' | 'demo' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const viaWallet = async () => {
    setErr(null);
    setBusy('wallet');
    try {
      const address = await connectWallet();
      const { message } = await api('/v1/auth/nonce', { body: { address } });
      const signature = await signText(address, message);
      await api('/v1/auth/verify', { body: { address, message, signature } });
      await refresh();
    } catch (e: any) {
      setErr(e?.shortMessage ?? e?.message ?? 'Sign-in failed');
    } finally {
      setBusy(null);
    }
  };
  const viaDemo = async () => {
    setErr(null);
    setBusy('demo');
    try {
      await api('/v1/auth/demo', { body: {} });
      await refresh();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card className="mx-auto max-w-lg p-6">
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="mt-1 text-sm text-muted">{description ?? 'Your wallet is your account. Signing in signs a message only — it never authorizes a payment.'}</p>
      <div className="mt-5 space-y-3">
        <Button className="w-full" size="lg" onClick={viaWallet} loading={busy === 'wallet'} disabled={!hasWallet() && busy === null ? false : undefined}>
          <Wallet className="size-4" />Sign in with wallet
        </Button>
        {!hasWallet() && <p className="text-xs text-muted">No browser wallet detected. Install MetaMask and add QDay Aevum Testnet (chain 44005), or use the demo workspace.</p>}
        {network?.demo_mode !== false && (
          <Button className="w-full" size="lg" variant="secondary" onClick={viaDemo} loading={busy === 'demo'}>
            <FlaskConical className="size-4" />Open the demo workspace
          </Button>
        )}
        <p className="text-xs text-muted">The demo workspace is shared and pre-funded on Aevum Testnet for judging. Its agent’s spending is still capped by an on-chain mandate.</p>
        {err && <Alert tone="error">{err}</Alert>}
      </div>
    </Card>
  );
}
