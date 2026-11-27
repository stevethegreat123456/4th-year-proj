import React, { useEffect, useMemo, useState } from 'react';
import {
  ALL_CANDLE_TIMEFRAMES,
  CANDLE_TIMEFRAMES,
  CandleTimeframe,
  SYNTHETIC_MARKET_CATALOG,
  useStore,
  AlternatingCandleSignal,
} from '../store/useStore';
import { getTimeframeMeta, StoredCandle } from '../utils/alternatingCandleStrategy';
import {
  ArrowDownRight,
  ArrowUpRight,
  CandlestickChart,
  Play,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';

interface SeriesDetailState {
  symbol: string;
  timeframe: CandleTimeframe;
  candles: StoredCandle[];
  loading: boolean;
  error: string | null;
}

function formatEpochShort(epochSec: number | null, timeframe?: CandleTimeframe): string {
  if (!epochSec) return '—';
  const d = new Date(epochSec * 1000);
  if (timeframe === '1d') {
    return d.toISOString().slice(0, 10);
  }
  const month = (d.getMonth() + 1).toString().padStart(2, '0');
  const day = d.getDate().toString().padStart(2, '0');
  const hh = d.getHours().toString().padStart(2, '0');
  const mm = d.getMinutes().toString().padStart(2, '0');
  return `${month}-${day} ${hh}:${mm}`;
}

export function CandleMonitor() {
  const settings = useStore((state) => state.settings);
  const candleSummaries = useStore((state) => state.candleSummaries);
  const candleSignals = useStore((state) => state.candleSignals);
  const candleSyncStatus = useStore((state) => state.candleSyncStatus);
  const altCandleCycles = useStore((state) => state.altCandleCycles);
  const setCandleSyncPayload = useStore((state) => state.setCandleSyncPayload);

  const [tfFilter, setTfFilter] = useState<'ALL' | CandleTimeframe>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [signalsOnly, setSignalsOnly] = useState(false);
  const [isSyncingManual, setIsSyncingManual] = useState(false);
  const [selectedPair, setSelectedPair] = useState<{
    symbol: string;
    timeframe: CandleTimeframe;
  } | null>(null);
  const [seriesDetail, setSeriesDetail] = useState<SeriesDetailState | null>(null);

  const enabledTimeframes: CandleTimeframe[] = useMemo(() => {
    const raw = settings.altCandleTimeframes;
    return Array.isArray(raw) && raw.length > 0 ? raw : [...ALL_CANDLE_TIMEFRAMES];
  }, [settings.altCandleTimeframes]);

  const activeTimeframes = useMemo(
    () =>
      tfFilter === 'ALL'
        ? CANDLE_TIMEFRAMES.filter((tf) => enabledTimeframes.includes(tf.id))
        : CANDLE_TIMEFRAMES.filter((tf) => tf.id === tfFilter),
    [tfFilter, enabledTimeframes]
  );

  // Hydrate latest state if store is empty when tab opens
  useEffect(() => {
    if (candleSummaries.length > 0) return;
    fetch('/api/candles/state')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.summaries) {
          setCandleSyncPayload(data);
        }
      })
      .catch(() => {});
  }, [candleSummaries.length, setCandleSyncPayload]);

  // Fetch detailed closed candle history only when user inspects a specific (symbol, timeframe)
  useEffect(() => {
    if (!selectedPair) {
      setSeriesDetail(null);
      return;
    }

    let cancelled = false;
    setSeriesDetail({
      symbol: selectedPair.symbol,
      timeframe: selectedPair.timeframe,
      candles: [],
      loading: true,
      error: null,
    });

    fetch(
      `/api/candles/series?symbol=${encodeURIComponent(selectedPair.symbol)}&timeframe=${encodeURIComponent(selectedPair.timeframe)}&limit=60`
    )
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        setSeriesDetail({
          symbol: selectedPair.symbol,
          timeframe: selectedPair.timeframe,
          candles: Array.isArray(data?.candles) ? data.candles : [],
          loading: false,
          error: null,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setSeriesDetail({
          symbol: selectedPair.symbol,
          timeframe: selectedPair.timeframe,
          candles: [],
          loading: false,
          error: err?.message || 'Failed to load series',
        });
      });

    return () => {
      cancelled = true;
    };
  }, [selectedPair, candleSyncStatus.lastRunAt]);

  const handleManualSync = async () => {
    if (isSyncingManual || candleSyncStatus.isSyncing) return;
    setIsSyncingManual(true);
    try {
      const res = await fetch('/api/candles/sync', { method: 'POST' });
      const data = await res.json().catch(() => null);
      const nextPayload = data?.payload?.summaries ? data.payload : data?.summaries ? data : null;
      if (nextPayload) {
        setCandleSyncPayload(nextPayload);
      }
    } catch {
      // Errors surfaced via candleSyncStatus.lastError
    } finally {
      setIsSyncingManual(false);
    }
  };

  const handleManualTrade = (sig: AlternatingCandleSignal) => {
    if (!sig.contractType || !sig.lastSyncedEpoch) return;
    const meta = getTimeframeMeta(sig.timeframe);
    window.dispatchEvent(
      new CustomEvent('execute_candle_signal', {
        detail: {
          symbol: sig.symbol,
          timeframe: sig.timeframe,
          granularity: meta.granularity,
          duration: meta.duration,
          durationUnit: meta.durationUnit,
          contractType: sig.contractType,
          openTime: sig.lastSyncedEpoch,
          targetCandleOpenEpoch: sig.targetCandleOpenEpoch ?? sig.lastSyncedEpoch + meta.granularity,
          previousCandlePolarity: sig.previousCandlePolarity,
          lastEffectivePolarity: sig.lastEffectivePolarity,
          currentStreak: sig.currentStreak,
          maxHistoricalStreak: sig.maxHistoricalStreak,
          forceManual: true,
        },
      })
    );
  };

  const handleResetCycles = () => {
    window.dispatchEvent(new CustomEvent('reset_candle_cycles'));
  };

  const signalByPair = useMemo(() => {
    const map = new Map<string, AlternatingCandleSignal>();
    for (const s of candleSignals) {
      map.set(`${s.symbol}::${s.timeframe}`, s);
    }
    return map;
  }, [candleSignals]);

  const summaryByPair = useMemo(() => {
    const map = new Map<string, (typeof candleSummaries)[number]>();
    for (const s of candleSummaries) {
      map.set(`${s.symbol}::${s.timeframe}`, s);
    }
    return map;
  }, [candleSummaries]);

  const triggeredSignals = useMemo(
    () =>
      candleSignals
        .filter((s) => s.triggered && enabledTimeframes.includes(s.timeframe))
        .sort((a, b) => b.currentStreak - a.currentStreak || b.maxHistoricalStreak - a.maxHistoricalStreak),
    [candleSignals, enabledTimeframes]
  );

  const filteredMarkets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return SYNTHETIC_MARKET_CATALOG.filter((m) => {
      if (
        q &&
        !m.symbol.toLowerCase().includes(q) &&
        !m.name.toLowerCase().includes(q) &&
        !m.shortName.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (signalsOnly) {
        return activeTimeframes.some(
          (tf) => signalByPair.get(`${m.symbol}::${tf.id}`)?.triggered
        );
      }
      return true;
    });
  }, [searchQuery, signalsOnly, activeTimeframes, signalByPair]);

  const inspectedSignal = selectedPair
    ? signalByPair.get(`${selectedPair.symbol}::${selectedPair.timeframe}`) || null
    : null;
  const inspectedSummary = selectedPair
    ? summaryByPair.get(`${selectedPair.symbol}::${selectedPair.timeframe}`) || null
    : null;

  const isBusy = isSyncingManual || candleSyncStatus.isSyncing;
  const signalModeLabel =
    (settings.altCandleMode || 'exhaustion') === 'exhaustion' ? 'Prev Bar' : 'Alternate';

  const activeThresholdRange = useMemo(() => {
    const vals = candleSignals
      .filter((s) => enabledTimeframes.includes(s.timeframe) && s.thresholdUsed >= 2)
      .map((s) => s.thresholdUsed);
    if (vals.length === 0) return null;
    return { min: Math.min(...vals), max: Math.max(...vals) };
  }, [candleSignals, enabledTimeframes]);

  const thresholdSummaryLabel = settings.altCandleMinStreak
    ? `Override ${settings.altCandleMinStreak}`
    : activeThresholdRange
      ? activeThresholdRange.min === activeThresholdRange.max
        ? `Data Max ${activeThresholdRange.max}`
        : `Data Max ${activeThresholdRange.min}–${activeThresholdRange.max}`
      : 'Data Backtest Max';

  return (
    <div className="space-y-3 font-mono text-[11px]">
      {/* Header Control Bar */}
      <div className="bg-[#111114] border border-[#27272a] rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 text-[#e4e4e7] font-bold text-[12px]">
            <CandlestickChart size={15} className="text-[#00ff9c] shrink-0" />
            <span>Alternating Candle Sequence</span>
          </div>
          <span className="text-[#71717a] tabular-nums">
            {signalModeLabel} · {thresholdSummaryLabel} · Prev DOJI{' '}
            {settings.altCandlePreviousDojiAction === 'fallback_non_doji' ? 'Non-DOJI' : 'Skip'} · Window{' '}
            {settings.altCandleOpenWindowSec || 12}s · Synced{' '}
            <strong className="text-[#e4e4e7]">
              {candleSyncStatus.syncedPairs}/{candleSyncStatus.totalPairs}
            </strong>
            {candleSyncStatus.isSyncing && candleSyncStatus.pendingPairs > 0 ? (
              <> · Queue {candleSyncStatus.pendingPairs}</>
            ) : candleSyncStatus.lastRunAt ? (
              <> · Delta {candleSyncStatus.deltaRequestsSent} / Cached {candleSyncStatus.skippedUpToDatePairs}</>
            ) : null}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {candleSyncStatus.lastError && (
            <span className="text-[#ff4b4b] max-w-[220px] truncate" title={candleSyncStatus.lastError}>
              {candleSyncStatus.lastError}
            </span>
          )}
          <button
            type="button"
            onClick={handleManualSync}
            disabled={isBusy}
            className={`px-2.5 py-1 rounded border text-[11px] font-bold uppercase flex items-center gap-1.5 transition-colors cursor-pointer ${
              isBusy
                ? 'border-[#27272a] bg-white/5 text-[#71717a] cursor-not-allowed'
                : 'border-[#00ff9c]/40 bg-[#00ff9c]/10 text-[#00ff9c] hover:bg-[#00ff9c]/20'
            }`}
          >
            <RefreshCw size={11} className={isBusy ? 'animate-spin' : ''} />
            <span>{isBusy ? 'Syncing...' : 'Delta Sync'}</span>
          </button>
        </div>
      </div>

      {/* Filter & Timeframe Bar */}
      <div className="bg-[#111114] border border-[#27272a] rounded-lg px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setTfFilter('ALL')}
            className={`px-2 py-1 rounded border text-[10px] font-bold uppercase transition-colors cursor-pointer ${
              tfFilter === 'ALL'
                ? 'bg-[#27272a] border-[#3f3f46] text-[#00ff9c]'
                : 'border-transparent text-[#a1a1aa] hover:text-[#e4e4e7]'
            }`}
          >
            All TF
          </button>
          {CANDLE_TIMEFRAMES.map((tf) => {
            const enabled = enabledTimeframes.includes(tf.id);
            const active = tfFilter === tf.id;
            return (
              <button
                key={tf.id}
                type="button"
                disabled={!enabled}
                onClick={() => setTfFilter(tf.id)}
                className={`px-2 py-1 rounded border text-[10px] font-bold uppercase transition-colors ${
                  !enabled
                    ? 'border-transparent text-[#3f3f46] cursor-not-allowed'
                    : active
                      ? 'bg-[#27272a] border-[#3f3f46] text-[#00ff9c] cursor-pointer'
                      : 'border-transparent text-[#a1a1aa] hover:text-[#e4e4e7] cursor-pointer'
                }`}
              >
                {tf.id}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#71717a]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter symbol..."
              className="bg-[#09090b] border border-[#27272a] rounded pl-7 pr-2.5 py-1 text-[11px] text-[#e4e4e7] placeholder-[#52525b] outline-none focus:border-[#00ff9c] w-[140px]"
            />
          </div>
          <button
            type="button"
            onClick={() => setSignalsOnly((p) => !p)}
            className={`px-2.5 py-1 rounded border text-[10px] font-bold uppercase cursor-pointer transition-colors ${
              signalsOnly
                ? 'bg-[#ffb000]/15 border-[#ffb000]/50 text-[#ffb000]'
                : 'bg-[#09090b] border-[#27272a] text-[#a1a1aa] hover:text-[#e4e4e7]'
            }`}
          >
            Signals ({triggeredSignals.length})
          </button>
        </div>
      </div>

      {/* Active Recovery Cycles Strip */}
      {altCandleCycles.length > 0 && (
        <div className="bg-[#111114] border border-[#ffb000]/40 rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] uppercase tracking-wider text-[#ffb000] font-bold">
              Active Recovery & Open-Scheduled Cycles ({altCandleCycles.length})
            </span>
            <button
              type="button"
              onClick={handleResetCycles}
              className="px-2 py-0.5 rounded border border-[#ff4b4b]/40 bg-[#ff4b4b]/10 text-[#ff4b4b] hover:bg-[#ff4b4b]/20 text-[10px] font-bold uppercase cursor-pointer"
            >
              Reset Cycles
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {altCandleCycles.map((c) => (
              <div
                key={c.key}
                className="bg-[#09090b] border border-[#27272a] rounded px-3 py-2 flex items-center justify-between gap-2 tabular-nums"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-bold text-[#e4e4e7]">
                    <span>{c.symbol}</span>
                    <span className="text-[#71717a]">·</span>
                    <span className="text-[#38bdf8]">{c.timeframe}</span>
                    <span className="text-[#71717a]">·</span>
                    <span className={c.attemptsUsed > 0 ? 'text-[#ffb000]' : 'text-[#00ff9c]'}>
                      R{c.attemptsUsed}/{c.maxAttempts}
                    </span>
                  </div>
                  <div className="text-[10px] text-[#a1a1aa] mt-0.5">
                    Loss ${c.cumulativeLoss.toFixed(2)} · Next ${c.nextStake.toFixed(2)} · Open{' '}
                    {formatEpochShort(c.waitingForBoundaryEpoch ?? c.lastTargetOpenEpoch, c.timeframe)}
                  </div>
                </div>
                <span
                  className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded border shrink-0 ${
                    c.status === 'active_trade'
                      ? 'border-[#00ff9c]/40 bg-[#00ff9c]/10 text-[#00ff9c]'
                      : c.status === 'scheduled'
                        ? 'border-[#38bdf8]/40 bg-[#38bdf8]/10 text-[#38bdf8]'
                        : 'border-[#ffb000]/40 bg-[#ffb000]/10 text-[#ffb000]'
                  }`}
                >
                  {c.status === 'active_trade'
                    ? 'LIVE'
                    : c.status === 'scheduled'
                      ? 'WAIT OPEN'
                      : 'NEXT BAR'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Active Triggered Signals Strip */}
      {triggeredSignals.length > 0 && (
        <div className="bg-[#111114] border border-[#27272a] rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-[#a1a1aa]">
            <span>Active Exhaustion Triggers ({triggeredSignals.length})</span>
            <span>Exact next candle-open entry</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {triggeredSignals.slice(0, 9).map((sig) => {
              const isCall = sig.contractType === 'CALL';
              const actionWord = isCall ? 'BUY' : 'SELL';
              return (
                <div
                  key={`${sig.symbol}::${sig.timeframe}`}
                  className="bg-[#09090b] border border-[#27272a] rounded px-3 py-2 flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => setSelectedPair({ symbol: sig.symbol, timeframe: sig.timeframe })}
                    className="text-left min-w-0 flex-1 cursor-pointer hover:opacity-90"
                  >
                    <div className="flex items-center gap-1.5 text-[#e4e4e7] font-bold">
                      <span>{sig.symbol}</span>
                      <span className="text-[#71717a]">·</span>
                      <span className="text-[#38bdf8]">{sig.timeframe}</span>
                      <span className="text-[#71717a]">·</span>
                      <span className="text-[#ffb000] tabular-nums">
                        {sig.currentStreak}/{sig.thresholdUsed >= 2 ? sig.thresholdUsed : sig.maxHistoricalStreak || '—'}
                      </span>
                      <span className="text-[#71717a] text-[10px] font-normal">
                        Open {formatEpochShort(sig.targetCandleOpenEpoch, sig.timeframe)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 mt-1">
                      {sig.recentCandles.slice(-8).map((c, idx) => (
                        <span
                          key={idx}
                          className={`w-3.5 h-3.5 rounded-sm text-[9px] font-bold flex items-center justify-center ${
                            c.polarity === 'BULL'
                              ? 'bg-[#00ff9c]/20 text-[#00ff9c]'
                              : c.polarity === 'BEAR'
                                ? 'bg-[#ff4b4b]/20 text-[#ff4b4b]'
                                : 'bg-white/10 text-[#a1a1aa]'
                          }`}
                        >
                          {c.polarity === 'BULL' ? 'B' : c.polarity === 'BEAR' ? 'S' : 'D'}
                        </span>
                      ))}
                    </div>
                  </button>

                  {sig.dojiBlocked ? (
                    <span className="px-2 py-1 rounded border border-[#27272a] text-[#a1a1aa] text-[10px] font-bold shrink-0">
                      DOJI SKIP
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleManualTrade(sig)}
                      disabled={!settings.apiToken}
                      title={settings.apiToken ? `Manual ${actionWord} (${sig.contractType}) on ${sig.timeframe}` : 'Sign in to trade'}
                      className={`px-2 py-1 rounded border text-[10px] font-bold flex items-center gap-1 shrink-0 transition-colors ${
                        !settings.apiToken
                          ? 'border-[#27272a] text-[#52525b] cursor-not-allowed'
                          : isCall
                            ? 'border-[#00ff9c]/40 bg-[#00ff9c]/10 text-[#00ff9c] hover:bg-[#00ff9c]/20 cursor-pointer'
                            : 'border-[#ff4b4b]/40 bg-[#ff4b4b]/10 text-[#ff4b4b] hover:bg-[#ff4b4b]/20 cursor-pointer'
                      }`}
                    >
                      {isCall ? <ArrowUpRight size={11} /> : <ArrowDownRight size={11} />}
                      <span>{actionWord}</span>
                      <Play size={9} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Main Matrix Table (Markets x Timeframes) */}
      <div className="bg-[#111114] border border-[#27272a] rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#27272a] text-[10px] uppercase tracking-wider text-[#71717a] bg-[#09090b]">
                <th className="py-2 px-3 font-semibold sticky left-0 bg-[#09090b] z-10">Market</th>
                {activeTimeframes.map((tf) => (
                  <th key={tf.id} className="py-2 px-2.5 text-center font-semibold">
                    {tf.id} <span className="text-[#52525b] font-normal">Cur/Thr</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#27272a]/70">
              {filteredMarkets.length === 0 ? (
                <tr>
                  <td
                    colSpan={1 + activeTimeframes.length}
                    className="py-8 text-center text-[#71717a]"
                  >
                    No markets match current filter.
                  </td>
                </tr>
              ) : (
                filteredMarkets.map((market) => (
                  <tr key={market.symbol} className="hover:bg-white/[0.02]">
                    <td className="py-1.5 px-3 sticky left-0 bg-[#111114] z-10 whitespace-nowrap">
                      <div className="font-bold text-[#e4e4e7]">{market.shortName}</div>
                      <div className="text-[9px] text-[#71717a]">{market.symbol}</div>
                    </td>
                    {activeTimeframes.map((tf) => {
                      const key = `${market.symbol}::${tf.id}`;
                      const sig = signalByPair.get(key);
                      const sum = summaryByPair.get(key);
                      const isSelectedCell =
                        selectedPair?.symbol === market.symbol &&
                        selectedPair?.timeframe === tf.id;

                      if (!sum || sum.total_candles === 0) {
                        return (
                          <td key={tf.id} className="py-1.5 px-2 text-center text-[#52525b] tabular-nums">
                            —
                          </td>
                        );
                      }

                      const cur = sum.current_alternating_streak;
                      const max = sum.max_alternating_streak;
                      const rawThresh = sig?.thresholdUsed && sig.thresholdUsed >= 2 ? sig.thresholdUsed : max;
                      const threshDisplay = rawThresh >= 2 ? String(rawThresh) : '—';
                      const isTriggered = Boolean(sig?.triggered);
                      const isDojiBlocked = Boolean(sig?.dojiBlocked && sig?.isThresholdReached);
                      const isAtHistMax = Boolean(sig?.isAtOrAboveHistoricalMax);
                      const polarity = sum.last_effective_polarity;

                      return (
                        <td key={tf.id} className="py-1 px-1.5 text-center tabular-nums">
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedPair({ symbol: market.symbol, timeframe: tf.id })
                            }
                            className={`w-full px-2 py-1 rounded border transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                              isSelectedCell
                                ? 'border-[#38bdf8] bg-[#38bdf8]/15'
                                : isTriggered
                                  ? 'border-[#00ff9c]/60 bg-[#00ff9c]/10 text-[#00ff9c]'
                                  : isDojiBlocked
                                    ? 'border-[#ffb000]/50 bg-[#ffb000]/10 text-[#ffb000]'
                                    : isAtHistMax
                                      ? 'border-[#ff4b4b]/50 bg-[#ff4b4b]/10 text-[#ff4b4b]'
                                      : 'border-[#27272a]/80 bg-[#09090b] text-[#e4e4e7] hover:border-[#3f3f46]'
                            }`}
                            title={sig?.reason || `${cur}/${threshDisplay} alternating (hist max ${max})`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                polarity === 'BULL'
                                  ? 'bg-[#00ff9c]'
                                  : polarity === 'BEAR'
                                    ? 'bg-[#ff4b4b]'
                                    : 'bg-[#52525b]'
                              }`}
                            />
                            <span className="font-bold">{cur}</span>
                            <span className="text-[#52525b]">/</span>
                            <span className="text-[#a1a1aa]">{threshDisplay}</span>
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Selected (Market, Timeframe) Closed Candle Sequence Inspector */}
      {selectedPair && (
        <div className="bg-[#111114] border border-[#27272a] rounded-lg p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#27272a] pb-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-[12px] text-[#e4e4e7]">
                {selectedPair.symbol} · {selectedPair.timeframe} Closed Candle Sequence
              </span>
              {inspectedSummary && (
                <span className="text-[#a1a1aa] tabular-nums">
                  Current <strong className="text-[#00ff9c]">{inspectedSummary.current_alternating_streak}</strong>
                  {' / '}Thr{' '}
                  <strong className="text-[#e4e4e7]">
                    {inspectedSignal?.thresholdUsed && inspectedSignal.thresholdUsed >= 2
                      ? inspectedSignal.thresholdUsed
                      : inspectedSummary.max_alternating_streak || '—'}
                  </strong>
                  {' · '}Hist Max <strong className="text-[#ffb000]">{inspectedSummary.max_alternating_streak}</strong>
                  {' · '}Bars <strong className="text-[#e4e4e7]">{inspectedSummary.total_candles.toLocaleString()}</strong>
                  {inspectedSummary.earliest_synced_epoch && (
                    <> ({formatEpochShort(inspectedSummary.earliest_synced_epoch, selectedPair.timeframe)}→)</>
                  )}
                  {' · '}Broken {inspectedSummary.streak_broken_count}x
                  {' · '}Next Open {formatEpochShort(inspectedSignal?.targetCandleOpenEpoch ?? null, selectedPair.timeframe)}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {inspectedSignal?.dojiBlocked ? (
                <span className="px-2 py-1 rounded border border-[#ffb000]/40 bg-[#ffb000]/10 text-[#ffb000] text-[10px] font-bold uppercase">
                  Prev DOJI · Skip
                </span>
              ) : inspectedSignal?.contractType ? (
                <button
                  type="button"
                  onClick={() => handleManualTrade(inspectedSignal)}
                  disabled={!settings.apiToken}
                  className={`px-2.5 py-1 rounded border text-[10px] font-bold uppercase flex items-center gap-1 cursor-pointer ${
                    !settings.apiToken
                      ? 'border-[#27272a] text-[#52525b] cursor-not-allowed'
                      : inspectedSignal.contractType === 'CALL'
                        ? 'border-[#00ff9c]/40 bg-[#00ff9c]/10 text-[#00ff9c] hover:bg-[#00ff9c]/20'
                        : 'border-[#ff4b4b]/40 bg-[#ff4b4b]/10 text-[#ff4b4b] hover:bg-[#ff4b4b]/20'
                  }`}
                >
                  {inspectedSignal.contractType === 'CALL' ? 'BUY (CALL)' : 'SELL (PUT)'} ({selectedPair.timeframe})
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setSelectedPair(null)}
                className="text-[#71717a] hover:text-[#e4e4e7] p-1 cursor-pointer"
                aria-label="Close candle inspector"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {seriesDetail?.loading ? (
            <div className="py-6 text-center text-[#71717a]">Loading persisted candle history...</div>
          ) : seriesDetail?.error ? (
            <div className="py-4 text-center text-[#ff4b4b]">{seriesDetail.error}</div>
          ) : seriesDetail && seriesDetail.candles.length > 0 ? (
            <>
              {/* Polarity Strip (oldest -> newest) */}
              <div className="space-y-1">
                <div className="text-[10px] uppercase text-[#71717a]">
                  Last {Math.min(40, seriesDetail.candles.length)} Closed Candles (Oldest → Latest)
                </div>
                <div className="flex flex-wrap gap-1">
                  {seriesDetail.candles.slice(-40).map((c) => (
                    <div
                      key={c.open_time}
                      title={`${formatEpochShort(c.open_time, selectedPair.timeframe)} | O: ${c.open} | C: ${c.close} | ${c.polarity}`}
                      className={`w-5 h-5 rounded border text-[9px] font-bold flex items-center justify-center ${
                        c.polarity === 'BULL'
                          ? 'bg-[#00ff9c]/15 border-[#00ff9c]/40 text-[#00ff9c]'
                          : c.polarity === 'BEAR'
                            ? 'bg-[#ff4b4b]/15 border-[#ff4b4b]/40 text-[#ff4b4b]'
                            : 'bg-white/5 border-[#27272a] text-[#a1a1aa]'
                      }`}
                    >
                      {c.polarity === 'BULL' ? 'B' : c.polarity === 'BEAR' ? 'S' : 'D'}
                    </div>
                  ))}
                </div>
              </div>

              {/* Latest OHLC Rows */}
              <div className="overflow-x-auto max-h-[210px] overflow-y-auto border border-[#27272a] rounded bg-[#09090b]">
                <table className="w-full text-left border-collapse tabular-nums">
                  <thead className="sticky top-0 bg-[#111114] border-b border-[#27272a] text-[10px] uppercase text-[#71717a]">
                    <tr>
                      <th className="py-1.5 px-2.5">Open Time</th>
                      <th className="py-1.5 px-2.5 text-right">Open</th>
                      <th className="py-1.5 px-2.5 text-right">Close</th>
                      <th className="py-1.5 px-2.5 text-right">Delta</th>
                      <th className="py-1.5 px-2.5 text-right">Polarity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#27272a]/60">
                    {[...seriesDetail.candles].reverse().slice(0, 20).map((c) => {
                      const diff = c.close - c.open;
                      return (
                        <tr key={c.open_time} className="hover:bg-white/[0.02]">
                          <td className="py-1 px-2.5 text-[#a1a1aa]">
                            {formatEpochShort(c.open_time, selectedPair.timeframe)}
                          </td>
                          <td className="py-1 px-2.5 text-right text-[#e4e4e7]">{c.open}</td>
                          <td className="py-1 px-2.5 text-right text-[#e4e4e7]">{c.close}</td>
                          <td
                            className={`py-1 px-2.5 text-right ${
                              diff > 0
                                ? 'text-[#00ff9c]'
                                : diff < 0
                                  ? 'text-[#ff4b4b]'
                                  : 'text-[#71717a]'
                            }`}
                          >
                            {diff > 0 ? '+' : ''}
                            {diff.toFixed(4)}
                          </td>
                          <td
                            className={`py-1 px-2.5 text-right font-bold ${
                              c.polarity === 'BULL'
                                ? 'text-[#00ff9c]'
                                : c.polarity === 'BEAR'
                                  ? 'text-[#ff4b4b]'
                                  : 'text-[#a1a1aa]'
                            }`}
                          >
                            {c.polarity}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="py-4 text-center text-[#71717a]">
              No closed candles persisted yet for this pair.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
