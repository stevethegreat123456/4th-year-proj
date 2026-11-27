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
  markPairBackfillComplete,
  prependHistoricalCandles,
  setDojiModeAndRecompute,
} from "./candleStore.ts";

const PUBLIC_WS_URL = "wss://api.derivws.com/trading/v1/options/ws/public";
const MAX_INFLIGHT_FORWARD = 2;
const MAX_INFLIGHT_BACKWARD = 1;
const MIN_FORWARD_SPACING_MS = 220;
const MIN_BACKWARD_SPACING_MS = 1350;
const REQUEST_TIMEOUT_MS = 15000;
const SCHEDULER_CHECK_MS = 30000;
const MAX_CANDLES_PER_DERIV_REQUEST = 5000;

interface SyncTask {
  symbol: string;
  timeframe: CandleTimeframe;
  granularity: number;
  direction: "forward" | "backward";
  latestClosedOpenEpoch: number;
  lastSyncedEpoch: number | null;
  targetEndEpoch?: number;
  attempts: number;
}

interface InflightTask {
  task: SyncTask;
  timeoutId: ReturnType<typeof setTimeout>;
}

function makeTaskKey(symbol: string, timeframe: CandleTimeframe, direction: "forward" | "backward") {
  return `${makePairKey(symbol, timeframe)}::${direction}`;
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
let rateLimitUntil = 0;
let consecutiveRateLimits = 0;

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

  const prevLookback = activeConfig.initialLookback;

  activeConfig = {
    enabledTimeframes:
      nextTimeframes.length > 0 ? nextTimeframes : [...ALL_CANDLE_TIMEFRAMES],
    minStreakThreshold: nextMinStreakThreshold,
    timeframeThresholds: nextTimeframeThresholds,
    initialLookback: Math.max(
      30,
      Math.min(
        110000,
        Math.round(Number(partial.initialLookback ?? activeConfig.initialLookback) || 110000)
      )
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

  if (activeConfig.initialLookback > prevLookback) {
    void triggerIncrementalCandleSync();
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
    const taskKey = makeTaskKey(task.symbol, task.timeframe, task.direction);

    if (data.error) {
      const errMsg = String(data.error.message || "API error");
      const isRateLimit =
        data.error.code === "RateLimit" || /rate\s*limit/i.test(errMsg);

      if (isRateLimit) {
        consecutiveRateLimits += 1;
        const cooldownMs = Math.min(60000, 15000 * consecutiveRateLimits);
        rateLimitUntil = Date.now() + cooldownMs;
        syncStatus.lastError = `Deriv ticks_history rate limit — pausing ${Math.round(
          cooldownMs / 1000
        )}s before resuming`;
        if (task.attempts < 6) {
          enqueueTask({ ...task, attempts: task.attempts + 1 }, task.direction === "forward");
        } else {
          queuedKeys.delete(taskKey);
          if (task.direction === "forward") {
            syncStatus.syncedPairs += 1;
          }
        }
      } else if (task.attempts < 2) {
        enqueueTask({ ...task, attempts: task.attempts + 1 }, task.direction === "forward");
      } else {
        queuedKeys.delete(taskKey);
        if (task.direction === "forward") {
          syncStatus.syncedPairs += 1;
        }
        syncStatus.lastError = `${task.symbol} ${task.timeframe}: ${errMsg}`;
      }
      finishTaskCheck();
      pumpQueue();
      return;
    }

    consecutiveRateLimits = 0;
    if (syncStatus.lastError) {
      syncStatus.lastError = null;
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

      if (task.direction === "forward") {
        // Strictly reject already-persisted timestamps
        if (task.lastSyncedEpoch !== null && openTime <= task.lastSyncedEpoch) {
          continue;
        }
      } else {
        // Backward chunk: strictly older than targetEndEpoch + 1
        if (task.targetEndEpoch !== undefined && openTime > task.targetEndEpoch) {
          continue;
        }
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

    queuedKeys.delete(taskKey);

    if (task.direction === "forward") {
      let updatedSummary: CandleStreakSummary | null = null;
      if (closedCandles.length > 0) {
        const { summary, appendedCount } = await appendClosedCandles(
          task.symbol,
          task.timeframe,
          closedCandles,
          activeConfig.dojiMode
        );
        updatedSummary = summary;
        if (appendedCount > 0 && task.lastSyncedEpoch !== null) {
          // Alert only on live incremental new closed candles (not initial backfill)
          maybeEmitSignalAlert(summary, closedCandles[closedCandles.length - 1]);
        }
      } else {
        updatedSummary = getPairSummary(task.symbol, task.timeframe);
      }

      syncStatus.syncedPairs += 1;

      // If this pair still needs deeper history up to initialLookback, enqueue backward chunk
      if (
        updatedSummary &&
        !updatedSummary.backfill_complete &&
        updatedSummary.total_candles < activeConfig.initialLookback &&
        updatedSummary.earliest_synced_epoch !== null
      ) {
        const bKey = makeTaskKey(task.symbol, task.timeframe, "backward");
        if (!queuedKeys.has(bKey)) {
          queuedKeys.add(bKey);
          enqueueTask(
            {
              symbol: task.symbol,
              timeframe: task.timeframe,
              granularity: task.granularity,
              direction: "backward",
              latestClosedOpenEpoch: task.latestClosedOpenEpoch,
              lastSyncedEpoch: updatedSummary.last_synced_epoch,
              targetEndEpoch: updatedSummary.earliest_synced_epoch - 1,
              attempts: 0,
            },
            false
          );
        }
      }
    } else {
      // Backward chunk response
      if (closedCandles.length === 0) {
        await markPairBackfillComplete(task.symbol, task.timeframe);
      } else {
        const { summary: updatedSummary, prependedCount } = await prependHistoricalCandles(
          task.symbol,
          task.timeframe,
          closedCandles,
          activeConfig.dojiMode,
          false
        );
        if (prependedCount === 0) {
          await markPairBackfillComplete(task.symbol, task.timeframe);
        } else if (
          !updatedSummary.backfill_complete &&
          updatedSummary.total_candles < activeConfig.initialLookback &&
          updatedSummary.earliest_synced_epoch !== null
        ) {
          const bKey = makeTaskKey(task.symbol, task.timeframe, "backward");
          if (!queuedKeys.has(bKey)) {
            queuedKeys.add(bKey);
            enqueueTask(
              {
                symbol: task.symbol,
                timeframe: task.timeframe,
                granularity: task.granularity,
                direction: "backward",
                latestClosedOpenEpoch: task.latestClosedOpenEpoch,
                lastSyncedEpoch: updatedSummary.last_synced_epoch,
                targetEndEpoch: updatedSummary.earliest_synced_epoch - 1,
                attempts: 0,
              },
              false
            );
          }
        }
      }
    }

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

function enqueueTask(task: SyncTask, front = false) {
  if (front) {
    queue.unshift(task);
    return;
  }
  if (task.direction === "forward") {
    // Place forward incremental tasks before background backward backfill chunks
    const firstBackwardIdx = queue.findIndex((t) => t.direction === "backward");
    if (firstBackwardIdx === -1) {
      queue.push(task);
    } else {
      queue.splice(firstBackwardIdx, 0, task);
    }
  } else {
    queue.push(task);
  }
}

function sendTaskRequest(task: SyncTask) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    enqueueTask(task, task.direction === "forward");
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
    adjust_start_time: 1,
    req_id: reqId,
  };

  if (task.direction === "backward" && task.targetEndEpoch !== undefined) {
    const currentCount = getPairSummary(task.symbol, task.timeframe).total_candles;
    const remaining = Math.max(100, activeConfig.initialLookback - currentCount);
    payload.end = String(task.targetEndEpoch);
    payload.count = Math.min(MAX_CANDLES_PER_DERIV_REQUEST, remaining);
  } else {
    payload.end = String(closedEnd);
    if (task.lastSyncedEpoch === null) {
      payload.count = Math.min(MAX_CANDLES_PER_DERIV_REQUEST, activeConfig.initialLookback);
    } else {
      const startEpoch = task.lastSyncedEpoch + task.granularity;
      const gapCandles = Math.floor((latestClosedOpen - task.lastSyncedEpoch) / task.granularity);
      if (gapCandles > 2000) {
        payload.count = MAX_CANDLES_PER_DERIV_REQUEST;
      } else {
        payload.start = startEpoch;
      }
    }
  }

  const timeoutId = setTimeout(() => {
    const entry = inflight.get(reqId);
    if (!entry) return;
    inflight.delete(reqId);
    const taskKey = makeTaskKey(task.symbol, task.timeframe, task.direction);
    if (task.attempts < 2) {
      enqueueTask({ ...task, attempts: task.attempts + 1 }, task.direction === "forward");
    } else {
      queuedKeys.delete(taskKey);
      if (task.direction === "forward") {
        syncStatus.syncedPairs += 1;
      }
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
    enqueueTask(task, true);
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

  const nowMs = Date.now();
  if (rateLimitUntil > nowMs) {
    pumpTimer = setTimeout(pumpQueue, rateLimitUntil - nowMs + 100);
    return;
  }

  const headTask = queue[0];
  const isForward = headTask.direction === "forward";
  const maxInflight = isForward ? MAX_INFLIGHT_FORWARD : MAX_INFLIGHT_BACKWARD;
  if (inflight.size >= maxInflight) {
    return;
  }

  const requiredSpacing = isForward ? MIN_FORWARD_SPACING_MS : MIN_BACKWARD_SPACING_MS;
  const elapsed = nowMs - lastRequestSentAt;
  if (elapsed < requiredSpacing) {
    pumpTimer = setTimeout(pumpQueue, requiredSpacing - elapsed);
    return;
  }

  const nextTask = queue.shift();
  if (!nextTask) return;
  syncStatus.pendingPairs = queue.length + inflight.size + 1;
  sendTaskRequest(nextTask);

  if (queue.length > 0) {
    const nextIsForward = queue[0].direction === "forward";
    const nextSpacing = nextIsForward ? MIN_FORWARD_SPACING_MS : MIN_BACKWARD_SPACING_MS;
    const nextCap = nextIsForward ? MAX_INFLIGHT_FORWARD : MAX_INFLIGHT_BACKWARD;
    if (inflight.size < nextCap) {
      pumpTimer = setTimeout(pumpQueue, nextSpacing);
    }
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
  let newlyQueuedForward = 0;
  let newlyQueuedBackward = 0;
  let skippedForward = 0;
  const isBoundaryPriority = Boolean(options?.timeframes?.length);

  // Order timeframes smallest -> largest so 5m/15m candle opens sync first
  for (const tf of targetTimeframes) {
    const meta = getTimeframeMeta(tf);
    const latestClosedOpen = getLatestClosedCandleOpenEpoch(meta.granularity, nowSec);

    for (const symbol of targetSymbols) {
      const fKey = makeTaskKey(symbol, tf, "forward");
      const summary = getPairSummary(symbol, tf);

      if (
        summary.last_synced_epoch !== null &&
        summary.last_synced_epoch >= latestClosedOpen
      ) {
        skippedForward += 1;
      } else if (!queuedKeys.has(fKey)) {
        queuedKeys.add(fKey);
        enqueueTask(
          {
            symbol,
            timeframe: tf,
            granularity: meta.granularity,
            direction: "forward",
            latestClosedOpenEpoch: latestClosedOpen,
            lastSyncedEpoch: summary.last_synced_epoch,
            attempts: 0,
          },
          isBoundaryPriority
        );
        newlyQueuedForward += 1;
      }
    }
  }

  // Queue backward 1-year historical backfill largest -> smallest timeframe (1d/4h/1h finish fast, then 30m/15m/5m)
  if (!isBoundaryPriority) {
    const backwardTfs = [...targetTimeframes]
      .filter((tf) => activeConfig.enabledTimeframes.includes(tf))
      .reverse();
    for (const tf of backwardTfs) {
      const meta = getTimeframeMeta(tf);
      const latestClosedOpen = getLatestClosedCandleOpenEpoch(meta.granularity, nowSec);
      for (const symbol of targetSymbols) {
        const summary = getPairSummary(symbol, tf);
        if (
          summary.last_synced_epoch !== null &&
          !summary.backfill_complete &&
          summary.total_candles < activeConfig.initialLookback
        ) {
          const bKey = makeTaskKey(symbol, tf, "backward");
          if (!queuedKeys.has(bKey)) {
            const earliest = summary.earliest_synced_epoch ?? summary.last_synced_epoch;
            queuedKeys.add(bKey);
            enqueueTask(
              {
                symbol,
                timeframe: tf,
                granularity: meta.granularity,
                direction: "backward",
                latestClosedOpenEpoch: latestClosedOpen,
                lastSyncedEpoch: summary.last_synced_epoch,
                targetEndEpoch: earliest - 1,
                attempts: 0,
              },
              false
            );
            newlyQueuedBackward += 1;
          }
        }
      }
    }
  }

  syncStatus.totalPairs = ALL_MARKET_SYMBOLS.length * ALL_CANDLE_TIMEFRAMES.length;
  syncStatus.skippedUpToDatePairs = skippedForward;
  syncStatus.nextScheduledAt = Date.now() + SCHEDULER_CHECK_MS;

  const newlyQueued = newlyQueuedForward + newlyQueuedBackward;
  if (newlyQueued > 0) {
    if (!syncStatus.isSyncing) {
      syncStatus.syncedPairs = skippedForward;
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
