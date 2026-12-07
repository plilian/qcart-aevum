import { ImageResponse } from 'next/og';

export const alt = 'QCart — let your AI agents buy the services they need with tUSD8 on Aevum';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OG() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 72, background: 'linear-gradient(135deg,#fafbfa 0%,#eefbf3 100%)', fontFamily: 'sans-serif' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, fontSize: 34, fontWeight: 700, color: '#0b1220' }}>
          <svg width="56" height="56" viewBox="0 0 32 32"><path d="M2.6 4.6h3.9l1.9 4.4" fill="none" stroke="#12844a" strokeWidth="3.3" strokeLinecap="round" strokeLinejoin="round" /><rect x="8.4" y="8.6" width="17" height="13.8" rx="6.9" fill="none" stroke="#12844a" strokeWidth="4" /><path d="M20.3 17.6 28.4 25.4" stroke="#12844a" strokeWidth="4" strokeLinecap="round" /><circle cx="12.6" cy="28.6" r="2.35" fill="#0f6b3e" /><circle cx="21" cy="28.6" r="2.35" fill="#0f6b3e" /></svg>
          <span style={{ display: 'flex' }}><span style={{ color: '#0f6b3e' }}>Q</span>Cart</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', fontSize: 68, fontWeight: 800, color: '#0b1220', lineHeight: 1.05 }}>
          <span>Let your AI agents buy the</span>
          <span>services they need with</span>
          <span style={{ color: '#0f6b3e' }}>tUSD8 on Aevum.</span>
        </div>
        <div style={{ display: 'flex', gap: 28, fontSize: 26, color: '#5b6475' }}>
          <span>Autonomous purchasing</span><span>·</span><span>On-chain spending caps</span><span>·</span><span>QDay Aevum Testnet</span>
        </div>
      </div>
    ),
    size,
  );
}
