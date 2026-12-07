/** Service categories and capability identifiers understood by the Intent and Discovery engines. */
export const CATEGORIES = [
  'market_data',
  'blockchain_analytics',
  'ai_inference',
  'research',
  'translation',
  'document_processing',
  'web_extraction',
  'image_processing',
  'data_api',
  'agent_service',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  market_data: 'Market data',
  blockchain_analytics: 'Blockchain analytics',
  ai_inference: 'AI inference',
  research: 'Research',
  translation: 'Translation',
  document_processing: 'Document processing',
  web_extraction: 'Web extraction',
  image_processing: 'Image processing',
  data_api: 'Data APIs',
  agent_service: 'Other AI agents',
};

export interface CapabilityDef {
  id: string;
  category: Category;
  label: string;
  /** keywords used by the deterministic intent parser */
  keywords: string[];
}

export const CAPABILITIES: CapabilityDef[] = [
  { id: 'market_data', category: 'market_data', label: 'Crypto market data (price, 24h change, volume)', keywords: ['price', 'market data', 'market', 'ticker', 'quote', 'volume', '24h', 'trading'] },
  { id: 'onchain_address_insights', category: 'blockchain_analytics', label: 'Aevum address balances and activity', keywords: ['address', 'wallet', 'on-chain', 'onchain', 'balance', 'transactions', 'aevum'] },
  { id: 'sentiment_analysis', category: 'ai_inference', label: 'Text sentiment analysis', keywords: ['sentiment', 'tone', 'positive', 'negative', 'mood'] },
  { id: 'text_summarization', category: 'document_processing', label: 'Extractive text summarization', keywords: ['summarize', 'summary', 'summarise', 'tl;dr', 'condense'] },
];

export const CAPABILITY_IDS = CAPABILITIES.map((c) => c.id);

export const ASSETS = ['BTC', 'ETH', 'SOL', 'QDAY', 'USDT', 'BNB', 'XRP', 'ADA', 'DOGE', 'AVAX'] as const;
export const ASSET_NAMES: Record<string, string> = {
  bitcoin: 'BTC',
  ethereum: 'ETH',
  ether: 'ETH',
  solana: 'SOL',
  qday: 'QDAY',
  tether: 'USDT',
  ripple: 'XRP',
  cardano: 'ADA',
  dogecoin: 'DOGE',
  avalanche: 'AVAX',
};

/** Standard output schema for the market_data capability (Provider Adapter normalizes every provider to it). */
export const MARKET_DATA_OUTPUT_SCHEMA = {
  type: 'object',
  required: ['asset', 'currency', 'price', 'change_24h_pct', 'timestamp', 'source'],
  properties: {
    asset: { type: 'string', minLength: 2, maxLength: 10 },
    currency: { type: 'string', minLength: 3, maxLength: 4 },
    price: { type: 'number', exclusiveMinimum: 0 },
    change_24h_pct: { type: 'number', minimum: -100, maximum: 1000 },
    volume_24h: { type: 'number', minimum: 0 },
    high_24h: { type: 'number', minimum: 0 },
    low_24h: { type: 'number', minimum: 0 },
    timestamp: { type: 'string', format: 'date-time' },
    source: { type: 'string', maxLength: 200 },
    is_live_market_data: { type: 'boolean' },
    note: { type: 'string', maxLength: 500 },
  },
  additionalProperties: false,
} as const;

export const MARKET_DATA_INPUT_SCHEMA = {
  type: 'object',
  required: ['asset'],
  properties: {
    asset: { type: 'string', pattern: '^[A-Z]{2,10}$' },
    currency: { type: 'string', enum: ['USD', 'EUR'], default: 'USD' },
  },
  additionalProperties: false,
} as const;
