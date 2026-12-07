import { BarChart3, Blocks, BrainCircuit, FileText, Globe, Image as ImageIcon, Languages, Database, Bot, Microscope } from 'lucide-react';

const MAP: Record<string, { Icon: any; cls: string }> = {
  market_data: { Icon: BarChart3, cls: 'bg-indigo-50 text-indigo-600' },
  blockchain_analytics: { Icon: Blocks, cls: 'bg-violet-50 text-violet-600' },
  ai_inference: { Icon: BrainCircuit, cls: 'bg-fuchsia-50 text-fuchsia-600' },
  research: { Icon: Microscope, cls: 'bg-sky-50 text-sky-600' },
  translation: { Icon: Languages, cls: 'bg-amber-50 text-amber-600' },
  document_processing: { Icon: FileText, cls: 'bg-blue-50 text-blue-600' },
  web_extraction: { Icon: Globe, cls: 'bg-teal-50 text-teal-600' },
  image_processing: { Icon: ImageIcon, cls: 'bg-rose-50 text-rose-600' },
  data_api: { Icon: Database, cls: 'bg-slate-100 text-slate-600' },
  agent_service: { Icon: Bot, cls: 'bg-brand-50 text-brand-700' },
};

export function ServiceIcon({ category, size = 'md' }: { category: string; size?: 'md' | 'lg' }) {
  const m = MAP[category] ?? MAP.data_api;
  return (
    <div className={`${m.cls} ${size === 'lg' ? 'rounded-2xl p-3.5' : 'rounded-xl p-2.5'}`}>
      <m.Icon className={size === 'lg' ? 'size-8' : 'size-5'} />
    </div>
  );
}
