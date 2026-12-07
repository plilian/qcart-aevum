'use client';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { FlaskConical, LogOut, Wallet } from 'lucide-react';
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

/** Sign in with the visitor's own wallet: an EIP-4361-style message, no transaction. */
export function useWalletSignIn() {
  const { refresh } = useSession();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const signIn = async () => {
    setErr(null);
    setBusy(true);
    try {
      const address = await connectWallet();
      const { message } = await api('/v1/auth/nonce', { body: { address } });
      const signature = await signText(address, message);
      await api('/v1/auth/verify', { body: { address, message, signature } });
      await refresh();
      return true;
    } catch (e: any) {
      setErr(e?.shortMessage ?? e?.message ?? 'Sign-in failed');
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { signIn, busy, err };
}

/** The two ways in: your own wallet (you pay with your own test tUSD8) or the shared demo wallet (no wallet needed). */
export function SignIn({ title = 'Choose how to continue', description }: { title?: string; description?: ReactNode }) {
  const { refresh, network } = useSession();
  const wallet = useWalletSignIn();
  const [demoBusy, setDemoBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [walletFound, setWalletFound] = useState(true);
  useEffect(() => setWalletFound(hasWallet()), []);
  const viaDemo = async () => {
    setErr(null);
    setDemoBusy(true);
    try {
      await api('/v1/auth/demo', { body: {} });
      await refresh();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setDemoBusy(false);
    }
  };
  return (
    <Card className="mx-auto max-w-lg p-6">
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="mt-1 text-sm text-muted">{description ?? 'Use your own wallet, or try everything with the shared demo wallet. Signing in only signs a message; it never authorizes a payment.'}</p>
      <div className="mt-5 space-y-3">
        <div className="rounded-xl border border-line p-4">
          <Button className="w-full" size="lg" onClick={wallet.signIn} loading={wallet.busy}>
            <Wallet className="size-4" />Sign in with my wallet
          </Button>
          <p className="mt-2 text-xs text-muted">Your own account on QDay Aevum Testnet. You sign every spending authorization in your wallet and pay with your own test tUSD8.</p>
          {!walletFound && <p className="mt-1 text-xs text-muted">No browser wallet found in this browser. Install MetaMask (QCart adds the Aevum Testnet network for you), or use the demo wallet below.</p>}
        </div>
        {network?.demo_mode !== false && (
          <div className="rounded-xl border border-line p-4">
            <Button className="w-full" size="lg" variant="secondary" onClick={viaDemo} loading={demoBusy}>
              <FlaskConical className="size-4" />Use the shared demo wallet
            </Button>
            <p className="mt-2 text-xs text-muted">No wallet needed. A shared testnet wallet pays real Aevum transactions, capped on-chain and only to QCart&apos;s demo providers.</p>
          </div>
        )}
        {(wallet.err || err) && <Alert tone="error">{wallet.err ?? err}</Alert>}
      </div>
    </Card>
  );
}

/** Top-bar account switcher: shows which wallet is in use and lets a demo visitor switch to their own wallet. */
export function AccountBar() {
  const { owner, signOut } = useSession();
  const wallet = useWalletSignIn();
  if (!owner) return null;
  const short = `${owner.wallet_address.slice(0, 6)}…${owner.wallet_address.slice(-4)}`;
  const toOwnWallet = async () => {
    if (!hasWallet()) {
      await signOut();
      return;
    }
    await wallet.signIn();
  };
  return (
    <div className="flex items-center gap-2 text-sm">
      {owner.is_demo ? (
        <>
          <span className="hidden items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-200 sm:inline-flex" title={`Shared demo wallet ${owner.wallet_address}`}>
            <FlaskConical className="size-3.5" />Shared demo wallet
          </span>
          <Button size="sm" onClick={toOwnWallet} loading={wallet.busy}><Wallet className="size-4" />Use my own wallet</Button>
        </>
      ) : (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-800 ring-1 ring-brand-200" title={owner.wallet_address}>
          <Wallet className="size-3.5" />Your wallet <span className="font-mono">{short}</span>
        </span>
      )}
      <button onClick={signOut} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-muted hover:bg-black/[0.04] hover:text-ink">
        <LogOut className="size-3.5" />Sign out
      </button>
      {wallet.err && <span className="max-w-56 truncate text-xs text-red-600" title={wallet.err}>{wallet.err}</span>}
    </div>
  );
}
