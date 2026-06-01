// Single source of truth for tradable symbols. Mirror this on the frontend.
export const SYMBOLS = [
  'BTCUSDT',
  'ETHUSDT',
  'BNBUSDT',
  'SOLUSDT',
  'SUIUSDT',
  'XRPUSDT',
  'DOGEUSDT',
] as const;
export type TradableSymbol = (typeof SYMBOLS)[number];
