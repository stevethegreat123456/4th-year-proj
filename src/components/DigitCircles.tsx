import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, AlertTriangle, Crosshair, Check, Play, Square, SlidersHorizontal, CircleDot } from 'lucide-react';
import {
  ALL_MARKET_SYMBOLS,
  Settings,
  SYNTHETIC_MARKET_CATALOG,
  useStore,
} from '../store/useStore';
import { evaluateDCirclesSignal } from '../utils/dCirclesStrategy';

const PUBLIC_WS_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';
const WINDOW_SIZE = 5000;
const RECENT_TAPE_SIZE = 30;

const DEFAULT_PIP_SIZES: Record<string, number> = {
  R_10: 3,
  R_25: 3,
  R_50: 4,
  R_75: 4,
  R_100: 2,
  '1HZ10V': 2,
  '1HZ25V': 2,
  '1HZ50V': 2,
  '1HZ75V': 2,
  '1HZ100V': 2,
  JD10: 2,
  JD25: 2,
  JD50: 2,
  JD75: 2,
  JD100: 2,
  RDBEAR: 4,
  RDBULL: 4,
};

function extractLastDigit(rawPrice: string | number, pipSize: number): number {
  const num = typeof rawPrice === 'number' ? rawPrice : Number(rawPrice);
  if (!Number.isFinite(num)) return 0;
  return Math.abs(Math.round(num * Math.pow(10, pipSize))) % 10;
}

interface CircleSnapshot {
  counts: number[];
  totalTicks: number;
  latestPrice: number | null;
  latestDigit: number | null;
  pipSize: number;
  recentDigits: number[];
  tickSeq: number;
  lastUpdatedAt: number | null;
}

const EMPTY_SNAPSHOT: CircleSnapshot = {
  counts: Array(10).fill(0),
  totalTicks: 0,
  latestPrice: null,
  latestDigit: null,
  pipSize: 2,
  recentDigits: [],
  tickSeq: 0,
  lastUpdatedAt: null,
};

interface DigitCirclesProps {
  onStartBot?: (overrideSettings?: Settings) => void;
  onStopBot?: () => void;
  isBotPending?: boolean;
}

export function DigitCircles({
  onStartBot,
  onStopBot,
  isBotPending = false,
}: DigitCirclesProps) {
  const selectedSymbol = useStore((state) => state.dCirclesSymbol);
  const setSelectedSymbol = useStore((state) => state.setDCirclesSymbol);
  const settings = useStore((state) => state.settings);
  const setSettings = useStore((state) => state.setSettings);
  const setSelectedMarkets = useStore((state) => state.setSelectedMarkets);
  const setSubscribedMarkets = useStore((state) => state.setSubscribedMarkets);
  const isRunning = useStore((state) => state.isRunning);
  const markets = useStore((state) => state.markets);

  const [snapshot, setSnapshot] = useState<CircleSnapshot>(EMPTY_SNAPSHOT);
  const [status, setStatus] = useState<'loading' | 'streaming' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [focusedFeedback, setFocusedFeedback] = useState(false);
  const [strategyFeedback, setStrategyFeedback] = useState(false);

  // Rolling 5,000-tick ring buffer kept in ref for O(1) live updates
  const engineRef = useRef<{
    buffer: Uint8Array;
    length: number;
    writeIdx: number;
    counts: number[];
    pipSize: number;
    lastHistoryEpoch: number | null;
    lastHistoryPrice: number | null;
    checkedFirstOverlap: boolean;
    recentDigits: number[];
    tickSeq: number;
  }>({
    buffer: new Uint8Array(WINDOW_SIZE),
    length: 0,
    writeIdx: 0,
    counts: Array(10).fill(0),
    pipSize: 2,
    lastHistoryEpoch: null,
    lastHistoryPrice: null,
    checkedFirstOverlap: false,
    recentDigits: [],
    tickSeq: 0,
  });

  useEffect(() => {
    let isCancelled = false;
    let ws: WebSocket | null = null;
    let pingInterval: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let historyTimeout: ReturnType<typeof setTimeout> | null = null;

    const resetEngine = (pipSize: number) => {
      engineRef.current = {
        buffer: new Uint8Array(WINDOW_SIZE),
        length: 0,
        writeIdx: 0,
        counts: Array(10).fill(0),
        pipSize,
        lastHistoryEpoch: null,
        lastHistoryPrice: null,
        checkedFirstOverlap: false,
        recentDigits: [],
        tickSeq: 0,
      };
    };

    const defaultPip = DEFAULT_PIP_SIZES[selectedSymbol] ?? 2;
    resetEngine(defaultPip);
    setSnapshot({ ...EMPTY_SNAPSHOT, pipSize: defaultPip });
    setStatus('loading');
    setErrorMessage(null);

    const connect = () => {
      if (isCancelled) return;
      setStatus('loading');
      setErrorMessage(null);

      try {
        ws = new WebSocket(PUBLIC_WS_URL);
      } catch (err: any) {
        setStatus('error');
        setErrorMessage(err?.message || 'Unable to open Deriv market stream.');
        return;
      }

      const historyReqId = Date.now() % 1000000;
      const streamReqId = historyReqId + 1;
      let historyReceived = false;
      const queuedTicks: any[] = [];

      const applyLiveTick = (tick: any) => {
        if (!tick || tick.symbol !== selectedSymbol) return;
        const eng = engineRef.current;
        const price = Number(tick.quote);
        if (!Number.isFinite(price)) return;

        const epoch = typeof tick.epoch === 'number' ? tick.epoch : null;
        if (!eng.checkedFirstOverlap && eng.lastHistoryEpoch !== null && epoch !== null) {
          eng.checkedFirstOverlap = true;
          if (epoch < eng.lastHistoryEpoch || (epoch === eng.lastHistoryEpoch && price === eng.lastHistoryPrice)) {
            return;
          }
        } else {
          eng.checkedFirstOverlap = true;
        }

        const pipSize =
          typeof tick.pip_size === 'number' ? tick.pip_size : eng.pipSize;
        const digit = extractLastDigit(tick.quote, pipSize);

        if (eng.length < WINDOW_SIZE) {
          eng.buffer[eng.length] = digit;
          eng.length += 1;
          eng.counts[digit] += 1;
          if (eng.length === WINDOW_SIZE) {
            eng.writeIdx = 0;
          }
        } else {
          const evicted = eng.buffer[eng.writeIdx];
          if (eng.counts[evicted] > 0) {
            eng.counts[evicted] -= 1;
          }
          eng.buffer[eng.writeIdx] = digit;
          eng.writeIdx = (eng.writeIdx + 1) % WINDOW_SIZE;
          eng.counts[digit] += 1;
        }

        eng.pipSize = pipSize;
        eng.tickSeq += 1;
        eng.recentDigits = [digit, ...eng.recentDigits].slice(0, RECENT_TAPE_SIZE);

        setSnapshot({
          counts: [...eng.counts],
          totalTicks: eng.length,
          latestPrice: price,
          latestDigit: digit,
          pipSize,
          recentDigits: eng.recentDigits,
          tickSeq: eng.tickSeq,
          lastUpdatedAt: Date.now(),
        });
      };

      ws.onopen = () => {
        if (isCancelled || !ws) return;

        if (pingInterval) clearInterval(pingInterval);
        pingInterval = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send('{"ping":1}');
          }
        }, 15000);

        historyTimeout = setTimeout(() => {
          if (!isCancelled && !historyReceived) {
            setStatus('error');
            setErrorMessage('Timed out loading the last 5,000 ticks. Please refresh.');
          }
        }, 18000);

        ws.send(
          JSON.stringify({
            ticks_history: selectedSymbol,
            adjust_start_time: 1,
            count: WINDOW_SIZE,
            end: 'latest',
            style: 'ticks',
            req_id: historyReqId,
          })
        );

        ws.send(
          JSON.stringify({
            ticks: selectedSymbol,
            subscribe: 1,
            req_id: streamReqId,
          })
        );
      };

      ws.onmessage = (event) => {
        if (isCancelled) return;
        let data: any;
        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }

        if (data.error) {
          if (historyTimeout) clearTimeout(historyTimeout);
          setStatus('error');
          setErrorMessage(data.error.message || 'Deriv WebSocket error.');
          return;
        }

        if (data.msg_type === 'history' && data.history) {
          if (historyTimeout) clearTimeout(historyTimeout);
          historyReceived = true;

          const rawPrices: Array<number | string> = data.history.prices || [];
          const rawTimes: number[] = data.history.times || [];
          const pipSize =
            typeof data.pip_size === 'number'
              ? data.pip_size
              : DEFAULT_PIP_SIZES[selectedSymbol] ?? 2;

          const sliceStart = Math.max(0, rawPrices.length - WINDOW_SIZE);
          const slicedPrices = rawPrices.slice(sliceStart);
          const slicedTimes = rawTimes.slice(sliceStart);

          resetEngine(pipSize);
          const eng = engineRef.current;

          for (let i = 0; i < slicedPrices.length; i++) {
            const d = extractLastDigit(slicedPrices[i], pipSize);
            eng.buffer[i] = d;
            eng.counts[d] += 1;
          }

          eng.length = slicedPrices.length;
          eng.writeIdx = eng.length === WINDOW_SIZE ? 0 : eng.length;

          const lastIdx = slicedPrices.length - 1;
          const latestPrice = lastIdx >= 0 ? Number(slicedPrices[lastIdx]) : null;
          const latestDigit =
            lastIdx >= 0 ? eng.buffer[lastIdx] : null;
          eng.lastHistoryEpoch =
            lastIdx >= 0 && typeof slicedTimes[lastIdx] === 'number'
              ? slicedTimes[lastIdx]
              : null;
          eng.lastHistoryPrice = latestPrice;

          const recent: number[] = [];
          for (let i = lastIdx; i >= 0 && recent.length < RECENT_TAPE_SIZE; i--) {
            recent.push(eng.buffer[i]);
          }
          eng.recentDigits = recent;

          setSnapshot({
            counts: [...eng.counts],
            totalTicks: eng.length,
            latestPrice,
            latestDigit,
            pipSize,
            recentDigits: eng.recentDigits,
            tickSeq: 0,
            lastUpdatedAt: Date.now(),
          });
          setStatus('streaming');

          if (queuedTicks.length > 0) {
            for (const qTick of queuedTicks) {
              applyLiveTick(qTick);
            }
            queuedTicks.length = 0;
          }
        } else if (data.msg_type === 'tick' && data.tick) {
          if (!historyReceived) {
            queuedTicks.push(data.tick);
          } else {
            applyLiveTick(data.tick);
          }
        }
      };

      ws.onerror = () => {
        if (!isCancelled && !historyReceived) {
          setStatus('error');
          setErrorMessage('Connection error while streaming market ticks.');
        }
      };

      ws.onclose = () => {
        if (pingInterval) clearInterval(pingInterval);
        if (historyTimeout) clearTimeout(historyTimeout);
        if (!isCancelled) {
          reconnectTimer = setTimeout(connect, 2000);
        }
      };
    };

    connect();

    return () => {
      isCancelled = true;
      if (pingInterval) clearInterval(pingInterval);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (historyTimeout) clearTimeout(historyTimeout);
      if (ws) {
        try {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send('{"forget_all":"ticks"}');
          }
          ws.close();
        } catch {
          // ignore close errors
        }
      }
    };
  }, [selectedSymbol, reloadKey]);

  const marketMeta = useMemo(
    () =>
      SYNTHETIC_MARKET_CATALOG.find((m) => m.symbol === selectedSymbol) || {
        symbol: selectedSymbol,
        name: selectedSymbol,
        shortName: selectedSymbol,
        group: 'volatility' as const,
      },
    [selectedSymbol]
  );

  const stats = useMemo(() => {
    const { counts, totalTicks } = snapshot;
    const maxCount = Math.max(...counts);
    const minCount = Math.min(...counts);
    const hasSpread = totalTicks > 0 && maxCount > minCount;

    const mostDigits = hasSpread
      ? counts
          .map((c, d) => (c === maxCount ? d : -1))
          .filter((d) => d !== -1)
      : [];
    const leastDigits = hasSpread
      ? counts
          .map((c, d) => (c === minCount ? d : -1))
          .filter((d) => d !== -1)
      : [];

    let evenCount = 0;
    let oddCount = 0;
    let lowCount = 0;
    let over1Count = 0;

    counts.forEach((c, d) => {
      if (d % 2 === 0) evenCount += c;
      else oddCount += c;
      if (d === 0 || d === 1) lowCount += c;
      else over1Count += c;
    });

    const denom = totalTicks || 1;
    const maxPct = totalTicks > 0 ? (maxCount / denom) * 100 : 10;
    const minPct = totalTicks > 0 ? (minCount / denom) * 100 : 10;

    const signal = totalTicks > 0 ? evaluateDCirclesSignal(counts) : null;

    return {
      maxCount,
      minCount,
      maxPct,
      minPct,
      hasSpread,
      mostDigits,
      leastDigits,
      signal,
      evenPct: (evenCount / denom) * 100,
      oddPct: (oddCount / denom) * 100,
      over1Pct: (over1Count / denom) * 100,
      lowPct: (lowCount / denom) * 100,
    };
  }, [snapshot]);

  const isDCirclesLoaded = settings.strategy === 'DCIRCLES_EVEN_ODD';
  const activeStrategyLabel =
    settings.strategy === 'DCIRCLES_EVEN_ODD'
      ? 'D-Circles (5K Parity)'
      : settings.strategy === 'EVEN_ODD'
        ? 'Even / Odd (Streak)'
        : 'Digit Over 1';

  const currentSelectedList = Array.isArray(settings.selectedMarkets)
    ? settings.selectedMarkets
    : [...ALL_MARKET_SYMBOLS];

  const isOnlySelectedForBot =
    currentSelectedList.length === 1 && currentSelectedList[0] === selectedSymbol;

  const isSymbolActiveInBot = currentSelectedList.includes(selectedSymbol);
  const worker5kTickCount = markets[selectedSymbol]?.dCirclesTickCount ?? 0;

  const buildDCirclesSettings = (focusOnlyCurrent: boolean): Settings => {
    const latest = useStore.getState().settings;
    const currentSub = Array.isArray(latest.subscribedMarkets)
      ? latest.subscribedMarkets
      : [...ALL_MARKET_SYMBOLS];
    const nextSub = currentSub.includes(selectedSymbol)
      ? currentSub
      : ALL_MARKET_SYMBOLS.filter((s) => currentSub.includes(s) || s === selectedSymbol);

    const existingSel = Array.isArray(latest.selectedMarkets)
      ? latest.selectedMarkets
      : [...ALL_MARKET_SYMBOLS];

    const nextSel = focusOnlyCurrent
      ? [selectedSymbol]
      : existingSel.length === 0
        ? [selectedSymbol]
        : existingSel.includes(selectedSymbol)
          ? existingSel
          : [...existingSel, selectedSymbol];

    return {
      ...latest,
      strategy: 'DCIRCLES_EVEN_ODD',
      autoRotateTop3Over1: false,
      subscribedMarkets: nextSub,
      selectedMarkets: nextSel,
    };
  };

  const handleLoadDCirclesStrategy = (focusOnlyCurrent = false) => {
    const updated = buildDCirclesSettings(focusOnlyCurrent);
    setSettings(updated);
    window.dispatchEvent(new CustomEvent('bot_settings_changed', { detail: updated }));
    setStrategyFeedback(true);
    setTimeout(() => setStrategyFeedback(false), 2500);
    return updated;
  };

  const handleFocusBotOnMarket = () => {
    const currentSub = Array.isArray(settings.subscribedMarkets)
      ? settings.subscribedMarkets
      : [...ALL_MARKET_SYMBOLS];
    if (!currentSub.includes(selectedSymbol)) {
      setSubscribedMarkets([...currentSub, selectedSymbol]);
    }
    setSelectedMarkets([selectedSymbol]);
    setFocusedFeedback(true);
    setTimeout(() => setFocusedFeedback(false), 2500);
  };

  const handleTradeAction = () => {
    if (isBotPending) return;
    if (isRunning) {
      onStopBot?.();
      return;
    }

    if (isDCirclesLoaded) {
      if (currentSelectedList.length === 0) {
        const updated = handleLoadDCirclesStrategy(true);
        onStartBot?.(updated);
      } else {
        onStartBot?.();
      }
      return;
    }

    const updated = handleLoadDCirclesStrategy(false);
    onStartBot?.(updated);
  };

  const radius = 44;
  const circumference = 2 * Math.PI * radius;

  return (
    <div className="space-y-4 w-full">
      {/* Single-Market Selector, Strategy Loader & Live Stream Header */}
      <div className="bg-surface-container border border-outline rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[15px] font-semibold tracking-tight text-on-surface">
              Digit Circles
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-on-surface-variant font-mono mt-0.5 tabular-nums">
              <span>{marketMeta.name}</span>
              <span aria-hidden="true">·</span>
              <span>
                {snapshot.totalTicks > 0
                  ? `${snapshot.totalTicks.toLocaleString()} rolling ticks`
                  : 'Loading 5,000 ticks'}
              </span>
              {status === 'streaming' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1.5 text-secondary">
                    <span className="w-1.5 h-1.5 rounded-full bg-secondary" aria-hidden="true" />
                    Live
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="dcircles-market-select" className="sr-only">
              Select market for Digit Circles
            </label>
            <select
              id="dcircles-market-select"
              value={selectedSymbol}
              onChange={(e) => setSelectedSymbol(e.target.value)}
              className="bg-surface-tile border border-outline hover:border-on-surface-variant/50 rounded-lg px-3 py-1.5 text-xs font-mono font-medium text-on-surface outline-none focus:border-primary cursor-pointer"
            >
              <optgroup label="Volatility Indices">
                {SYNTHETIC_MARKET_CATALOG.filter((m) => m.group === 'volatility').map((m) => (
                  <option key={m.symbol} value={m.symbol}>
                    {m.name} ({m.symbol})
                  </option>
                ))}
              </optgroup>
              <optgroup label="Volatility (1s) Indices">
                {SYNTHETIC_MARKET_CATALOG.filter((m) => m.group === '1s').map((m) => (
                  <option key={m.symbol} value={m.symbol}>
                    {m.name} ({m.symbol})
                  </option>
                ))}
              </optgroup>
              <optgroup label="Jump Indices">
                {SYNTHETIC_MARKET_CATALOG.filter((m) => m.group === 'jump').map((m) => (
                  <option key={m.symbol} value={m.symbol}>
                    {m.name} ({m.symbol})
                  </option>
                ))}
              </optgroup>
              <optgroup label="Daily Reset Indices">
                {SYNTHETIC_MARKET_CATALOG.filter((m) => m.group === 'daily').map((m) => (
                  <option key={m.symbol} value={m.symbol}>
                    {m.name} ({m.symbol})
                  </option>
                ))}
              </optgroup>
            </select>

            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              disabled={status === 'loading'}
              title="Re-fetch last 5,000 ticks"
              className="px-3 py-1.5 rounded-lg border border-outline bg-surface-tile hover:bg-surface-container-high text-on-surface disabled:opacity-50 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <RefreshCw size={12} className={status === 'loading' ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={handleFocusBotOnMarket}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                focusedFeedback || isOnlySelectedForBot
                  ? 'bg-primary-container border-primary/50 text-on-primary-container'
                  : 'bg-surface-tile border-outline text-on-surface hover:bg-surface-container-high'
              }`}
            >
              {focusedFeedback || isOnlySelectedForBot ? (
                <>
                  <Check size={12} strokeWidth={2.5} />
                  <span>{focusedFeedback ? `Focused ${selectedSymbol}` : `Trading Only ${selectedSymbol}`}</span>
                </>
              ) : (
                <>
                  <Crosshair size={12} />
                  <span>Focus Only {selectedSymbol}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* D-Circles Strategy Execution Bar */}
        <div className="pt-3 border-t border-outline flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono text-on-surface-variant tabular-nums">
            <span
              className={`font-semibold ${
                isDCirclesLoaded ? 'text-secondary' : 'text-tertiary'
              }`}
            >
              {isDCirclesLoaded ? 'Strategy Loaded: D-Circles' : `Active Strategy: ${activeStrategyLabel}`}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {isOnlySelectedForBot
                ? `Market: ${selectedSymbol}`
                : isSymbolActiveInBot
                  ? `Markets: ${currentSelectedList.length} selected (incl. ${selectedSymbol})`
                  : `Markets: ${currentSelectedList.length} selected (${selectedSymbol} excluded)`}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Stake ${Number(settings.globalStake || 1).toFixed(2)} · TP +${Number(settings.takeProfit || 10).toFixed(0)} / SL -${Number(settings.stopLoss || 20).toFixed(0)}
            </span>
            {isDCirclesLoaded && (
              <>
                <span aria-hidden="true">·</span>
                <span className={worker5kTickCount > 0 ? 'text-secondary' : 'text-on-surface-variant'}>
                  {worker5kTickCount > 0
                    ? `Engine Ready (${worker5kTickCount.toLocaleString()} ticks)`
                    : 'Seeding worker 5K window...'}
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => document.getElementById('settings-open-btn')?.click()}
              className="px-3 py-1.5 rounded-lg border border-outline bg-surface-tile hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <SlidersHorizontal size={12} />
              <span>Stake & Risk</span>
            </button>

            <button
              type="button"
              onClick={() => handleLoadDCirclesStrategy(false)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                isDCirclesLoaded
                  ? 'bg-secondary-container border-secondary/40 text-on-secondary-container'
                  : 'bg-primary-container border-primary/40 text-on-primary-container hover:opacity-90'
              }`}
            >
              {strategyFeedback || isDCirclesLoaded ? (
                <>
                  <Check size={12} strokeWidth={2.5} />
                  <span>{strategyFeedback ? 'D-Circles Loaded' : 'D-Circles Loaded'}</span>
                </>
              ) : (
                <>
                  <CircleDot size={12} />
                  <span>Load D-Circles Strategy</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={isBotPending}
              onClick={handleTradeAction}
              className={`px-3.5 py-1.5 rounded-lg border border-outline text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-opacity duration-150 cursor-pointer ${
                isBotPending
                  ? 'opacity-50 cursor-not-allowed bg-surface-container-highest text-on-surface-variant'
                  : isRunning
                    ? 'bg-halt text-on-halt hover:opacity-90'
                    : 'bg-secondary text-on-secondary hover:opacity-90'
              }`}
            >
              {isRunning ? (
                <>
                  <Square size={11} fill="currentColor" />
                  <span>{isBotPending ? 'Halting...' : 'Halt Trading'}</span>
                </>
              ) : (
                <>
                  <Play size={11} fill="currentColor" />
                  <span>
                    {isBotPending
                      ? 'Starting...'
                      : isDCirclesLoaded
                        ? 'Start D-Circles Trade'
                        : 'Load & Start Trade'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Live Quote & 5K Analytical Breakdown Strip */}
        <div className="pt-3 border-t border-outline grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 font-mono">
          <div>
            <div className="text-[11px] text-on-surface-variant">Live Price</div>
            <div className="text-sm sm:text-base font-bold text-on-surface tabular-nums mt-0.5 flex items-baseline gap-2">
              <span>
                {snapshot.latestPrice !== null
                  ? snapshot.latestPrice.toFixed(snapshot.pipSize)
                  : '---.----'}
              </span>
              {snapshot.latestDigit !== null && (
                <span className="text-xs text-primary">
                  Digit {snapshot.latestDigit}
                </span>
              )}
            </div>
          </div>

          <div>
            <div className="text-[11px] text-on-surface-variant">Most Appearing</div>
            <div className="text-sm sm:text-base font-bold text-secondary tabular-nums mt-0.5">
              {stats.mostDigits.length > 0
                ? `${stats.mostDigits.join(', ')} · ${stats.maxPct.toFixed(2)}%`
                : '—'}
            </div>
            {stats.mostDigits.length > 0 && (
              <div className="text-[11px] text-on-surface-variant tabular-nums">
                {stats.maxCount.toLocaleString()} hits
              </div>
            )}
          </div>

          <div>
            <div className="text-[11px] text-on-surface-variant">Least Appearing</div>
            <div className="text-sm sm:text-base font-bold text-error tabular-nums mt-0.5">
              {stats.leastDigits.length > 0
                ? `${stats.leastDigits.join(', ')} · ${stats.minPct.toFixed(2)}%`
                : '—'}
            </div>
            {stats.leastDigits.length > 0 && (
              <div className="text-[11px] text-on-surface-variant tabular-nums">
                {stats.minCount.toLocaleString()} hits
              </div>
            )}
          </div>

          <div>
            <div className="text-[11px] text-on-surface-variant">D-Circles Entry</div>
            {stats.signal?.direction ? (
              <>
                <div
                  className={`text-sm sm:text-base font-bold tabular-nums mt-0.5 ${
                    stats.signal.direction === 'EVEN' ? 'text-primary' : 'text-tertiary'
                  }`}
                >
                  Trade {stats.signal.direction}
                </div>
                <div className="text-[11px] text-on-surface-variant tabular-nums">
                  Trigger: {stats.signal.triggerDigits.join(', ')}
                </div>
              </>
            ) : (
              <>
                <div className="text-sm sm:text-base font-bold text-on-surface-variant mt-0.5">
                  Wait
                </div>
                <div className="text-[11px] text-on-surface-variant">Mixed parity</div>
              </>
            )}
          </div>

          <div>
            <div className="text-[11px] text-on-surface-variant">Even / Odd (5K)</div>
            <div className="text-xs sm:text-sm font-bold text-on-surface tabular-nums mt-1">
              <span className="text-primary">{stats.evenPct.toFixed(1)}%</span>
              <span className="text-on-surface-variant mx-1">/</span>
              <span className="text-tertiary">{stats.oddPct.toFixed(1)}%</span>
            </div>
          </div>

          <div>
            <div className="text-[11px] text-on-surface-variant">Over 1 / 0–1 (5K)</div>
            <div className="text-xs sm:text-sm font-bold text-on-surface tabular-nums mt-1">
              <span className="text-secondary">{stats.over1Pct.toFixed(1)}%</span>
              <span className="text-on-surface-variant mx-1">/</span>
              <span className="text-error">{stats.lowPct.toFixed(1)}%</span>
            </div>
          </div>
        </div>
      </div>

      {status === 'error' && errorMessage && (
        <div className="flex items-center justify-between gap-3 bg-error-container border border-error/30 text-on-error-container px-4 py-3 rounded-xl text-xs font-mono">
          <div className="flex items-center gap-2">
            <AlertTriangle size={14} className="shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="px-3 py-1 rounded-lg bg-error/20 hover:bg-error/30 font-semibold cursor-pointer shrink-0 whitespace-nowrap"
          >
            Retry
          </button>
        </div>
      )}

      {/* 10 Digit Circles Grid (0 - 9) */}
      <div className="bg-surface-container border border-outline rounded-xl p-4 sm:p-5">
        {status === 'loading' && snapshot.totalTicks === 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 sm:gap-4">
            {Array.from({ length: 10 }).map((_, d) => (
              <div
                key={d}
                className="flex flex-col items-center justify-center py-4 rounded-xl border border-outline bg-surface-tile animate-pulse"
              >
                <div className="w-24 h-24 rounded-full border-4 border-outline flex items-center justify-center font-mono text-xl font-bold text-on-surface-variant">
                  {d}
                </div>
                <div className="h-3 w-12 bg-outline rounded mt-2.5" />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 sm:gap-4">
            {snapshot.counts.map((count, digit) => {
              const pct = snapshot.totalTicks > 0 ? (count / snapshot.totalTicks) * 100 : 0;
              const isMost = stats.hasSpread && count === stats.maxCount;
              const isLeast = stats.hasSpread && count === stats.minCount;
              const isLatest = snapshot.latestDigit === digit;

              // Normalize gauge arc so 7%–13% spreads visually read clearly on the ring
              const gaugeScaleMax = Math.max(15, stats.maxPct * 1.15);
              const fillRatio = snapshot.totalTicks > 0 ? Math.min(1, Math.max(0.08, pct / gaugeScaleMax)) : 0;
              const dashOffset = circumference * (1 - fillRatio);

              const ringStroke = isMost
                ? '#52B788'
                : isLeast
                  ? '#E06C75'
                  : isLatest
                    ? '#5C9EAD'
                    : '#7E8696';

              const cardBorder = isLatest
                ? isMost
                  ? 'border-secondary ring-1 ring-primary/60 bg-secondary-container/40'
                  : isLeast
                    ? 'border-error ring-1 ring-primary/60 bg-error-container/40'
                    : 'border-primary bg-primary-container/40'
                : isMost
                  ? 'border-secondary/60 bg-secondary-container/25'
                  : isLeast
                    ? 'border-error/60 bg-error-container/25'
                    : 'border-outline bg-surface-tile';

              const digitColor = isMost
                ? 'text-secondary'
                : isLeast
                  ? 'text-error'
                  : isLatest
                    ? 'text-primary'
                    : 'text-on-surface';

              return (
                <div
                  key={digit}
                  className={`relative flex flex-col items-center justify-center py-3.5 px-2 rounded-xl border transition-colors ${cardBorder}`}
                >
                  <div className="relative w-24 h-24 sm:w-28 sm:h-28 flex items-center justify-center">
                    <svg
                      viewBox="0 0 112 112"
                      className="w-full h-full -rotate-90"
                      aria-hidden="true"
                    >
                      <circle
                        cx="56"
                        cy="56"
                        r={radius}
                        fill="none"
                        stroke="#26292D"
                        strokeWidth="6"
                      />
                      <circle
                        cx="56"
                        cy="56"
                        r={radius}
                        fill="none"
                        stroke={ringStroke}
                        strokeWidth={isMost || isLeast || isLatest ? '7' : '5.5'}
                        strokeLinecap="round"
                        strokeDasharray={circumference}
                        strokeDashoffset={dashOffset}
                        className="transition-[stroke-dashoffset] duration-150"
                      />
                    </svg>

                    <div className="absolute inset-0 flex flex-col items-center justify-center font-mono">
                      <span className={`text-2xl sm:text-3xl font-extrabold leading-none tabular-nums ${digitColor}`}>
                        {digit}
                      </span>
                      <span className={`text-[11px] sm:text-xs font-bold tabular-nums mt-1 ${digitColor}`}>
                        {pct.toFixed(1)}%
                      </span>
                    </div>
                  </div>

                  <div className="mt-2 text-center font-mono space-y-0.5">
                    <div className="text-[11px] text-on-surface-variant tabular-nums">
                      {count.toLocaleString()} ticks
                    </div>
                    <div className="h-4 flex items-center justify-center gap-1.5 text-[10px] font-bold uppercase tracking-wider">
                      {isMost && <span className="text-secondary">Most</span>}
                      {isLeast && <span className="text-error">Least</span>}
                      {isLatest && (
                        <span className="text-primary">
                          {isMost || isLeast ? '· Live' : 'Live'}
                        </span>
                      )}
                      {!isMost && !isLeast && !isLatest && (
                        <span className="text-on-surface-variant/70">Avg 10%</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Incoming Digit Sequence */}
      {snapshot.recentDigits.length > 0 && (
        <div className="bg-surface-container border border-outline rounded-xl p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
            <span className="font-semibold text-on-surface">
              Latest Incoming Digits ({selectedSymbol})
            </span>
            <span className="text-on-surface-variant tabular-nums">
              Newest on left · Window {snapshot.totalTicks.toLocaleString()} ticks
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5 font-mono">
            {snapshot.recentDigits.map((d, idx) => {
              const count = snapshot.counts[d] ?? 0;
              const isMost = stats.hasSpread && count === stats.maxCount;
              const isLeast = stats.hasSpread && count === stats.minCount;
              const isNewest = idx === 0;

              return (
                <div
                  key={`${snapshot.tickSeq}-${idx}`}
                  className={`w-7 h-7 rounded-lg border flex items-center justify-center text-xs font-bold tabular-nums ${
                    isNewest
                      ? 'border-primary bg-primary-container text-on-primary-container'
                      : isMost
                        ? 'border-secondary/40 bg-secondary-container text-on-secondary-container'
                        : isLeast
                          ? 'border-error/40 bg-error-container text-on-error-container'
                          : 'border-outline bg-surface-tile text-on-surface-variant'
                  }`}
                >
                  {d}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
