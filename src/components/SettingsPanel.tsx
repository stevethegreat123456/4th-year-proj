import React, { useMemo, useState, useEffect } from 'react';
import { Settings as SettingsIcon, X, Hash, Binary, CircleDot, CandlestickChart } from 'lucide-react';
import {
  ALL_CANDLE_TIMEFRAMES,
  CANDLE_TIMEFRAMES,
  CandleDojiMode,
  CandlePreviousDojiAction,
  CandleRecoveryDirection,
  CandleRecoverySizing,
  CandleSignalMode,
  CandleTimeframe,
  useStore,
  StrategyType,
  EvenOddMode,
} from '../store/useStore';

export function SettingsPanel() {
  const [isOpen, setIsOpen] = useState(false);
  const settings = useStore(state => state.settings);
  const candleSummaries = useStore(state => state.candleSummaries);
  const setSettings = useStore(state => state.setSettings);
  const setCandleSyncPayload = useStore(state => state.setCandleSyncPayload);

  const dataRangeByTf = useMemo(() => {
    const map: Partial<Record<CandleTimeframe, { min: number; max: number }>> = {};
    for (const s of candleSummaries) {
      if (s.max_alternating_streak < 2) continue;
      const cur = map[s.timeframe];
      if (!cur) {
        map[s.timeframe] = { min: s.max_alternating_streak, max: s.max_alternating_streak };
      } else {
        if (s.max_alternating_streak < cur.min) cur.min = s.max_alternating_streak;
        if (s.max_alternating_streak > cur.max) cur.max = s.max_alternating_streak;
      }
    }
    return map;
  }, [candleSummaries]);

  const normalizeStrategy = (s?: string): StrategyType =>
    s === 'ALT_CANDLE'
      ? 'ALT_CANDLE'
      : s === 'DCIRCLES_EVEN_ODD'
        ? 'DCIRCLES_EVEN_ODD'
        : s === 'EVEN_ODD' || s === 'RISE_FALL'
          ? 'EVEN_ODD'
          : 'DIGIT_OVER';

  const [selectedStrategy, setSelectedStrategy] = useState<StrategyType>(() => normalizeStrategy(settings.strategy));
  const [evenOddMode, setEvenOddMode] = useState<EvenOddMode>(settings.evenOddMode || 'reversal');
  const [autoRotateTop3Over1, setAutoRotateTop3Over1] = useState<boolean>(
    Boolean(settings.autoRotateTop3Over1)
  );
  const [altCandleTimeframes, setAltCandleTimeframes] = useState<CandleTimeframe[]>(
    Array.isArray(settings.altCandleTimeframes) && settings.altCandleTimeframes.length > 0
      ? settings.altCandleTimeframes
      : [...ALL_CANDLE_TIMEFRAMES]
  );
  const [altCandleDojiMode, setAltCandleDojiMode] = useState<CandleDojiMode>(
    settings.altCandleDojiMode || 'reset'
  );
  const [altCandlePreviousDojiAction, setAltCandlePreviousDojiAction] =
    useState<CandlePreviousDojiAction>(settings.altCandlePreviousDojiAction || 'skip');
  const [altCandleMode, setAltCandleMode] = useState<CandleSignalMode>(
    settings.altCandleMode || 'exhaustion'
  );
  const [altCandleTriggerOnHistMax, setAltCandleTriggerOnHistMax] = useState<boolean>(
    settings.altCandleTriggerOnHistMax !== undefined ? Boolean(settings.altCandleTriggerOnHistMax) : false
  );
  const [altCandleTimeframeThresholds, setAltCandleTimeframeThresholds] = useState<
    Partial<Record<CandleTimeframe, number>>
  >(settings.altCandleTimeframeThresholds || {});
  const [altCandleRecoveryEnabled, setAltCandleRecoveryEnabled] = useState<boolean>(
    settings.altCandleRecoveryEnabled !== undefined ? Boolean(settings.altCandleRecoveryEnabled) : true
  );
  const [altCandleRecoverySizing, setAltCandleRecoverySizing] = useState<CandleRecoverySizing>(
    settings.altCandleRecoverySizing || 'multiplier'
  );
  const [altCandleRecoveryDirection, setAltCandleRecoveryDirection] =
    useState<CandleRecoveryDirection>(
      settings.altCandleRecoveryDirection || 'follow_previous_closed'
    );

  useEffect(() => {
    if (isOpen) {
      setSelectedStrategy(normalizeStrategy(settings.strategy));
      setEvenOddMode(settings.evenOddMode || 'reversal');
      setAutoRotateTop3Over1(Boolean(settings.autoRotateTop3Over1));
      setAltCandleTimeframes(
        Array.isArray(settings.altCandleTimeframes) && settings.altCandleTimeframes.length > 0
          ? settings.altCandleTimeframes
          : [...ALL_CANDLE_TIMEFRAMES]
      );
      setAltCandleDojiMode(settings.altCandleDojiMode || 'reset');
      setAltCandlePreviousDojiAction(settings.altCandlePreviousDojiAction || 'skip');
      setAltCandleMode(settings.altCandleMode || 'exhaustion');
      setAltCandleTriggerOnHistMax(
        settings.altCandleTriggerOnHistMax !== undefined ? Boolean(settings.altCandleTriggerOnHistMax) : false
      );
      setAltCandleTimeframeThresholds(settings.altCandleTimeframeThresholds || {});
      setAltCandleRecoveryEnabled(
        settings.altCandleRecoveryEnabled !== undefined ? Boolean(settings.altCandleRecoveryEnabled) : true
      );
      setAltCandleRecoverySizing(settings.altCandleRecoverySizing || 'multiplier');
      setAltCandleRecoveryDirection(
        settings.altCandleRecoveryDirection || 'follow_previous_closed'
      );
    }
  }, [isOpen, settings]);

  const toggleTimeframe = (tf: CandleTimeframe) => {
    setAltCandleTimeframes((prev) => {
      if (prev.includes(tf)) {
        if (prev.length <= 1) return prev;
        return prev.filter((item) => item !== tf);
      }
      return ALL_CANDLE_TIMEFRAMES.filter((item) => item === tf || prev.includes(item));
    });
  };

  const updateTimeframeThreshold = (tf: CandleTimeframe, rawValue: string) => {
    setAltCandleTimeframeThresholds((prev) => {
      const next = { ...prev };
      const trimmed = rawValue.trim();
      if (!trimmed) {
        delete next[tf];
        return next;
      }
      const n = Number(trimmed);
      if (Number.isFinite(n)) {
        next[tf] = Math.max(2, Math.min(50, Math.round(n)));
      }
      return next;
    });
  };

  const handleSave = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);

    const rawMinStreak = String(fd.get('altCandleMinStreak') ?? '').trim();
    const parsedMinStreak: number | null =
      rawMinStreak === ''
        ? null
        : Math.max(2, Math.min(50, Math.round(Number(rawMinStreak) || 2)));
    const parsedLookback = Math.max(
      30,
      Math.min(110000, Number(fd.get('altCandleInitialLookback')) || settings.altCandleInitialLookback || 110000)
    );
    const parsedOpenWindowSec = Math.max(
      3,
      Math.min(45, Number(fd.get('altCandleOpenWindowSec')) || settings.altCandleOpenWindowSec || 12)
    );
    const parsedRecoveryMultiplier = Math.max(
      1.05,
      Math.min(10, Number(fd.get('altCandleRecoveryMultiplier')) || settings.altCandleRecoveryMultiplier || 2.1)
    );
    const parsedFixedRecoveryStake = Math.max(
      0.35,
      Number(fd.get('altCandleFixedRecoveryStake')) || settings.altCandleFixedRecoveryStake || 1
    );
    const rawMaxAttempts = fd.get('altCandleMaxRecoveryAttempts');
    const parsedMaxRecoveryAttempts = Math.max(
      0,
      Math.min(
        10,
        rawMaxAttempts !== null && rawMaxAttempts !== ''
          ? Math.round(Number(rawMaxAttempts))
          : settings.altCandleMaxRecoveryAttempts ?? 3
      )
    );

    const cleanedThresholds: Partial<Record<CandleTimeframe, number>> = {};
    for (const tf of ALL_CANDLE_TIMEFRAMES) {
      const val = altCandleTimeframeThresholds[tf];
      if (val !== undefined && Number.isFinite(Number(val))) {
        cleanedThresholds[tf] = Math.max(2, Math.min(50, Math.round(Number(val))));
      }
    }

    const newSettings = {
      apiToken: settings.apiToken || '',
      appId: settings.appId || '1089',
      authMethod: settings.authMethod,
      activeAccountId: settings.activeAccountId,
      accountCurrency: settings.accountCurrency,
      globalStake: Number(fd.get('globalStake')) || 1,
      targetStreak: Number(fd.get('targetStreak')) || settings.targetStreak || 3,
      takeProfit: Number(fd.get('takeProfit')) || 10,
      stopLoss: Number(fd.get('stopLoss')) || 20,
      useSchedule: fd.get('useSchedule') === 'on',
      startTime: (fd.get('startTime') as string) || '08:00',
      stopTime: (fd.get('stopTime') as string) || '17:00',
      strategy: selectedStrategy,
      evenOddMode: evenOddMode,
      autoRotateTop3Over1: selectedStrategy === 'DIGIT_OVER' ? autoRotateTop3Over1 : false,
      altCandleTimeframes,
      altCandleMinStreak: parsedMinStreak,
      altCandleTimeframeThresholds: cleanedThresholds,
      altCandleInitialLookback: parsedLookback,
      altCandleDojiMode,
      altCandlePreviousDojiAction,
      altCandleMode,
      altCandleTriggerOnHistMax,
      altCandleOpenWindowSec: parsedOpenWindowSec,
      altCandleRecoveryEnabled,
      altCandleRecoverySizing,
      altCandleRecoveryMultiplier: parsedRecoveryMultiplier,
      altCandleFixedRecoveryStake: parsedFixedRecoveryStake,
      altCandleMaxRecoveryAttempts: parsedMaxRecoveryAttempts,
      altCandleRecoveryDirection,
      selectedMarkets: settings.selectedMarkets,
      subscribedMarkets: settings.subscribedMarkets
    };

    setSettings(newSettings);
    window.dispatchEvent(new CustomEvent('bot_settings_changed', { detail: newSettings }));
    fetch('/api/candles/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabledTimeframes: altCandleTimeframes,
        minStreakThreshold: parsedMinStreak,
        timeframeThresholds: cleanedThresholds,
        initialLookback: parsedLookback,
        dojiMode: altCandleDojiMode,
        previousDojiAction: altCandlePreviousDojiAction,
        signalMode: altCandleMode,
        triggerOnHistoricalMax: altCandleTriggerOnHistMax,
        openEntryWindowSec: parsedOpenWindowSec,
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const nextPayload = data?.payload?.summaries ? data.payload : data?.summaries ? data : null;
        if (nextPayload) {
          setCandleSyncPayload(nextPayload);
        }
      })
      .catch(() => {});
    setIsOpen(false);
  };

  return (
    <>
      <button 
        id="settings-open-btn"
        onClick={() => setIsOpen(true)} 
        className="p-2 text-[#a1a1aa] hover:text-[#e4e4e7] transition-colors rounded hover:bg-white/5"
        title="Settings & Strategy"
      >
        <SettingsIcon size={20} />
      </button>

      {isOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
          <div className="bg-[#111114] border border-[#27272a] w-full max-w-2xl p-5 sm:p-6 relative rounded-lg max-h-[95vh] overflow-y-auto shadow-2xl">
            <button 
              onClick={() => setIsOpen(false)} 
              className="absolute top-4 right-4 text-[#a1a1aa] hover:text-[#e4e4e7] p-1"
            >
              <X size={20} />
            </button>
            
            <div className="flex items-center gap-2 mb-4">
              <h2 className="text-[14px] font-bold text-[#00ff9c] uppercase tracking-widest">
                System & Strategy Configuration
              </h2>
            </div>
            
            <form onSubmit={handleSave} className="space-y-5 font-mono text-sm">
              {/* Strategy Selector */}
              <div className="space-y-2">
                <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-widest flex items-center gap-1.5">
                  <Binary size={12} className="text-[#00ff9c]" />
                  Trading Strategy
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedStrategy('EVEN_ODD')}
                    className={`p-3 rounded border text-left transition-all cursor-pointer ${
                      selectedStrategy === 'EVEN_ODD'
                        ? 'bg-[#38bdf8]/10 border-[#38bdf8] text-[#38bdf8]'
                        : 'bg-black/30 border-[#27272a] text-[#a1a1aa] hover:border-[#3f3f46]'
                    }`}
                  >
                    <div className="flex items-center justify-between font-bold text-[12px]">
                      <span>Even / Odd (Streak)</span>
                      <Binary size={13} />
                    </div>
                    <p className="text-[10px] text-[#71717a] mt-1">
                      Monitors consecutive Even or Odd digits and executes 1-tick DIGITEVEN / DIGITODD contracts.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedStrategy('DCIRCLES_EVEN_ODD')}
                    className={`p-3 rounded border text-left transition-all cursor-pointer ${
                      selectedStrategy === 'DCIRCLES_EVEN_ODD'
                        ? 'bg-[#00ff9c]/10 border-[#00ff9c] text-[#00ff9c]'
                        : 'bg-black/30 border-[#27272a] text-[#a1a1aa] hover:border-[#3f3f46]'
                    }`}
                  >
                    <div className="flex items-center justify-between font-bold text-[12px]">
                      <span>D-Circles Even / Odd</span>
                      <CircleDot size={13} />
                    </div>
                    <p className="text-[10px] text-[#71717a] mt-1">
                      If 5K Most &amp; Least digits are both Even (or both Odd), triggers on those two digits.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedStrategy('DIGIT_OVER')}
                    className={`p-3 rounded border text-left transition-all cursor-pointer ${
                      selectedStrategy === 'DIGIT_OVER'
                        ? 'bg-[#ffb000]/10 border-[#ffb000] text-[#ffb000]'
                        : 'bg-black/30 border-[#27272a] text-[#a1a1aa] hover:border-[#3f3f46]'
                    }`}
                  >
                    <div className="flex items-center justify-between font-bold text-[12px]">
                      <span>Digit Over 1</span>
                      <Hash size={13} />
                    </div>
                    <p className="text-[10px] text-[#71717a] mt-1">
                      Scans for consecutive 0/1 streaks and executes Over 1 high-probability trade.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedStrategy('ALT_CANDLE')}
                    className={`p-3 rounded border text-left transition-all cursor-pointer ${
                      selectedStrategy === 'ALT_CANDLE'
                        ? 'bg-[#a855f7]/10 border-[#a855f7] text-[#c084fc]'
                        : 'bg-black/30 border-[#27272a] text-[#a1a1aa] hover:border-[#3f3f46]'
                    }`}
                  >
                    <div className="flex items-center justify-between font-bold text-[12px]">
                      <span>Alt Candle Sequence</span>
                      <CandlestickChart size={13} />
                    </div>
                    <p className="text-[10px] text-[#71717a] mt-1">
                      Tracks multi-timeframe (5m–1d) alternating Bull/Bear OHLC exhaustion &amp; executes CALL/PUT.
                    </p>
                  </button>
                </div>
              </div>

              {/* Streak & Strategy Parameters */}
              <div className="p-3.5 bg-black/40 border border-[#27272a] rounded space-y-3">
                {selectedStrategy === 'ALT_CANDLE' ? (
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-widest block">
                        Enabled Timeframes (Incremental OHLC Sync)
                      </label>
                      <div className="grid grid-cols-6 gap-1.5">
                        {CANDLE_TIMEFRAMES.map((tf) => {
                          const active = altCandleTimeframes.includes(tf.id);
                          return (
                            <button
                              key={tf.id}
                              type="button"
                              onClick={() => toggleTimeframe(tf.id)}
                              className={`py-1.5 rounded border text-[11px] font-bold cursor-pointer transition-colors ${
                                active
                                  ? 'bg-[#00ff9c]/15 border-[#00ff9c] text-[#00ff9c]'
                                  : 'bg-[#18181b] border-[#27272a] text-[#71717a] hover:text-[#e4e4e7]'
                              }`}
                            >
                              {tf.id}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5">
                      <div className="flex flex-col gap-1">
                        <label
                          className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider"
                          title="Leave blank to use each pair's backtested historical max alternating streak from the data"
                        >
                          Threshold Override
                        </label>
                        <input
                          type="number"
                          name="altCandleMinStreak"
                          defaultValue={settings.altCandleMinStreak ?? ''}
                          placeholder="Auto (Data)"
                          min={2}
                          max={50}
                          className="w-full bg-[#18181b] border border-[#27272a] text-[#00ff9c] placeholder-[#71717a] px-2.5 py-1.5 outline-none text-right font-mono text-[12px] rounded focus:border-[#00ff9c]"
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider">
                          Open Window (s)
                        </label>
                        <input
                          type="number"
                          name="altCandleOpenWindowSec"
                          defaultValue={settings.altCandleOpenWindowSec || 12}
                          min={3}
                          max={45}
                          className="w-full bg-[#18181b] border border-[#27272a] text-[#00ff9c] px-2.5 py-1.5 outline-none text-right font-mono text-[12px] rounded focus:border-[#00ff9c]"
                          required
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label
                          className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider"
                          title="Up to 110,000 bars (Deriv max 1 year across 5m–1d)"
                        >
                          Lookback (Max 1yr)
                        </label>
                        <input
                          type="number"
                          name="altCandleInitialLookback"
                          defaultValue={settings.altCandleInitialLookback || 110000}
                          min={30}
                          max={110000}
                          className="w-full bg-[#18181b] border border-[#27272a] text-[#00ff9c] px-2.5 py-1.5 outline-none text-right font-mono text-[12px] rounded focus:border-[#00ff9c]"
                          required
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider block">
                        Per-Timeframe Override (blank = Data Backtest Max per pair)
                      </label>
                      <div className="grid grid-cols-6 gap-1.5">
                        {CANDLE_TIMEFRAMES.map((tf) => {
                          const enabled = altCandleTimeframes.includes(tf.id);
                          const val = altCandleTimeframeThresholds[tf.id];
                          const range = dataRangeByTf[tf.id];
                          const autoPlaceholder = settings.altCandleMinStreak
                            ? String(settings.altCandleMinStreak)
                            : range
                              ? range.min === range.max
                                ? String(range.max)
                                : `${range.min}-${range.max}`
                              : 'Data';
                          return (
                            <div key={tf.id} className="space-y-0.5">
                              <span className="text-[9px] text-[#71717a] block text-center">
                                {tf.id}
                              </span>
                              <input
                                type="number"
                                min={2}
                                max={50}
                                disabled={!enabled}
                                placeholder={autoPlaceholder}
                                title={
                                  range
                                    ? `${tf.id} backtest max in data: ${range.min}–${range.max} (leave blank to use exact per-market data)`
                                    : `Leave blank to use backtest max from data`
                                }
                                value={val !== undefined ? val : ''}
                                onChange={(e) => updateTimeframeThreshold(tf.id, e.target.value)}
                                className={`w-full px-1.5 py-1 rounded border text-center font-mono text-[11px] outline-none placeholder-[#71717a] ${
                                  !enabled
                                    ? 'bg-[#09090b] border-[#27272a]/50 text-[#52525b] cursor-not-allowed'
                                    : 'bg-[#18181b] border-[#27272a] text-[#00ff9c] focus:border-[#00ff9c]'
                                }`}
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                      <div className="space-y-1">
                        <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider block">
                          Direction Rule
                        </label>
                        <div className="grid grid-cols-2 gap-1">
                          <button
                            type="button"
                            onClick={() => setAltCandleMode('exhaustion')}
                            title="Follow immediately preceding closed candle (Bull->BUY, Bear->SELL)"
                            className={`px-1.5 py-1.5 rounded border text-[10px] font-bold cursor-pointer ${
                              altCandleMode === 'exhaustion'
                                ? 'bg-[#00ff9c]/15 border-[#00ff9c] text-[#00ff9c]'
                                : 'bg-[#18181b] border-[#27272a] text-[#a1a1aa]'
                            }`}
                          >
                            Prev Bar
                          </button>
                          <button
                            type="button"
                            onClick={() => setAltCandleMode('continuation')}
                            title="Counter previous candle polarity"
                            className={`px-1.5 py-1.5 rounded border text-[10px] font-bold cursor-pointer ${
                              altCandleMode === 'continuation'
                                ? 'bg-[#38bdf8]/15 border-[#38bdf8] text-[#38bdf8]'
                                : 'bg-[#18181b] border-[#27272a] text-[#a1a1aa]'
                            }`}
                          >
                            Alternate
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider block">
                          Streak DOJI
                        </label>
                        <div className="grid grid-cols-2 gap-1">
                          <button
                            type="button"
                            onClick={() => setAltCandleDojiMode('reset')}
                            className={`px-1.5 py-1.5 rounded border text-[10px] font-bold cursor-pointer ${
                              altCandleDojiMode === 'reset'
                                ? 'bg-[#ffb000]/15 border-[#ffb000] text-[#ffb000]'
                                : 'bg-[#18181b] border-[#27272a] text-[#a1a1aa]'
                            }`}
                          >
                            Reset
                          </button>
                          <button
                            type="button"
                            onClick={() => setAltCandleDojiMode('skip')}
                            className={`px-1.5 py-1.5 rounded border text-[10px] font-bold cursor-pointer ${
                              altCandleDojiMode === 'skip'
                                ? 'bg-[#38bdf8]/15 border-[#38bdf8] text-[#38bdf8]'
                                : 'bg-[#18181b] border-[#27272a] text-[#a1a1aa]'
                            }`}
                          >
                            Skip
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider block">
                          If Prev Bar DOJI
                        </label>
                        <div className="grid grid-cols-2 gap-1">
                          <button
                            type="button"
                            onClick={() => setAltCandlePreviousDojiAction('skip')}
                            className={`px-1.5 py-1.5 rounded border text-[10px] font-bold cursor-pointer ${
                              altCandlePreviousDojiAction === 'skip'
                                ? 'bg-[#ff4b4b]/15 border-[#ff4b4b] text-[#ff4b4b]'
                                : 'bg-[#18181b] border-[#27272a] text-[#a1a1aa]'
                            }`}
                          >
                            Skip Entry
                          </button>
                          <button
                            type="button"
                            onClick={() => setAltCandlePreviousDojiAction('fallback_non_doji')}
                            className={`px-1.5 py-1.5 rounded border text-[10px] font-bold cursor-pointer ${
                              altCandlePreviousDojiAction === 'fallback_non_doji'
                                ? 'bg-[#38bdf8]/15 border-[#38bdf8] text-[#38bdf8]'
                                : 'bg-[#18181b] border-[#27272a] text-[#a1a1aa]'
                            }`}
                          >
                            Non-DOJI
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-[#27272a]/70 flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        id="altCandleTriggerOnHistMax"
                        checked={altCandleTriggerOnHistMax}
                        onChange={(e) => setAltCandleTriggerOnHistMax(e.target.checked)}
                        className="accent-[#00ff9c] mt-0.5 cursor-pointer"
                      />
                      <label htmlFor="altCandleTriggerOnHistMax" className="cursor-pointer space-y-0.5">
                        <span className="text-[11px] font-bold text-[#e4e4e7] block">
                          Also Trigger Near Historical Max Alternating Streak
                        </span>
                        <span className="text-[10px] text-[#71717a] block">
                          Leave unchecked to trigger strictly when streak reaches each market &amp; timeframe&apos;s backtest exhaustion threshold.
                        </span>
                      </label>
                    </div>

                    {/* Loss Recovery Configuration */}
                    <div className="pt-2.5 border-t border-[#27272a] space-y-2.5">
                      <div className="flex items-center justify-between">
                        <label htmlFor="altCandleRecoveryEnabled" className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            id="altCandleRecoveryEnabled"
                            checked={altCandleRecoveryEnabled}
                            onChange={(e) => setAltCandleRecoveryEnabled(e.target.checked)}
                            className="accent-[#00ff9c] cursor-pointer"
                          />
                          <span className="text-[11px] font-bold uppercase tracking-wider text-[#e4e4e7]">
                            Follow-Up Loss Recovery (Next Candle Open)
                          </span>
                        </label>
                        <span className="text-[10px] text-[#71717a]">Resets on Win</span>
                      </div>

                      <div className={`space-y-2.5 ${!altCandleRecoveryEnabled ? 'opacity-45 pointer-events-none' : ''}`}>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div className="space-y-1">
                            <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider block">
                              Recovery Stake Sizing
                            </label>
                            <div className="grid grid-cols-3 gap-1">
                              <button
                                type="button"
                                onClick={() => setAltCandleRecoverySizing('multiplier')}
                                className={`px-1.5 py-1.5 rounded border text-[10px] font-bold cursor-pointer ${
                                  altCandleRecoverySizing === 'multiplier'
                                    ? 'bg-[#ffb000]/15 border-[#ffb000] text-[#ffb000]'
                                    : 'bg-[#18181b] border-[#27272a] text-[#a1a1aa]'
                                }`}
                              >
                                Multiplier
                              </button>
                              <button
                                type="button"
                                onClick={() => setAltCandleRecoverySizing('fixed')}
                                className={`px-1.5 py-1.5 rounded border text-[10px] font-bold cursor-pointer ${
                                  altCandleRecoverySizing === 'fixed'
                                    ? 'bg-[#38bdf8]/15 border-[#38bdf8] text-[#38bdf8]'
                                    : 'bg-[#18181b] border-[#27272a] text-[#a1a1aa]'
                                }`}
                              >
                                Fixed $
                              </button>
                              <button
                                type="button"
                                onClick={() => setAltCandleRecoverySizing('payout_recovery')}
                                className={`px-1.5 py-1.5 rounded border text-[10px] font-bold cursor-pointer ${
                                  altCandleRecoverySizing === 'payout_recovery'
                                    ? 'bg-[#00ff9c]/15 border-[#00ff9c] text-[#00ff9c]'
                                    : 'bg-[#18181b] border-[#27272a] text-[#a1a1aa]'
                                }`}
                              >
                                Payout
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1">
                            <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider block">
                              Recovery Direction Rule
                            </label>
                            <div className="grid grid-cols-2 gap-1">
                              <button
                                type="button"
                                onClick={() => setAltCandleRecoveryDirection('follow_previous_closed')}
                                className={`px-1.5 py-1.5 rounded border text-[10px] font-bold cursor-pointer ${
                                  altCandleRecoveryDirection === 'follow_previous_closed'
                                    ? 'bg-[#00ff9c]/15 border-[#00ff9c] text-[#00ff9c]'
                                    : 'bg-[#18181b] border-[#27272a] text-[#a1a1aa]'
                                }`}
                              >
                                Follow Prev Bar
                              </button>
                              <button
                                type="button"
                                onClick={() => setAltCandleRecoveryDirection('same_as_initial')}
                                className={`px-1.5 py-1.5 rounded border text-[10px] font-bold cursor-pointer ${
                                  altCandleRecoveryDirection === 'same_as_initial'
                                    ? 'bg-[#38bdf8]/15 border-[#38bdf8] text-[#38bdf8]'
                                    : 'bg-[#18181b] border-[#27272a] text-[#a1a1aa]'
                                }`}
                              >
                                Same Direction
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2.5">
                          <div className="flex flex-col gap-1">
                            <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider">
                              Multiplier (x)
                            </label>
                            <input
                              type="number"
                              name="altCandleRecoveryMultiplier"
                              defaultValue={settings.altCandleRecoveryMultiplier || 2.1}
                              min={1.05}
                              max={10}
                              step="0.05"
                              className="w-full bg-[#18181b] border border-[#27272a] text-[#ffb000] px-2.5 py-1.5 outline-none text-right font-mono text-[12px] rounded focus:border-[#ffb000]"
                            />
                          </div>
                          <div className="flex flex-col gap-1">
                            <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider">
                              Fixed Stake ($)
                            </label>
                            <input
                              type="number"
                              name="altCandleFixedRecoveryStake"
                              defaultValue={settings.altCandleFixedRecoveryStake || 1}
                              min={0.35}
                              step="0.01"
                              className="w-full bg-[#18181b] border border-[#27272a] text-[#38bdf8] px-2.5 py-1.5 outline-none text-right font-mono text-[12px] rounded focus:border-[#38bdf8]"
                            />
                          </div>
                          <div className="flex flex-col gap-1">
                            <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider">
                              Max Attempts
                            </label>
                            <input
                              type="number"
                              name="altCandleMaxRecoveryAttempts"
                              defaultValue={settings.altCandleMaxRecoveryAttempts ?? 3}
                              min={0}
                              max={10}
                              className="w-full bg-[#18181b] border border-[#27272a] text-[#e4e4e7] px-2.5 py-1.5 outline-none text-right font-mono text-[12px] rounded focus:border-[#00ff9c]"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : selectedStrategy === 'DCIRCLES_EVEN_ODD' ? (
                  <div className="space-y-1.5">
                    <div className="text-[10px] uppercase text-[#00ff9c] font-semibold tracking-widest">
                      5,000-Tick D-Circles Entry Rule
                    </div>
                    <p className="text-[11px] text-[#a1a1aa] leading-relaxed">
                      Analyzes the rolling last 5,000 ticks per market. When both the <strong className="text-[#e4e4e7]">Most</strong> and <strong className="text-[#e4e4e7]">Least</strong> appearing digits are <strong className="text-[#38bdf8]">Even</strong>, it enters <strong className="text-[#38bdf8]">DIGITEVEN</strong> whenever a tick lands on either of those two digits. When both are <strong className="text-[#ffb000]">Odd</strong>, it enters <strong className="text-[#ffb000]">DIGITODD</strong> on those two digits.
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-widest">
                      {selectedStrategy === 'EVEN_ODD'
                        ? 'Target Consecutive Even / Odd Streak'
                        : 'Target Consecutive 0/1 Streak'}
                    </label>
                    <input 
                      type="number" 
                      name="targetStreak"
                      defaultValue={settings.targetStreak}
                      min="1"
                      max="10"
                      className="w-full bg-[#18181b] border border-[#27272a] text-[#00ff9c] px-3 py-2 outline-none text-right font-mono text-[12px] rounded focus:border-[#00ff9c]"
                      required
                    />
                    <span className="text-[9px] text-[#71717a]">
                      {selectedStrategy === 'EVEN_ODD'
                        ? 'Triggers when consecutive Even or Odd digits reach this threshold.'
                        : 'Triggers Over 1 contract when consecutive digits (0 or 1) reaches this threshold.'}
                    </span>

                    {selectedStrategy === 'DIGIT_OVER' && (
                      <div className="pt-2.5 mt-1 border-t border-[#27272a]/70 flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          id="autoRotateTop3Over1"
                          checked={autoRotateTop3Over1}
                          onChange={(e) => setAutoRotateTop3Over1(e.target.checked)}
                          className="accent-[#00ff9c] mt-0.5 cursor-pointer"
                        />
                        <label htmlFor="autoRotateTop3Over1" className="cursor-pointer space-y-0.5">
                          <span className="text-[11px] font-bold text-[#e4e4e7] block">
                            Continuous 5K Auto-Monitor (Top 3 Markets)
                          </span>
                          <span className="text-[10px] text-[#71717a] block">
                            Continuously evaluates the rolling 5,000-tick backtest across all 17 indices and rotates trading to the Top 3 lowest-drawdown markets between trades.
                          </span>
                        </label>
                      </div>
                    )}
                  </div>
                )}

                {selectedStrategy === 'EVEN_ODD' && (
                  <div className="space-y-1.5 pt-2 border-t border-[#27272a]/70">
                    <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider block">
                      Even / Odd Trade Execution
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setEvenOddMode('reversal')}
                        className={`px-2.5 py-2 rounded border text-left transition-all ${
                          evenOddMode === 'reversal'
                            ? 'bg-[#38bdf8]/10 border-[#38bdf8] text-[#38bdf8]'
                            : 'bg-[#18181b] border-[#27272a] text-[#a1a1aa] hover:border-[#3f3f46]'
                        }`}
                      >
                        <div className="text-[11px] font-bold">Counter Streak</div>
                        <div className="text-[9px] opacity-75">Even streak → Odd • Odd streak → Even</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setEvenOddMode('follow')}
                        className={`px-2.5 py-2 rounded border text-left transition-all ${
                          evenOddMode === 'follow'
                            ? 'bg-[#38bdf8]/10 border-[#38bdf8] text-[#38bdf8]'
                            : 'bg-[#18181b] border-[#27272a] text-[#a1a1aa] hover:border-[#3f3f46]'
                        }`}
                      >
                        <div className="text-[11px] font-bold">Follow Streak</div>
                        <div className="text-[9px] opacity-75">Even streak → Even • Odd streak → Odd</div>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Financial Risk Parameters */}
              <div className="grid grid-cols-3 gap-3">
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-widest">
                    Base Stake ($)
                  </label>
                  <input 
                    type="number" 
                    name="globalStake"
                    defaultValue={settings.globalStake}
                    className="w-full bg-black/30 border border-[#27272a] text-[#00ff9c] px-3 py-2 outline-none text-right font-mono text-[12px] rounded focus:border-[#00ff9c]"
                    step="0.01"
                    required
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-widest">
                    Take Profit ($)
                  </label>
                  <input 
                    type="number" 
                    name="takeProfit"
                    defaultValue={settings.takeProfit}
                    className="w-full bg-black/30 border border-[#27272a] text-[#00ff9c] px-3 py-2 outline-none text-right font-mono text-[12px] rounded focus:border-[#00ff9c]"
                    required
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-widest">
                    Stop Loss ($)
                  </label>
                  <input 
                    type="number" 
                    name="stopLoss"
                    defaultValue={settings.stopLoss}
                    className="w-full bg-black/30 border border-[#27272a] text-[#00ff9c] px-3 py-2 outline-none text-right font-mono text-[12px] rounded focus:border-[#00ff9c]"
                    required
                  />
                </div>
              </div>

              {/* Daily Schedule */}
              <div className="pt-3 border-t border-[#27272a] space-y-3">
                <div className="flex items-center gap-2">
                  <input 
                    type="checkbox" 
                    name="useSchedule" 
                    id="useSchedule"
                    defaultChecked={settings.useSchedule}
                    className="accent-[#00ff9c]" 
                  />
                  <label htmlFor="useSchedule" className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-widest">
                    Enable Daily Schedule
                  </label>
                </div>
                
                <div className="grid grid-cols-2 gap-4">
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-widest">Start Time</label>
                    <input 
                      type="time" 
                      name="startTime"
                      defaultValue={settings.startTime}
                      className="w-full bg-black/30 border border-[#27272a] text-[#a1a1aa] px-3 py-2 outline-none font-mono text-[12px] rounded focus:border-[#00ff9c]"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-widest">Stop Time</label>
                    <input 
                      type="time" 
                      name="stopTime"
                      defaultValue={settings.stopTime}
                      className="w-full bg-black/30 border border-[#27272a] text-[#a1a1aa] px-3 py-2 outline-none font-mono text-[12px] rounded focus:border-[#00ff9c]"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-[#27272a] flex justify-end gap-2">
                <button 
                  type="button" 
                  onClick={() => setIsOpen(false)}
                  className="px-4 py-2 text-[#a1a1aa] hover:text-[#e4e4e7] uppercase tracking-wider text-[11px] rounded"
                >
                  Cancel
                </button>
                <button 
                  type="submit" 
                  className="bg-[#00ff9c] text-[#09090b] px-6 py-2 font-bold uppercase tracking-wider rounded transition-colors hover:opacity-90 text-[12px]"
                >
                  Save & Apply
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
