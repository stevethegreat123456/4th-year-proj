import WebSocket from "ws";
import { Server } from "socket.io";
import {
  ALL_CANDLE_TIMEFRAMES,
  ALL_MARKET_SYMBOLS,
  type CandleDojiMode,
  type CandlePreviousDojiAction,
  type CandleSignalMode,
  type CandleTimeframe,
} from "../utils/marketCatalog.ts";
import {
  type AlternatingCandleConfig,
  type AlternatingCandleSignal,
  type CandleStreakSummary,
  type CandleSyncStatus,
  DEFAULT_ALT_CANDLE_CONFIG,
  type StoredCandle,
  determineCandlePolarity,
  evaluateAlternatingCandleSignal,
  getLatestClosedCandleOpenEpoch,
  getTimeframeMeta,
} from "../utils/alternatingCandleStrategy.ts";
import {
  appendClosedCandles,
  getAllPairSummaries,
  getPairSeries,
  getPairSummary,
  getStoredDojiMode,
  initCandleStore,
  makePairKey,
  setDojiModeAndRecompute,
} from "./candleStore.ts";

const PUBLIC_WS_URL = "wss://api.derivws.com/trading/v1/options/ws/public";
const MAX_INFLIGHT_REQUESTS = 4;
const MIN_REQUEST_SPACING_MS = 60;
const REQUEST_TIMEOUT_MS = 15000;
const SCHEDULER_CHECK_MS = 30000;

interface SyncTask {
  symbol: string;
  timeframe: CandleTimeframe;
  granularity: number;
  latestClosedOpenEpoch: number;
  lastSyncedEpoch: number | null;
  attempts: number;
}

interface InflightTask {
  task: SyncTask;
  timeoutId: ReturnType<typeof setTimeout>;
}

let ioRef: Server | null = null;
let ws: WebSocket | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let boundaryTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let emitDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let pumpTimer: ReturnType<typeof setTimeout> | null = null;

let activeConfig: AlternatingCandleConfig = { ...DEFAULT_ALT_CANDLE_CONFIG };

const queue: SyncTask[] = [];
const queuedKeys = new Set<string>();
const inflight = new Map<number, InflightTask>();
let reqCounter = 50000;
let lastRequestSentAt = 0;

let syncStatus: CandleSyncStatus = {
  isSyncing: false,
  lastRunAt: null,
  nextScheduledAt: null,
  pendingPairs: 0,
  syncedPairs: 0,
  totalPairs: ALL_MARKET_SYMBOLS.length * ALL_CANDLE_TIMEFRAMES.length,
  deltaRequestsSent: 0,
  skippedUpToDatePairs: 0,
  lastError: null,
};

const emittedSignalDedupe = new Map<string, number>();

export function getAltCandleConfig(): AlternatingCandleConfig {
  return {
    ...activeConfig,
    timeframeThresholds: { ...(activeConfig.timeframeThresholds || {}) },
  };
}

export async function updateAltCandleConfig(
  partial: Partial<AlternatingCandleConfig>
): Promise<AlternatingCandleConfig> {
  const prevDojiMode = activeConfig.dojiMode;
  const nextTimeframes = Array.isArray(partial.enabledTimeframes)
    ? partial.enabledTimeframes.filter((tf): tf is CandleTimeframe =>
        ALL_CANDLE_TIMEFRAMES.includes(tf)
      )
    : activeConfig.enabledTimeframes;

  const nextTimeframeThresholds: Partial<Record<CandleTimeframe, number>> = {
    ...(activeConfig.timeframeThresholds || {}),
  };
  if (partial.timeframeThresholds && typeof partial.timeframeThresholds === "object") {
    for (const tf of ALL_CANDLE_TIMEFRAMES) {
      const rawVal = (partial.timeframeThresholds as any)[tf];
      if (rawVal === undefined || rawVal === null || rawVal === "") {
        delete nextTimeframeThresholds[tf];
      } else {
        const parsed = Math.round(Number(rawVal));
        if (Number.isFinite(parsed) && parsed >= 2 && parsed <= 50) {
          nextTimeframeThresholds[tf] = parsed;
        }
      }
    }
  }

  let nextMinStreakThreshold: number | null = activeConfig.minStreakThreshold;
  if (partial.minStreakThreshold !== undefined) {
    if (
      partial.minStreakThreshold === null ||
      (partial.minStreakThreshold as any) === "" ||
      Number(partial.minStreakThreshold) === 0
    ) {
      nextMinStreakThreshold = null;
    } else {
      const parsedMin = Math.round(Number(partial.minStreakThreshold));
      if (Number.isFinite(parsedMin) && parsedMin >= 2) {
        nextMinStreakThreshold = Math.max(2, Math.min(50, parsedMin));
      }
    }
  }

  activeConfig = {
    enabledTimeframes:
      nextTimeframes.length > 0 ? nextTimeframes : [...ALL_CANDLE_TIMEFRAMES],
    minStreakThreshold: nextMinStreakThreshold,
    timeframeThresholds: nextTimeframeThresholds,
    initialLookback: Math.max(
      30,
      Math.min(1000, Math.round(Number(partial.initialLookback ?? activeConfig.initialLookback) || 300))
    ),
    dojiMode:
      partial.dojiMode === "skip" || partial.dojiMode === "reset"
        ? partial.dojiMode
        : prevDojiMode,
    previousDojiAction:
      partial.previousDojiAction === "fallback_non_doji" ||
      partial.previousDojiAction === "skip"
        ? partial.previousDojiAction
        : activeConfig.previousDojiAction,
    signalMode:
      partial.signalMode === "continuation" || partial.signalMode === "exhaustion"
        ? partial.signalMode
        : activeConfig.signalMode,
    triggerOnHistoricalMax:
      partial.triggerOnHistoricalMax !== undefined
        ? Boolean(partial.triggerOnHistoricalMax)
        : activeConfig.triggerOnHistoricalMax,
    openEntryWindowSec: Math.max(
      3,
      Math.min(45, Math.round(Number(partial.openEntryWindowSec ?? activeConfig.openEntryWindowSec) || 12))
    ),
  };

  if (activeConfig.dojiMode !== prevDojiMode) {
    await setDojiModeAndRecompute(activeConfig.dojiMode);
  }

  scheduleNextBoundaryWakeup();
  scheduleBroadcastState(true);
  return getAltCandleConfig();
}

export function buildCandleStatePayload(): {
  summaries: CandleStreakSummary[];
  signals: AlternatingCandleSignal[];
  status: CandleSyncStatus;
  config: AlternatingCandleConfig;
} {
  const summaries = getAllPairSummaries();
  const enabledSet = new Set(activeConfig.enabledTimeframes);
  const signals = summaries
    .filter((s) => enabledSet.has(s.timeframe))
    .map((s) => evaluateAlternatingCandleSignal(s, activeConfig));

  return {
    summaries,
    signals,
    status: { ...syncStatus },
    config: getAltCandleConfig(),
  };
}

function scheduleBroadcastState(immediate = false) {
  if (!ioRef) return;
  if (immediate) {
    if (emitDebounceTimer) {
      clearTimeout(emitDebounceTimer);
      emitDebounceTimer = null;
    }
    ioRef.emit("candle_sync_update", buildCandleStatePayload());
    return;
  }
  if (emitDebounceTimer) return;
  emitDebounceTimer = setTimeout(() => {
    emitDebounceTimer = null;
    ioRef?.emit("candle_sync_update", buildCandleStatePayload());
  }, 500);
}

function maybeEmitSignalAlert(summary: CandleStreakSummary, latestClosedCandle?: StoredCandle) {
  if (!ioRef) return;
  if (!summary.last_synced_epoch) return;

  // Always notify listeners when a candle boundary completes so recovery cycles can inspect the closed bar
  ioRef.emit("candle_boundary_closed", {
    symbol: summary.symbol,
    timeframe: summary.timeframe,
    granularity: summary.granularity,
    lastSyncedEpoch: summary.last_synced_epoch,
    targetCandleOpenEpoch: summary.last_synced_epoch + summary.granularity,
    closedCandle: latestClosedCandle || summary.recent_candles[summary.recent_candles.length - 1] || null,
    lastCandlePolarity: summary.last_candle_polarity,
    lastEffectivePolarity: summary.last_effective_polarity,
  });

  if (!activeConfig.enabledTimeframes.includes(summary.timeframe)) return;

  const signal = evaluateAlternatingCandleSignal(summary, activeConfig);
  if (!signal.triggered || !signal.contractType || !signal.targetCandleOpenEpoch) return;

  const key = makePairKey(summary.symbol, summary.timeframe);
  if (emittedSignalDedupe.get(key) === summary.last_synced_epoch) return;
  emittedSignalDedupe.set(key, summary.last_synced_epoch);

  ioRef.emit("candle_signal_alert", { signals: [signal] });
}

function ensureSocketConnected(): void {
  if (
    ws &&
    (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }

  try {
    ws = new WebSocket(PUBLIC_WS_URL);
  } catch (err: any) {
    syncStatus.lastError = err?.message || "Failed creating Deriv public WS";
    scheduleReconnect();
    return;
  }

  ws.on("open", () => {
    syncStatus.lastError = null;
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send('{"ping":1}');
      }
    }, 15000);
    pumpQueue();
  });

  ws.on("message", async (raw) => {
    let data: any;
    try {
      data = JSON.parse(raw.toString());
    } catch {
      return;
    }

    const reqId = data?.req_id || data?.echo_req?.req_id;
    if (!reqId || !inflight.has(reqId)) return;

    const entry = inflight.get(reqId)!;
    clearTimeout(entry.timeoutId);
    inflight.delete(reqId);

    const { task } = entry;
    const key = makePairKey(task.symbol, task.timeframe);

    if (data.error) {
      if (task.attempts < 2) {
        queue.push({ ...task, attempts: task.attempts + 1 });
      } else {
        queuedKeys.delete(key);
        syncStatus.syncedPairs += 1;
        syncStatus.lastError = `${task.symbol} ${task.timeframe}: ${data.error.message || "API error"}`;
      }
      finishTaskCheck();
      pumpQueue();
      return;
    }

    const rawCandles: Array<{
      epoch: number;
      open: number | string;
      high?: number | string;
      low?: number | string;
      close: number | string;
    }> = Array.isArray(data.candles) ? data.candles : [];

    const nowSec = Math.floor(Date.now() / 1000);
    const closedCandles: StoredCandle[] = [];

    for (const c of rawCandles) {
      const openTime = Number(c.epoch);
      const open = Number(c.open);
      const close = Number(c.close);
      if (!Number.isFinite(openTime) || !Number.isFinite(open) || !Number.isFinite(close)) {
        continue;
      }
      // Strictly reject still-forming candles
      if (openTime + task.granularity > nowSec) {
        continue;
      }
      // Strictly reject already-persisted timestamps
      if (task.lastSyncedEpoch !== null && openTime <= task.lastSyncedEpoch) {
        continue;
      }

      closedCandles.push({
        open_time: openTime,
        open,
        high: c.high !== undefined ? Number(c.high) : undefined,
        low: c.low !== undefined ? Number(c.low) : undefined,
        close,
        polarity: determineCandlePolarity(open, close),
        is_closed: true,
      });
    }

    if (closedCandles.length > 0) {
      const { summary, appendedCount } = await appendClosedCandles(
        task.symbol,
        task.timeframe,
        closedCandles,
        activeConfig.dojiMode
      );
      if (appendedCount > 0 && task.lastSyncedEpoch !== null) {
        // Alert only on live incremental new closed candles (not initial backfill)
        maybeEmitSignalAlert(summary, closedCandles[closedCandles.length - 1]);
      }
    }

    queuedKeys.delete(key);
    syncStatus.syncedPairs += 1;
    finishTaskCheck();
    pumpQueue();
  });

  ws.on("error", (err) => {
    syncStatus.lastError = err?.message || "Deriv public WS error";
  });

  ws.on("close", () => {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    for (const [reqId, entry] of inflight.entries()) {
      clearTimeout(entry.timeoutId);
      inflight.delete(reqId);
      queue.unshift(entry.task);
    }
    ws = null;
    if (queue.length > 0) {
      scheduleReconnect();
    }
  });
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    ensureSocketConnected();
  }, 2000);
}

function finishTaskCheck() {
  syncStatus.pendingPairs = queue.length + inflight.size;
  if (queue.length === 0 && inflight.size === 0) {
    syncStatus.isSyncing = false;
    syncStatus.lastRunAt = Date.now();
    scheduleBroadcastState(true);
  } else {
    scheduleBroadcastState(false);
  }
}

function sendTaskRequest(task: SyncTask) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    queue.unshift(task);
    ensureSocketConnected();
    return;
  }

  const reqId = reqCounter++;
  const nowSec = Math.floor(Date.now() / 1000);
  const latestClosedOpen = getLatestClosedCandleOpenEpoch(task.granularity, nowSec);
  const closedEnd = latestClosedOpen + task.granularity - 1;

  const payload: Record<string, any> = {
    ticks_history: task.symbol,
    style: "candles",
    granularity: task.granularity,
    end: String(closedEnd),
    adjust_start_time: 1,
    req_id: reqId,
  };

  if (task.lastSyncedEpoch === null) {
    payload.count = activeConfig.initialLookback;
  } else {
    const startEpoch = task.lastSyncedEpoch + task.granularity;
    const minBoundedStart = latestClosedOpen - 4500 * task.granularity;
    payload.start = Math.max(startEpoch, minBoundedStart);
  }

  const timeoutId = setTimeout(() => {
    const entry = inflight.get(reqId);
    if (!entry) return;
    inflight.delete(reqId);
    const key = makePairKey(task.symbol, task.timeframe);
    if (task.attempts < 2) {
      queue.push({ ...task, attempts: task.attempts + 1 });
    } else {
      queuedKeys.delete(key);
      syncStatus.syncedPairs += 1;
      syncStatus.lastError = `Timed out syncing ${task.symbol} ${task.timeframe}`;
    }
    finishTaskCheck();
    pumpQueue();
  }, REQUEST_TIMEOUT_MS);

  inflight.set(reqId, { task, timeoutId });
  syncStatus.deltaRequestsSent += 1;
  lastRequestSentAt = Date.now();

  try {
    ws.send(JSON.stringify(payload));
  } catch (err: any) {
    clearTimeout(timeoutId);
    inflight.delete(reqId);
    queue.unshift(task);
    syncStatus.lastError = err?.message || "Failed sending candle request";
  }
}

function pumpQueue() {
  if (pumpTimer) {
    clearTimeout(pumpTimer);
    pumpTimer = null;
  }
  if (queue.length === 0) {
    finishTaskCheck();
    return;
  }
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    ensureSocketConnected();
    return;
  }
  if (inflight.size >= MAX_INFLIGHT_REQUESTS) {
    return;
  }

  const elapsed = Date.now() - lastRequestSentAt;
  if (elapsed < MIN_REQUEST_SPACING_MS) {
    pumpTimer = setTimeout(pumpQueue, MIN_REQUEST_SPACING_MS - elapsed);
    return;
  }

  const nextTask = queue.shift();
  if (!nextTask) return;
  syncStatus.pendingPairs = queue.length + inflight.size + 1;
  sendTaskRequest(nextTask);

  if (queue.length > 0 && inflight.size < MAX_INFLIGHT_REQUESTS) {
    pumpTimer = setTimeout(pumpQueue, MIN_REQUEST_SPACING_MS);
  }
}

export async function triggerIncrementalCandleSync(options?: {
  symbols?: string[];
  timeframes?: CandleTimeframe[];
}): Promise<CandleSyncStatus> {
  await initCandleStore();

  const targetSymbols = options?.symbols?.length
    ? options.symbols.filter((s) => ALL_MARKET_SYMBOLS.includes(s as any))
    : [...ALL_MARKET_SYMBOLS];
  const targetTimeframes = options?.timeframes?.length
    ? options.timeframes.filter((tf) => ALL_CANDLE_TIMEFRAMES.includes(tf))
    : [...ALL_CANDLE_TIMEFRAMES];

  const nowSec = Math.floor(Date.now() / 1000);
  let newlyQueued = 0;
  let skipped = 0;

  // Order timeframes smallest -> largest so 5m/15m candle opens sync first
  for (const tf of targetTimeframes) {
    const meta = getTimeframeMeta(tf);
    const latestClosedOpen = getLatestClosedCandleOpenEpoch(meta.granularity, nowSec);

    for (const symbol of targetSymbols) {
      const key = makePairKey(symbol, tf);
      if (queuedKeys.has(key)) continue;

      const summary = getPairSummary(symbol, tf);
      if (
        summary.last_synced_epoch !== null &&
        summary.last_synced_epoch >= latestClosedOpen
      ) {
        skipped += 1;
        continue;
      }

      queuedKeys.add(key);
      queue.push({
        symbol,
        timeframe: tf,
        granularity: meta.granularity,
        latestClosedOpenEpoch: latestClosedOpen,
        lastSyncedEpoch: summary.last_synced_epoch,
        attempts: 0,
      });
      newlyQueued += 1;
    }
  }

  syncStatus.totalPairs = ALL_MARKET_SYMBOLS.length * ALL_CANDLE_TIMEFRAMES.length;
  syncStatus.skippedUpToDatePairs = skipped;
  syncStatus.nextScheduledAt = Date.now() + SCHEDULER_CHECK_MS;

  if (newlyQueued > 0) {
    if (!syncStatus.isSyncing) {
      syncStatus.syncedPairs = skipped;
    }
    syncStatus.isSyncing = true;
    syncStatus.pendingPairs = queue.length + inflight.size;
    scheduleBroadcastState(true);
    ensureSocketConnected();
    pumpQueue();
  } else if (queue.length === 0 && inflight.size === 0) {
    syncStatus.isSyncing = false;
    syncStatus.syncedPairs = syncStatus.totalPairs;
    syncStatus.pendingPairs = 0;
    syncStatus.lastRunAt = Date.now();
    scheduleBroadcastState(true);
  }

  return { ...syncStatus };
}

function scheduleNextBoundaryWakeup(): void {
  if (boundaryTimer) {
    clearTimeout(boundaryTimer);
    boundaryTimer = null;
  }

  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const tfs =
    activeConfig.enabledTimeframes.length > 0
      ? activeConfig.enabledTimeframes
      : ALL_CANDLE_TIMEFRAMES;

  let earliestBoundaryEpoch = Infinity;
  const dueTimeframes: CandleTimeframe[] = [];

  for (const tf of tfs) {
    const meta = getTimeframeMeta(tf);
    const nextBoundary = (Math.floor(nowSec / meta.granularity) + 1) * meta.granularity;
    if (nextBoundary < earliestBoundaryEpoch) {
      earliestBoundaryEpoch = nextBoundary;
      dueTimeframes.length = 0;
      dueTimeframes.push(tf);
    } else if (nextBoundary === earliestBoundaryEpoch) {
      dueTimeframes.push(tf);
    }
  }

  if (!Number.isFinite(earliestBoundaryEpoch)) return;

  // Trigger 150ms past exact :00 open so Deriv's completed candle is settled and immediately fetched
  const delayMs = Math.max(150, earliestBoundaryEpoch * 1000 - nowMs + 150);
  boundaryTimer = setTimeout(() => {
    boundaryTimer = null;
    void triggerIncrementalCandleSync({ timeframes: [...dueTimeframes] }).finally(() => {
      scheduleNextBoundaryWakeup();
    });
  }, delayMs);
}

export async function startCandleSyncService(io: Server): Promise<void> {
  ioRef = io;
  await initCandleStore();
  activeConfig.dojiMode = getStoredDojiMode();

  // Emit state on socket connection
  io.on("connection", (socket) => {
    socket.emit("candle_sync_update", buildCandleStatePayload());
  });

  // Initial delta sync (fetches full initialLookback ONLY for unsynced pairs; skips or delta-fetches stored pairs)
  void triggerIncrementalCandleSync();

  // Exact candle-open boundary scheduler (:00 of each closed candle across enabled timeframes)
  scheduleNextBoundaryWakeup();

  // Safety fallback sweep every 30s
  if (schedulerTimer) clearInterval(schedulerTimer);
  schedulerTimer = setInterval(() => {
    void triggerIncrementalCandleSync();
  }, SCHEDULER_CHECK_MS);
}

export async function getStoredCandleSeries(
  symbol: string,
  timeframe: CandleTimeframe,
  limit = 200
) {
  return getPairSeries(symbol, timeframe, limit);
}

export async function syncAltCandleConfigFromSettings(settings: any): Promise<void> {
  if (!settings || typeof settings !== "object") return;
  const partial: Partial<AlternatingCandleConfig> = {};
  if (Array.isArray(settings.altCandleTimeframes)) {
    partial.enabledTimeframes = settings.altCandleTimeframes;
  }
  if (settings.altCandleMinStreak !== undefined) {
    partial.minStreakThreshold =
      settings.altCandleMinStreak === null || settings.altCandleMinStreak === ""
        ? null
        : Number(settings.altCandleMinStreak);
  }
  if (
    settings.altCandleTimeframeThresholds &&
    typeof settings.altCandleTimeframeThresholds === "object"
  ) {
    partial.timeframeThresholds = settings.altCandleTimeframeThresholds;
  }
  if (settings.altCandleInitialLookback !== undefined) {
    partial.initialLookback = Number(settings.altCandleInitialLookback);
  }
  if (settings.altCandleDojiMode === "reset" || settings.altCandleDojiMode === "skip") {
    partial.dojiMode = settings.altCandleDojiMode;
  }
  if (
    settings.altCandlePreviousDojiAction === "skip" ||
    settings.altCandlePreviousDojiAction === "fallback_non_doji"
  ) {
    partial.previousDojiAction = settings.altCandlePreviousDojiAction;
  }
  if (
    settings.altCandleMode === "exhaustion" ||
    settings.altCandleMode === "continuation"
  ) {
    partial.signalMode = settings.altCandleMode;
  }
  if (settings.altCandleTriggerOnHistMax !== undefined) {
    partial.triggerOnHistoricalMax = Boolean(settings.altCandleTriggerOnHistMax);
  }
  if (settings.altCandleOpenWindowSec !== undefined) {
    partial.openEntryWindowSec = Number(settings.altCandleOpenWindowSec);
  }
  if (Object.keys(partial).length > 0) {
    await updateAltCandleConfig(partial);
  }
}
