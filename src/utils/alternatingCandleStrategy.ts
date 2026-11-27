import {
  ALL_CANDLE_TIMEFRAMES,
  CANDLE_TIMEFRAMES,
  type CandleDojiMode,
  type CandlePreviousDojiAction,
  type CandleSignalMode,
  type CandleTimeframe,
} from './marketCatalog.ts';

export type CandlePolarity = 'BULL' | 'BEAR' | 'DOJI';

export interface StoredCandle {
  open_time: number;
  open: number;
  high?: number;
  low?: number;
  close: number;
  polarity: CandlePolarity;
  is_closed: boolean;
}

export interface CandleStreakSummary {
  symbol: string;
  timeframe: CandleTimeframe;
  granularity: number;
  earliest_synced_epoch?: number | null;
  last_synced_epoch: number | null;
  backfill_complete?: boolean;
  max_alternating_streak: number;
  current_alternating_streak: number;
  last_candle_polarity: CandlePolarity | null;
  last_effective_polarity: 'BULL' | 'BEAR' | null;
  streak_broken_count: number;
  total_candles: number;
  recent_candles: StoredCandle[];
  updated_at: number;
}

export interface AlternatingCandleConfig {
  enabledTimeframes: CandleTimeframe[];
  /** Optional global override; null = use per-(symbol,timeframe) backtested max_alternating_streak from data */
  minStreakThreshold: number | null;
  timeframeThresholds?: Partial<Record<CandleTimeframe, number>>;
  initialLookback: number;
  dojiMode: CandleDojiMode;
  previousDojiAction: CandlePreviousDojiAction;
  signalMode: CandleSignalMode;
  triggerOnHistoricalMax: boolean;
  openEntryWindowSec: number;
}

export interface AlternatingCandleSignal {
  symbol: string;
  timeframe: CandleTimeframe;
  granularity: number;
  currentStreak: number;
  thresholdUsed: number;
  thresholdSource: 'timeframe' | 'global' | 'data';
  maxHistoricalStreak: number;
  lastPolarity: CandlePolarity | null;
  lastEffectivePolarity: 'BULL' | 'BEAR' | null;
  previousCandlePolarity: CandlePolarity | null;
  dojiBlocked: boolean;
  expectedDirection: 'BULL' | 'BEAR' | null;
  contractType: 'CALL' | 'PUT' | null;
  lastSyncedEpoch: number | null;
  targetCandleOpenEpoch: number | null;
  streakBrokenCount: number;
  totalCandles: number;
  isThresholdReached: boolean;
  isNearHistoricalMax: boolean;
  isAtOrAboveHistoricalMax: boolean;
  triggered: boolean;
  recentCandles: StoredCandle[];
  reason: string;
}

export interface CandleSyncStatus {
  isSyncing: boolean;
  lastRunAt: number | null;
  nextScheduledAt: number | null;
  pendingPairs: number;
  syncedPairs: number;
  totalPairs: number;
  deltaRequestsSent: number;
  skippedUpToDatePairs: number;
  lastError: string | null;
}

export const DEFAULT_ALT_CANDLE_CONFIG: AlternatingCandleConfig = {
  enabledTimeframes: [...ALL_CANDLE_TIMEFRAMES],
  minStreakThreshold: null,
  timeframeThresholds: {},
  initialLookback: 110000,
  dojiMode: 'reset',
  previousDojiAction: 'skip',
  signalMode: 'exhaustion',
  triggerOnHistoricalMax: false,
  openEntryWindowSec: 12,
};

const RECENT_STRIP_LIMIT = 16;

export function getTimeframeMeta(timeframe: CandleTimeframe) {
  return (
    CANDLE_TIMEFRAMES.find((t) => t.id === timeframe) || CANDLE_TIMEFRAMES[0]
  );
}

export function resolveEffectiveThreshold(
  timeframe: CandleTimeframe,
  config: Partial<AlternatingCandleConfig> = {},
  summary?: Pick<CandleStreakSummary, 'max_alternating_streak'>
): { thresholdUsed: number; thresholdSource: 'timeframe' | 'global' | 'data' } {
  const tfOverride = config.timeframeThresholds?.[timeframe];
  if (
    tfOverride !== undefined &&
    tfOverride !== null &&
    Number.isFinite(Number(tfOverride)) &&
    Number(tfOverride) >= 2
  ) {
    return {
      thresholdUsed: Math.max(2, Math.min(50, Math.round(Number(tfOverride)))),
      thresholdSource: 'timeframe',
    };
  }

  if (
    config.minStreakThreshold !== undefined &&
    config.minStreakThreshold !== null &&
    Number.isFinite(Number(config.minStreakThreshold)) &&
    Number(config.minStreakThreshold) >= 2
  ) {
    return {
      thresholdUsed: Math.max(2, Math.min(50, Math.round(Number(config.minStreakThreshold)))),
      thresholdSource: 'global',
    };
  }

  const dataMax = Number(summary?.max_alternating_streak ?? 0);
  return {
    thresholdUsed: Number.isFinite(dataMax) && dataMax >= 2 ? Math.round(dataMax) : 0,
    thresholdSource: 'data',
  };
}

export function getEffectiveThreshold(
  timeframe: CandleTimeframe,
  config: Partial<AlternatingCandleConfig> = {},
  summary?: Pick<CandleStreakSummary, 'max_alternating_streak'>
): number {
  return resolveEffectiveThreshold(timeframe, config, summary).thresholdUsed;
}

export function getTargetCandleOpenEpoch(summary: CandleStreakSummary): number | null {
  if (summary.last_synced_epoch === null) return null;
  return summary.last_synced_epoch + summary.granularity;
}

export function determineCandlePolarity(open: number, close: number): CandlePolarity {
  if (close > open) return 'BULL';
  if (close < open) return 'BEAR';
  return 'DOJI';
}

/**
 * Returns the open epoch (seconds) of the latest COMPLETED candle for a given granularity.
 * Any candle with open_time <= latestClosedOpenEpoch has (open_time + granularity) <= nowSec.
 */
export function getLatestClosedCandleOpenEpoch(
  granularity: number,
  nowSec: number = Math.floor(Date.now() / 1000)
): number {
  const currentBucketOpen = Math.floor(nowSec / granularity) * granularity;
  return currentBucketOpen - granularity;
}

export function createEmptyStreakSummary(
  symbol: string,
  timeframe: CandleTimeframe
): CandleStreakSummary {
  const meta = getTimeframeMeta(timeframe);
  return {
    symbol,
    timeframe,
    granularity: meta.granularity,
    earliest_synced_epoch: null,
    last_synced_epoch: null,
    backfill_complete: false,
    max_alternating_streak: 0,
    current_alternating_streak: 0,
    last_candle_polarity: null,
    last_effective_polarity: null,
    streak_broken_count: 0,
    total_candles: 0,
    recent_candles: [],
    updated_at: 0,
  };
}

function stepAlternatingState(
  state: {
    currentStreak: number;
    maxStreak: number;
    lastPolarity: CandlePolarity | null;
    lastEffectivePolarity: 'BULL' | 'BEAR' | null;
    streakBrokenCount: number;
  },
  candle: StoredCandle,
  dojiMode: CandleDojiMode
) {
  state.lastPolarity = candle.polarity;

  if (candle.polarity === 'DOJI') {
    if (dojiMode === 'reset') {
      if (state.currentStreak >= 2) {
        state.streakBrokenCount += 1;
      }
      state.currentStreak = 0;
      state.lastEffectivePolarity = null;
    }
    // When dojiMode === 'skip', DOJI does not change currentStreak or lastEffectivePolarity
    return;
  }

  if (state.lastEffectivePolarity === null) {
    state.currentStreak = 1;
  } else if (state.lastEffectivePolarity !== candle.polarity) {
    state.currentStreak += 1;
  } else {
    // Same polarity twice in a row breaks the alternating chain
    if (state.currentStreak >= 2) {
      state.streakBrokenCount += 1;
    }
    state.currentStreak = 1;
  }

  state.lastEffectivePolarity = candle.polarity;
  if (state.currentStreak > state.maxStreak) {
    state.maxStreak = state.currentStreak;
  }
}

export function recomputeStreakSummary(
  symbol: string,
  timeframe: CandleTimeframe,
  candles: StoredCandle[],
  dojiMode: CandleDojiMode = 'reset',
  backfillComplete = false
): CandleStreakSummary {
  const meta = getTimeframeMeta(timeframe);
  const closedSorted = candles
    .filter((c) => c.is_closed)
    .sort((a, b) => a.open_time - b.open_time);

  const state = {
    currentStreak: 0,
    maxStreak: 0,
    lastPolarity: null as CandlePolarity | null,
    lastEffectivePolarity: null as 'BULL' | 'BEAR' | null,
    streakBrokenCount: 0,
  };

  for (const candle of closedSorted) {
    stepAlternatingState(state, candle, dojiMode);
  }

  const firstCandle = closedSorted[0];
  const lastCandle = closedSorted[closedSorted.length - 1];
  return {
    symbol,
    timeframe,
    granularity: meta.granularity,
    earliest_synced_epoch: firstCandle ? firstCandle.open_time : null,
    last_synced_epoch: lastCandle ? lastCandle.open_time : null,
    backfill_complete: backfillComplete,
    max_alternating_streak: state.maxStreak,
    current_alternating_streak: state.currentStreak,
    last_candle_polarity: state.lastPolarity,
    last_effective_polarity: state.lastEffectivePolarity,
    streak_broken_count: state.streakBrokenCount,
    total_candles: closedSorted.length,
    recent_candles: closedSorted.slice(-RECENT_STRIP_LIMIT),
    updated_at: Date.now(),
  };
}

export function applyClosedCandlesIncrementally(
  prev: CandleStreakSummary,
  incomingCandles: StoredCandle[],
  dojiMode: CandleDojiMode = 'reset'
): { summary: CandleStreakSummary; appended: StoredCandle[] } {
  const lastEpoch = prev.last_synced_epoch ?? -1;
  const freshClosed = incomingCandles
    .filter((c) => c.is_closed && c.open_time > lastEpoch)
    .sort((a, b) => a.open_time - b.open_time);

  if (freshClosed.length === 0) {
    return { summary: prev, appended: [] };
  }

  const state = {
    currentStreak: prev.current_alternating_streak,
    maxStreak: prev.max_alternating_streak,
    lastPolarity: prev.last_candle_polarity,
    lastEffectivePolarity: prev.last_effective_polarity,
    streakBrokenCount: prev.streak_broken_count,
  };

  for (const candle of freshClosed) {
    stepAlternatingState(state, candle, dojiMode);
  }

  const lastCandle = freshClosed[freshClosed.length - 1];
  const combinedRecent = [...(prev.recent_candles || []), ...freshClosed].slice(
    -RECENT_STRIP_LIMIT
  );

  return {
    appended: freshClosed,
    summary: {
      symbol: prev.symbol,
      timeframe: prev.timeframe,
      granularity: prev.granularity,
      earliest_synced_epoch: prev.earliest_synced_epoch ?? freshClosed[0].open_time,
      last_synced_epoch: lastCandle.open_time,
      backfill_complete: Boolean(prev.backfill_complete),
      max_alternating_streak: state.maxStreak,
      current_alternating_streak: state.currentStreak,
      last_candle_polarity: state.lastPolarity,
      last_effective_polarity: state.lastEffectivePolarity,
      streak_broken_count: state.streakBrokenCount,
      total_candles: prev.total_candles + freshClosed.length,
      recent_candles: combinedRecent,
      updated_at: Date.now(),
    },
  };
}

export function evaluateAlternatingCandleSignal(
  summary: CandleStreakSummary,
  config: Partial<AlternatingCandleConfig> = {}
): AlternatingCandleSignal {
  const { thresholdUsed, thresholdSource } = resolveEffectiveThreshold(
    summary.timeframe,
    config,
    summary
  );
  const signalMode: CandleSignalMode = config.signalMode || 'exhaustion';
  const previousDojiAction: CandlePreviousDojiAction =
    config.previousDojiAction || 'skip';
  const triggerOnHistoricalMax =
    config.triggerOnHistoricalMax !== undefined ? Boolean(config.triggerOnHistoricalMax) : false;

  const currentStreak = summary.current_alternating_streak;
  const maxHistoricalStreak = summary.max_alternating_streak;
  const lastPolarity = summary.last_candle_polarity;
  const lastEff = summary.last_effective_polarity;
  const targetCandleOpenEpoch = getTargetCandleOpenEpoch(summary);

  const isThresholdReached = thresholdUsed >= 2 && currentStreak >= thresholdUsed;
  const isNearHistoricalMax =
    maxHistoricalStreak >= 3 &&
    currentStreak >= 2 &&
    currentStreak >= maxHistoricalStreak - 1;
  const isAtOrAboveHistoricalMax =
    maxHistoricalStreak >= 2 && currentStreak >= maxHistoricalStreak;

  // Determine direction from the immediately preceding closed candle (with explicit DOJI policy)
  let basePolarity: 'BULL' | 'BEAR' | null = null;
  let dojiBlocked = false;

  if (lastPolarity === 'BULL' || lastPolarity === 'BEAR') {
    basePolarity = lastPolarity;
  } else if (lastPolarity === 'DOJI') {
    if (previousDojiAction === 'fallback_non_doji' && lastEff) {
      basePolarity = lastEff;
    } else {
      dojiBlocked = true;
    }
  } else if (lastEff) {
    basePolarity = lastEff;
  }

  let expectedDirection: 'BULL' | 'BEAR' | null = null;
  let contractType: 'CALL' | 'PUT' | null = null;

  if (basePolarity && !dojiBlocked && currentStreak >= 1) {
    if (signalMode === 'exhaustion') {
      // Follow the immediately preceding closed candle: Bullish -> BUY (CALL), Bearish -> SELL (PUT)
      expectedDirection = basePolarity;
    } else {
      // Continuation: expect alternating polarity to continue
      expectedDirection = basePolarity === 'BULL' ? 'BEAR' : 'BULL';
    }
    contractType = expectedDirection === 'BULL' ? 'CALL' : 'PUT';
  }

  const triggered =
    Boolean(contractType) &&
    !dojiBlocked &&
    (isThresholdReached || (triggerOnHistoricalMax && isNearHistoricalMax));

  const actionLabel = (ct: 'CALL' | 'PUT' | null) =>
    ct === 'CALL' ? 'BUY (CALL)' : ct === 'PUT' ? 'SELL (PUT)' : '—';

  const thrDisplay = thresholdUsed >= 2 ? String(thresholdUsed) : '—';

  let reason = 'No active alternating sequence';
  if (thresholdUsed < 2 && summary.total_candles === 0) {
    reason = 'Awaiting candle backtest data';
  } else if (thresholdUsed < 2) {
    reason = `Insufficient backtest streak (<2) across ${summary.total_candles} bars`;
  } else if (dojiBlocked && isThresholdReached) {
    reason = `${currentStreak}/${thrDisplay} alt · Prev DOJI -> SKIP`;
  } else if (basePolarity) {
    const prevTag =
      lastPolarity === 'DOJI' ? `DOJI->${basePolarity}` : basePolarity;
    if (isThresholdReached) {
      reason = `${currentStreak}/${thrDisplay} exhaustion · Prev ${prevTag} -> ${actionLabel(contractType)}`;
    } else if (triggerOnHistoricalMax && isNearHistoricalMax) {
      reason = `${currentStreak}/${maxHistoricalStreak} hist max · Prev ${prevTag} -> ${actionLabel(contractType)}`;
    } else if (thresholdSource === 'data') {
      reason = `${currentStreak}/${thrDisplay} data max`;
    } else {
      reason = `${currentStreak}/${thrDisplay} alt (data max ${maxHistoricalStreak})`;
    }
  }

  return {
    symbol: summary.symbol,
    timeframe: summary.timeframe,
    granularity: summary.granularity,
    currentStreak,
    thresholdUsed,
    thresholdSource,
    maxHistoricalStreak,
    lastPolarity,
    lastEffectivePolarity: lastEff,
    previousCandlePolarity: lastPolarity,
    dojiBlocked,
    expectedDirection,
    contractType,
    lastSyncedEpoch: summary.last_synced_epoch,
    targetCandleOpenEpoch,
    streakBrokenCount: summary.streak_broken_count,
    totalCandles: summary.total_candles,
    isThresholdReached,
    isNearHistoricalMax,
    isAtOrAboveHistoricalMax,
    triggered,
    recentCandles: summary.recent_candles || [],
    reason,
  };
}
