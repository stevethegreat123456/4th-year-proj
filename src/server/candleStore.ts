import fs from "fs/promises";
import path from "path";
import {
  ALL_CANDLE_TIMEFRAMES,
  ALL_MARKET_SYMBOLS,
  type CandleDojiMode,
  type CandleTimeframe,
} from "../utils/marketCatalog.ts";
import {
  type CandleStreakSummary,
  type StoredCandle,
  applyClosedCandlesIncrementally,
  createEmptyStreakSummary,
  recomputeStreakSummary,
} from "../utils/alternatingCandleStrategy.ts";
import { getSupabase } from "./supabase.ts";

const DATA_ROOT = path.resolve(process.cwd(), ".data", "candles");
const SERIES_DIR = path.join(DATA_ROOT, "series");
const SUMMARY_FILE = path.join(DATA_ROOT, "summary.json");
const MAX_STORED_CANDLES_PER_SERIES = 110000;
const MAX_CACHED_SERIES_IN_MEMORY = 6;

interface PersistedSummaryFile {
  version: number;
  dojiMode: CandleDojiMode;
  summaries: Record<string, CandleStreakSummary>;
  updatedAt: number;
}

const summaries = new Map<string, CandleStreakSummary>();
const seriesCache = new Map<string, StoredCandle[]>();
let currentDojiMode: CandleDojiMode = "reset";
let isInitialized = false;
let summaryWriteChain: Promise<void> = Promise.resolve();
const seriesWriteChains = new Map<string, Promise<void>>();
let supabaseSyncTimer: ReturnType<typeof setTimeout> | null = null;

function setSeriesCache(key: string, candles: StoredCandle[]) {
  if (seriesCache.has(key)) {
    seriesCache.delete(key);
  }
  seriesCache.set(key, candles);
  while (seriesCache.size > MAX_CACHED_SERIES_IN_MEMORY) {
    const oldestKey = seriesCache.keys().next().value;
    if (!oldestKey) break;
    seriesCache.delete(oldestKey);
  }
}

export function makePairKey(symbol: string, timeframe: CandleTimeframe): string {
  return `${symbol}::${timeframe}`;
}

function getSeriesFilePath(symbol: string, timeframe: CandleTimeframe): string {
  const safeSym = symbol.replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(SERIES_DIR, `${safeSym}_${timeframe}.json`);
}

async function atomicWriteJson(filePath: string, payload: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(payload), "utf-8");
  await fs.rename(tmpPath, filePath);
}

function enqueueSummaryWrite(): Promise<void> {
  const snapshot: PersistedSummaryFile = {
    version: 1,
    dojiMode: currentDojiMode,
    summaries: Object.fromEntries(summaries.entries()),
    updatedAt: Date.now(),
  };

  summaryWriteChain = summaryWriteChain
    .then(() => atomicWriteJson(SUMMARY_FILE, snapshot))
    .catch((err) => {
      console.error("[CandleStore] Failed writing summary.json:", err);
    });

  scheduleSupabaseMirror();
  return summaryWriteChain;
}

function scheduleSupabaseMirror() {
  const supabase = getSupabase();
  if (!supabase) return;
  if (supabaseSyncTimer) clearTimeout(supabaseSyncTimer);
  supabaseSyncTimer = setTimeout(async () => {
    try {
      const sb = getSupabase();
      if (!sb) return;
      await sb.from("bot_data").upsert({
        id: "candle_streak_summary",
        data: {
          version: 1,
          dojiMode: currentDojiMode,
          summaries: Object.fromEntries(summaries.entries()),
          updatedAt: Date.now(),
        },
        updated_at: new Date().toISOString(),
      });
    } catch (err) {
      console.error("[CandleStore] Supabase summary mirror error:", err);
    }
  }, 4000);
}

function enqueueSeriesWrite(
  symbol: string,
  timeframe: CandleTimeframe,
  candles: StoredCandle[]
): Promise<void> {
  const key = makePairKey(symbol, timeframe);
  const filePath = getSeriesFilePath(symbol, timeframe);
  const prev = seriesWriteChains.get(key) || Promise.resolve();
  const next = prev
    .then(() => atomicWriteJson(filePath, candles))
    .catch((err) => {
      console.error(`[CandleStore] Failed writing series ${key}:`, err);
    });
  seriesWriteChains.set(key, next);
  return next;
}

async function loadSeriesFromDisk(
  symbol: string,
  timeframe: CandleTimeframe
): Promise<StoredCandle[]> {
  const key = makePairKey(symbol, timeframe);
  if (seriesCache.has(key)) {
    const hit = seriesCache.get(key)!;
    setSeriesCache(key, hit);
    return hit;
  }

  const filePath = getSeriesFilePath(symbol, timeframe);
  try {
    const raw = await fs.readFile(filePath, "utf-8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const clean = (parsed as StoredCandle[])
        .filter((c) => c && typeof c.open_time === "number" && c.is_closed)
        .sort((a, b) => a.open_time - b.open_time);
      setSeriesCache(key, clean);
      return clean;
    }
  } catch {
    // Missing or unreadable series file starts empty
  }
  const empty: StoredCandle[] = [];
  setSeriesCache(key, empty);
  return empty;
}

export async function initCandleStore(): Promise<void> {
  if (isInitialized) return;
  await fs.mkdir(SERIES_DIR, { recursive: true });

  let loadedSummary: PersistedSummaryFile | null = null;
  try {
    const raw = await fs.readFile(SUMMARY_FILE, "utf-8");
    loadedSummary = JSON.parse(raw) as PersistedSummaryFile;
  } catch {
    // Try Supabase fallback if local summary.json does not exist yet
    const supabase = getSupabase();
    if (supabase) {
      try {
        const { data: row } = await supabase
          .from("bot_data")
          .select("data")
          .eq("id", "candle_streak_summary")
          .single();
        if (row?.data) {
          loadedSummary = row.data as PersistedSummaryFile;
        }
      } catch {
        // ignore if not present
      }
    }
  }

  if (loadedSummary?.dojiMode === "skip" || loadedSummary?.dojiMode === "reset") {
    currentDojiMode = loadedSummary.dojiMode;
  }

  for (const symbol of ALL_MARKET_SYMBOLS) {
    for (const tf of ALL_CANDLE_TIMEFRAMES) {
      const key = makePairKey(symbol, tf);
      const existing = loadedSummary?.summaries?.[key];
      if (existing && existing.symbol === symbol && existing.timeframe === tf) {
        summaries.set(key, existing);
      } else {
        summaries.set(key, createEmptyStreakSummary(symbol, tf));
      }
    }
  }

  isInitialized = true;
}

export function getStoredDojiMode(): CandleDojiMode {
  return currentDojiMode;
}

export function getPairSummary(
  symbol: string,
  timeframe: CandleTimeframe
): CandleStreakSummary {
  const key = makePairKey(symbol, timeframe);
  return summaries.get(key) || createEmptyStreakSummary(symbol, timeframe);
}

export function getAllPairSummaries(): CandleStreakSummary[] {
  return Array.from(summaries.values());
}

export async function getPairSeries(
  symbol: string,
  timeframe: CandleTimeframe,
  limit = 200
): Promise<StoredCandle[]> {
  await initCandleStore();
  const series = await loadSeriesFromDisk(symbol, timeframe);
  if (limit <= 0 || series.length <= limit) return series;
  return series.slice(-limit);
}

/**
 * Appends only strictly closed candles whose open_time is newer than last_synced_epoch
 * and updates streak metadata incrementally without re-scanning old candles.
 */
export async function appendClosedCandles(
  symbol: string,
  timeframe: CandleTimeframe,
  incomingClosedCandles: StoredCandle[],
  dojiMode: CandleDojiMode = currentDojiMode
): Promise<{ summary: CandleStreakSummary; appendedCount: number }> {
  await initCandleStore();
  const key = makePairKey(symbol, timeframe);
  const prevSummary = getPairSummary(symbol, timeframe);

  const { summary: nextSummary, appended } = applyClosedCandlesIncrementally(
    prevSummary,
    incomingClosedCandles,
    dojiMode
  );

  if (appended.length === 0) {
    return { summary: prevSummary, appendedCount: 0 };
  }

  const existingSeries = await loadSeriesFromDisk(symbol, timeframe);
  const byEpoch = new Map<number, StoredCandle>();
  for (const c of existingSeries) {
    byEpoch.set(c.open_time, c);
  }
  for (const c of appended) {
    byEpoch.set(c.open_time, c);
  }

  let merged = Array.from(byEpoch.values()).sort((a, b) => a.open_time - b.open_time);
  if (merged.length > MAX_STORED_CANDLES_PER_SERIES) {
    merged = merged.slice(-MAX_STORED_CANDLES_PER_SERIES);
  }

  setSeriesCache(key, merged);
  summaries.set(key, {
    ...nextSummary,
    earliest_synced_epoch:
      merged.length > 0 ? merged[0].open_time : nextSummary.earliest_synced_epoch ?? null,
    total_candles: merged.length,
  });

  await enqueueSeriesWrite(symbol, timeframe, merged);
  await enqueueSummaryWrite();

  return { summary: summaries.get(key)!, appendedCount: appended.length };
}

/**
 * Prepends older historical closed candles (before earliest_synced_epoch) and recomputes
 * historical max/streak metrics across the full extended series without losing forward sync state.
 */
export async function prependHistoricalCandles(
  symbol: string,
  timeframe: CandleTimeframe,
  olderClosedCandles: StoredCandle[],
  dojiMode: CandleDojiMode = currentDojiMode,
  markComplete = false
): Promise<{ summary: CandleStreakSummary; prependedCount: number }> {
  await initCandleStore();
  const key = makePairKey(symbol, timeframe);
  const prevSummary = getPairSummary(symbol, timeframe);
  const existingSeries = await loadSeriesFromDisk(symbol, timeframe);
  const existingEarliest =
    existingSeries.length > 0
      ? existingSeries[0].open_time
      : prevSummary.earliest_synced_epoch ?? Infinity;

  const freshOlder = olderClosedCandles.filter(
    (c) => c.is_closed && c.open_time < existingEarliest
  );

  if (freshOlder.length === 0) {
    if (markComplete && !prevSummary.backfill_complete) {
      const updated = { ...prevSummary, backfill_complete: true, updated_at: Date.now() };
      summaries.set(key, updated);
      await enqueueSummaryWrite();
      return { summary: updated, prependedCount: 0 };
    }
    return { summary: prevSummary, prependedCount: 0 };
  }

  const byEpoch = new Map<number, StoredCandle>();
  for (const c of freshOlder) {
    byEpoch.set(c.open_time, c);
  }
  for (const c of existingSeries) {
    byEpoch.set(c.open_time, c);
  }

  let merged = Array.from(byEpoch.values()).sort((a, b) => a.open_time - b.open_time);
  if (merged.length > MAX_STORED_CANDLES_PER_SERIES) {
    merged = merged.slice(-MAX_STORED_CANDLES_PER_SERIES);
  }

  const recomputed = recomputeStreakSummary(
    symbol,
    timeframe,
    merged,
    dojiMode,
    markComplete || Boolean(prevSummary.backfill_complete)
  );

  setSeriesCache(key, merged);
  summaries.set(key, recomputed);

  await enqueueSeriesWrite(symbol, timeframe, merged);
  await enqueueSummaryWrite();

  return { summary: recomputed, prependedCount: freshOlder.length };
}

export async function markPairBackfillComplete(
  symbol: string,
  timeframe: CandleTimeframe
): Promise<void> {
  await initCandleStore();
  const key = makePairKey(symbol, timeframe);
  const prev = getPairSummary(symbol, timeframe);
  if (prev.backfill_complete) return;
  summaries.set(key, { ...prev, backfill_complete: true, updated_at: Date.now() });
  await enqueueSummaryWrite();
}

/**
 * Recomputes all streak summaries from already-stored local candle series
 * (e.g. when switching DOJI reset vs skip mode) with zero Deriv API requests.
 */
export async function setDojiModeAndRecompute(
  nextDojiMode: CandleDojiMode
): Promise<void> {
  await initCandleStore();
  if (currentDojiMode === nextDojiMode) return;
  currentDojiMode = nextDojiMode;

  for (const symbol of ALL_MARKET_SYMBOLS) {
    for (const tf of ALL_CANDLE_TIMEFRAMES) {
      const key = makePairKey(symbol, tf);
      const prev = getPairSummary(symbol, tf);
      const series = await loadSeriesFromDisk(symbol, tf);
      if (series.length > 0) {
        summaries.set(
          key,
          recomputeStreakSummary(
            symbol,
            tf,
            series,
            nextDojiMode,
            Boolean(prev.backfill_complete)
          )
        );
      }
    }
  }
  await enqueueSummaryWrite();
}

export async function clearAllCandleData(): Promise<void> {
  await initCandleStore();
  summaries.clear();
  seriesCache.clear();
  for (const symbol of ALL_MARKET_SYMBOLS) {
    for (const tf of ALL_CANDLE_TIMEFRAMES) {
      summaries.set(makePairKey(symbol, tf), createEmptyStreakSummary(symbol, tf));
      const filePath = getSeriesFilePath(symbol, tf);
      await fs.unlink(filePath).catch(() => {});
    }
  }
  await enqueueSummaryWrite();
}
