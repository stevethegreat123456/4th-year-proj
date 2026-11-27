export type StrategyType = 'DIGIT_OVER' | 'EVEN_ODD' | 'DCIRCLES_EVEN_ODD' | 'ALT_CANDLE';
export type EvenOddMode = 'reversal' | 'follow';
export type CandleTimeframe = '5m' | '15m' | '30m' | '1h' | '4h' | '1d';
export type CandleDojiMode = 'reset' | 'skip';
export type CandleSignalMode = 'exhaustion' | 'continuation';
export type CandlePreviousDojiAction = 'skip' | 'fallback_non_doji';
export type CandleRecoverySizing = 'multiplier' | 'fixed' | 'payout_recovery';
export type CandleRecoveryDirection = 'follow_previous_closed' | 'same_as_initial';

export const CANDLE_TIMEFRAMES: Array<{
  id: CandleTimeframe;
  label: string;
  granularity: number;
  duration: number;
  durationUnit: 'm' | 'h' | 'd';
}> = [
  { id: '5m', label: '5m', granularity: 300, duration: 5, durationUnit: 'm' },
  { id: '15m', label: '15m', granularity: 900, duration: 15, durationUnit: 'm' },
  { id: '30m', label: '30m', granularity: 1800, duration: 30, durationUnit: 'm' },
  { id: '1h', label: '1h', granularity: 3600, duration: 1, durationUnit: 'h' },
  { id: '4h', label: '4h', granularity: 14400, duration: 4, durationUnit: 'h' },
  { id: '1d', label: '1d', granularity: 86400, duration: 1, durationUnit: 'd' },
];

export const ALL_CANDLE_TIMEFRAMES: CandleTimeframe[] = ['5m', '15m', '30m', '1h', '4h', '1d'];

export const SYNTHETIC_MARKET_CATALOG: Array<{
  symbol: string;
  name: string;
  shortName: string;
  group: 'volatility' | '1s' | 'jump' | 'daily';
}> = [
  { symbol: 'R_10', name: 'Volatility 10 Index', shortName: 'Volatility 10', group: 'volatility' },
  { symbol: 'R_25', name: 'Volatility 25 Index', shortName: 'Volatility 25', group: 'volatility' },
  { symbol: 'R_50', name: 'Volatility 50 Index', shortName: 'Volatility 50', group: 'volatility' },
  { symbol: 'R_75', name: 'Volatility 75 Index', shortName: 'Volatility 75', group: 'volatility' },
  { symbol: 'R_100', name: 'Volatility 100 Index', shortName: 'Volatility 100', group: 'volatility' },
  { symbol: '1HZ10V', name: 'Volatility 10 (1s) Index', shortName: 'Volatility 10 (1s)', group: '1s' },
  { symbol: '1HZ25V', name: 'Volatility 25 (1s) Index', shortName: 'Volatility 25 (1s)', group: '1s' },
  { symbol: '1HZ50V', name: 'Volatility 50 (1s) Index', shortName: 'Volatility 50 (1s)', group: '1s' },
  { symbol: '1HZ75V', name: 'Volatility 75 (1s) Index', shortName: 'Volatility 75 (1s)', group: '1s' },
  { symbol: '1HZ100V', name: 'Volatility 100 (1s) Index', shortName: 'Volatility 100 (1s)', group: '1s' },
  { symbol: 'JD10', name: 'Jump 10 Index', shortName: 'Jump 10', group: 'jump' },
  { symbol: 'JD25', name: 'Jump 25 Index', shortName: 'Jump 25', group: 'jump' },
  { symbol: 'JD50', name: 'Jump 50 Index', shortName: 'Jump 50', group: 'jump' },
  { symbol: 'JD75', name: 'Jump 75 Index', shortName: 'Jump 75', group: 'jump' },
  { symbol: 'JD100', name: 'Jump 100 Index', shortName: 'Jump 100', group: 'jump' },
  { symbol: 'RDBEAR', name: 'Bear Market Index', shortName: 'Bear Market', group: 'daily' },
  { symbol: 'RDBULL', name: 'Bull Market Index', shortName: 'Bull Market', group: 'daily' }
];

export const ALL_MARKET_SYMBOLS = [
  'R_10', 'R_25', 'R_50', 'R_75', 'R_100',
  '1HZ10V', '1HZ25V', '1HZ50V', '1HZ75V', '1HZ100V',
  'JD10', 'JD25', 'JD50', 'JD75', 'JD100',
  'RDBEAR', 'RDBULL'
] as const;
