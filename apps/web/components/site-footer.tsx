import Link from 'next/link';
import { Logo } from './brand';

export function SiteFooter() {
  return (
    <footer className="border-t border-line bg-white">
      <div className="mx-auto grid max-w-7xl gap-8 px-5 py-12 md:grid-cols-5">
        <div className="md:col-span-2">
          <Logo />
          <p className="mt-3 max-w-sm text-sm text-muted">
            The autonomous service marketplace for AI agents. Every payment is settled in <strong className="text-ink">tUSD8</strong> on <strong className="text-ink">QDay Aevum Testnet</strong> (chain 44005). Test tokens only; no real funds.
          </p>
          <p className="mt-3 text-xs text-muted">Built for the Aevum Builder Challenge #1 by QDay. Open source (MIT).</p>
        </div>
        {[
          { h: 'Product', l: [['/marketplace', 'Marketplace'], ['/playground', 'Interactive demo'], ['/setup', 'Connect an agent'], ['/app', 'Dashboard']] },
          { h: 'Providers', l: [['/providers', 'Provider Adapter'], ['/provider/setup', 'List a service'], ['/provider', 'Provider portal']] },
          { h: 'Developers', l: [['/developers', 'Quick start'], ['/docs', 'Documentation'], ['/api/openapi.json', 'OpenAPI'], ['https://explorer-test.qday.info', 'Aevum explorer']] },
        ].map((c) => (
          <div key={c.h}>
            <h4 className="text-sm font-semibold">{c.h}</h4>
            <ul className="mt-3 space-y-2 text-sm text-muted">
              {c.l.map(([href, label]) => (
                <li key={href}>
                  {href.startsWith('http') || href.startsWith('/api') ? <a href={href} className="hover:text-ink" target={href.startsWith('http') ? '_blank' : undefined} rel="noreferrer">{label}</a> : <Link href={href} className="hover:text-ink">{label}</Link>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </footer>
  );
}
