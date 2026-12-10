import React, { useEffect, useState } from 'react';
import { useStore } from '../store/useStore';

function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

export function StatsPanel() {
  const sessionPnL = useStore((state) => state.sessionPnL);
  const wins = useStore((state) => state.wins);
  const losses = useStore((state) => state.losses);
  const saveAndResetSession = useStore((state) => state.saveAndResetSession);
  const takeProfit = useStore((state) => state.settings.takeProfit);
  const stopLoss = useStore((state) => state.settings.stopLoss);
  const baseStake = useStore((state) => state.settings.globalStake) || 1;
  const currentStake = useStore((state) => state.currentStake);
  const sessionStartedAt = useStore((state) => state.sessionStartedAt);

  const [elapsedLabel, setElapsedLabel] = useState(() => formatElapsed(Date.now() - sessionStartedAt));

  useEffect(() => {
    setElapsedLabel(formatElapsed(Date.now() - sessionStartedAt));
    const timer = setInterval(() => {
      setElapsedLabel(formatElapsed(Date.now() - sessionStartedAt));
    }, 1000);
    return () => clearInterval(timer);
  }, [sessionStartedAt]);

  const totalTrades = wins + losses;
  const winRate = totalTrades === 0 ? 0 : (wins / totalTrades) * 100;
  const isInRecovery = currentStake > baseStake + 0.001;
  const multiplier = baseStake > 0 ? currentStake / baseStake : 1;

  return (
    <>
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-semibold tracking-tight text-on-surface">
            Session Telemetry
          </h2>
          <span className="font-mono text-xs text-on-surface-variant tabular-nums">
            {elapsedLabel}
          </span>
        </div>

        {/* 2x2 Bento Stat Grid (borderless #181B20 cards on #111317) */}
        <div className="grid grid-cols-2 gap-3">
          <article className="bg-surface-container rounded-xl p-4 flex flex-col gap-1">
            <h3 className="text-[11px] font-medium tracking-[0.04em] text-on-surface-variant uppercase">
              PNL
            </h3>
            <p
              className={`font-mono text-[15px] font-semibold tabular-nums ${
                sessionPnL >= 0 ? 'text-secondary' : 'text-error'
              }`}
            >
              {sessionPnL >= 0 ? '+' : '-'}${Math.abs(sessionPnL).toFixed(2)}
            </p>
          </article>

          <article className="bg-surface-container rounded-xl p-4 flex flex-col gap-1">
            <h3 className="text-[11px] font-medium tracking-[0.04em] text-on-surface-variant uppercase">
              WIN RATE
            </h3>
            <p className="font-mono text-[15px] font-semibold text-on-surface tabular-nums">
              {winRate.toFixed(1)}%
            </p>
          </article>

          <article className="bg-surface-container rounded-xl p-4 flex flex-col gap-1">
            <h3 className="text-[11px] font-medium tracking-[0.04em] text-on-surface-variant uppercase">
              W / L
            </h3>
            <p className="font-mono text-[15px] font-semibold text-on-surface tabular-nums">
              {wins} / {losses}
            </p>
          </article>

          <article className="bg-surface-container rounded-xl p-4 flex flex-col gap-1">
            <h3 className="text-[11px] font-medium tracking-[0.04em] text-on-surface-variant uppercase">
              TP / SL
            </h3>
            <p className="font-mono text-[15px] font-semibold text-on-surface-variant tabular-nums">
              ${takeProfit} / ${stopLoss}
            </p>
          </article>
        </div>

        {/* Next Stake Highlight Card */}
        <article className="bg-gradient-to-b from-surface-gradient-top to-surface-container border border-outline rounded-xl p-4 flex flex-col gap-1">
          <header className="flex items-center justify-between">
            <h3 className="text-[11px] font-medium tracking-[0.04em] text-on-surface-variant uppercase">
              NEXT STAKE
            </h3>
            <span className="font-mono text-xs text-on-surface-variant tabular-nums">
              {multiplier.toFixed(1)}×
            </span>
          </header>
          <p
            className={`font-mono text-[26px] leading-[32px] tracking-[-0.02em] font-semibold tabular-nums ${
              isInRecovery ? 'text-tertiary' : 'text-primary'
            }`}
          >
            ${currentStake.toFixed(2)}
          </p>
          <p className="text-xs text-on-surface-variant">
            {isInRecovery
              ? 'Recovery active • Yield-adjusted stake'
              : 'Base stake active • Recovery ready'}
          </p>
        </article>
      </div>

      {/* De-cluttered Footer: Reset Session Ghost Button */}
      <div className="pt-4 border-t border-outline">
        <button
          type="button"
          onClick={saveAndResetSession}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-transparent text-on-surface-variant border border-outline hover:bg-surface-container-high hover:text-error text-[13px] font-medium transition-colors duration-150 cursor-pointer"
        >
          RESET SESSION
        </button>
      </div>
    </>
  );
}
