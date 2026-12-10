import React, { useState } from 'react';
import {
  useStore,
  MarketData,
  ALL_MARKET_SYMBOLS,
  EvenOddMode,
} from '../store/useStore';
import { Target, AlertTriangle, Radio, X } from 'lucide-react';
import { MarketMultiSelect } from './MarketMultiSelect';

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

function formatPriceParts(symbol: string, price: number, pipSize?: number) {
  if (!price) return { head: '---.--', last: '-' };
  const decimals = pipSize ?? DEFAULT_PIP_SIZES[symbol] ?? 2;
  const formatted = price.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return {
    head: formatted.slice(0, -1),
    last: formatted.slice(-1),
  };
}

export function MarketGrid() {
  const markets = useStore((state) => state.markets);
  const settings = useStore((state) => state.settings);
  const autoRotateInfo = useStore((state) => state.autoRotateInfo);
  const setSettings = useStore((state) => state.setSettings);
  const toggleMarketSelection = useStore((state) => state.toggleMarketSelection);
  const toggleSubscribedMarket = useStore((state) => state.toggleSubscribedMarket);
  const setSelectedMarkets = useStore((state) => state.setSelectedMarkets);
  const setSubscribedMarkets = useStore((state) => state.setSubscribedMarkets);
  const lastLostSymbol = useStore((state) => state.lastLostSymbol);
  const isWaitingForRecovery = useStore((state) => state.isWaitingForRecovery);
  const isRunning = useStore((state) => state.isRunning);
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);

  const isEvenOdd = settings.strategy === 'EVEN_ODD';
  const isDCirclesEvenOdd = settings.strategy === 'DCIRCLES_EVEN_ODD';
  const isAutoTop3Over1 = settings.strategy === 'DIGIT_OVER' && Boolean(settings.autoRotateTop3Over1);
  const evenOddMode: EvenOddMode = settings.evenOddMode || 'reversal';
  const connectionStatus = useStore((state) => state.connectionStatus);

  const handlePauseAutoTop3 = () => {
    const updated = { ...settings, autoRotateTop3Over1: false };
    setSettings({ autoRotateTop3Over1: false });
    window.dispatchEvent(new CustomEvent('bot_settings_changed', { detail: updated }));
  };

  const subscribedMarkets: string[] = Array.isArray(settings.subscribedMarkets)
    ? settings.subscribedMarkets
    : [...ALL_MARKET_SYMBOLS];

  const selectedMarkets: string[] = Array.isArray(settings.selectedMarkets)
    ? settings.selectedMarkets
    : [...ALL_MARKET_SYMBOLS];

  const marketList = Object.values(markets);
  const subscribedMarketList = marketList.filter((m) => subscribedMarkets.includes(m.symbol));
  const tradedMarketSet = new Set(selectedMarkets);
  if (isRunning && isWaitingForRecovery && lastLostSymbol) {
    tradedMarketSet.add(lastLostSymbol);
  }
  const isShowingTradedOnly = isRunning || showSelectedOnly;
  const displayedMarkets = isShowingTradedOnly
    ? subscribedMarketList.filter((m) => tradedMarketSet.has(m.symbol))
    : subscribedMarketList;
  const activeTradingCount = subscribedMarketList.filter((m) => selectedMarkets.includes(m.symbol)).length;
  const hasAnyData = subscribedMarketList.some((m) => m.currentPrice > 0);
  const allSelected = selectedMarkets.length === ALL_MARKET_SYMBOLS.length;

  return (
    <div className="space-y-4">
      {/* Streamlined Sub-Header Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Left: Strategy Chip + Tick Stream Dropdown */}
        <div className="flex flex-wrap items-center gap-2">
          {isDCirclesEvenOdd ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-secondary-container text-on-secondary-container text-[11px] font-medium uppercase tracking-wider whitespace-nowrap">
              <span className="w-1.5 h-1.5 rounded-full bg-secondary" aria-hidden="true" />
              D-CIRCLES EVEN/ODD • 5K
            </span>
          ) : isEvenOdd ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary-container text-on-primary-container text-[11px] font-medium uppercase tracking-wider whitespace-nowrap">
              <span className="w-1.5 h-1.5 rounded-full bg-primary" aria-hidden="true" />
              EVEN/ODD • {settings.targetStreak || 3} • {evenOddMode === 'follow' ? 'FOLLOW' : 'COUNTER'}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-tertiary-container text-on-tertiary-container text-[11px] font-medium uppercase tracking-wider whitespace-nowrap">
              <span className="w-1.5 h-1.5 rounded-full bg-tertiary" aria-hidden="true" />
              OVER 1 • STREAK {settings.targetStreak || 3}
            </span>
          )}

          <MarketMultiSelect />
        </div>

        {/* Right: Cohesive Segmented Filter Group */}
        <div className="inline-flex items-center gap-1 p-1 bg-surface-container rounded-lg border border-outline">
          <span
            className={`px-2 py-1 font-mono text-xs tabular-nums whitespace-nowrap ${
              activeTradingCount > 0 ? 'text-secondary' : 'text-tertiary'
            }`}
          >
            {activeTradingCount}/{subscribedMarketList.length} Trading
          </span>
          <div className="h-4 w-px bg-outline" aria-hidden="true" />
          <button
            type="button"
            onClick={() => {
              if (isAutoTop3Over1) setSettings({ autoRotateTop3Over1: false });
              setSelectedMarkets([...ALL_MARKET_SYMBOLS]);
            }}
            disabled={allSelected}
            className={`px-3 py-1 rounded-lg text-[11px] font-medium uppercase tracking-wider whitespace-nowrap transition-colors duration-150 ${
              allSelected
                ? 'bg-surface-container-highest text-on-surface cursor-default'
                : 'text-on-surface-variant hover:text-on-surface cursor-pointer'
            }`}
          >
            ALL
          </button>
          <button
            type="button"
            onClick={() => {
              if (isAutoTop3Over1) setSettings({ autoRotateTop3Over1: false });
              setSelectedMarkets([]);
            }}
            disabled={selectedMarkets.length === 0}
            className={`px-3 py-1 rounded-lg text-[11px] font-medium uppercase tracking-wider whitespace-nowrap transition-colors duration-150 ${
              selectedMarkets.length === 0
                ? 'text-on-surface-variant/40 cursor-default'
                : 'text-on-surface-variant hover:text-error cursor-pointer'
            }`}
          >
            CLEAR
          </button>
          <button
            type="button"
            disabled={isRunning}
            onClick={() => setShowSelectedOnly((prev) => !prev)}
            className={`px-3 py-1 rounded-lg text-[11px] font-medium uppercase tracking-wider whitespace-nowrap transition-colors duration-150 ${
              isShowingTradedOnly
                ? 'bg-surface-container-highest text-on-surface'
                : 'text-on-surface-variant hover:text-on-surface'
            } ${isRunning ? 'cursor-default' : 'cursor-pointer'}`}
            title={
              isRunning
                ? 'Automatically showing only markets being traded while auto trading is active'
                : 'Show only markets enabled for trading'
            }
          >
            ACTIVE ONLY
          </button>
        </div>
      </div>

      {isAutoTop3Over1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-surface-container border border-secondary/35 px-4 py-2.5 rounded-xl text-xs">
          <div className="flex flex-wrap items-center gap-2 text-on-surface font-mono tabular-nums">
            <span className="w-2 h-2 rounded-full bg-secondary animate-pulse shrink-0" />
            {autoRotateInfo.seededCount < autoRotateInfo.totalCount ? (
              <span>
                <strong className="text-secondary">Auto Top 3</strong> • Seeding{' '}
                {autoRotateInfo.seededCount}/{autoRotateInfo.totalCount} markets (5K ticks)
              </span>
            ) : (
              <span>
                <strong className="text-secondary">Auto Top 3 Active:</strong>{' '}
                {(autoRotateInfo.top3.length > 0 ? autoRotateInfo.top3 : selectedMarkets).join(', ') || 'Evaluating'}
                {autoRotateInfo.lastEvaluatedAt && (
                  <span className="text-on-surface-variant ml-2">
                    • Checked {new Date(autoRotateInfo.lastEvaluatedAt).toLocaleTimeString()}
                  </span>
                )}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handlePauseAutoTop3}
            className="px-2.5 py-1 rounded-lg bg-error-container text-on-error-container hover:opacity-90 font-semibold uppercase text-[10px] tracking-wider shrink-0 cursor-pointer"
          >
            Pause Auto
          </button>
        </div>
      )}

      {subscribedMarketList.length > 0 && activeTradingCount === 0 && (
        <div className="flex items-center justify-between gap-2 bg-tertiary-container border border-tertiary/30 text-on-tertiary-container px-4 py-2.5 rounded-xl text-xs">
          <div className="flex items-center gap-2">
            <AlertTriangle size={14} className="shrink-0" />
            <span>Watch-only mode: no markets selected for auto-trading.</span>
          </div>
          <button
            type="button"
            onClick={() => setSelectedMarkets([...ALL_MARKET_SYMBOLS])}
            className="px-2.5 py-1 bg-surface-container hover:bg-surface-container-high border border-outline text-on-surface rounded-lg font-semibold uppercase text-[10px] tracking-wider shrink-0 cursor-pointer"
          >
            Enable All
          </button>
        </div>
      )}

      {subscribedMarketList.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 bg-surface-container border border-outline border-dashed rounded-xl space-y-3">
          <Radio size={24} className="text-on-surface-variant" />
          <div className="text-center space-y-1">
            <div className="text-sm font-semibold text-on-surface">
              No Tick Streams Subscribed
            </div>
            <p className="text-xs text-on-surface-variant">
              Select indices from the <strong className="text-on-surface">TICK STREAM</strong> dropdown above.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSubscribedMarkets([...ALL_MARKET_SYMBOLS])}
            className="px-3.5 py-2 rounded-lg bg-secondary text-on-secondary text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
          >
            Subscribe All 17 Indices
          </button>
        </div>
      ) : !hasAnyData && connectionStatus === 'connected' ? (
        <div className="flex flex-col items-center justify-center py-16 bg-surface-container border border-outline border-dashed rounded-xl space-y-4">
          <div className="relative">
            <div className="w-10 h-10 border-2 border-primary/20 border-t-primary rounded-full animate-spin" />
            <div className="absolute inset-0 flex items-center justify-center">
              <Target size={16} className="text-primary" />
            </div>
          </div>
          <div className="text-center space-y-1">
            <div className="text-sm font-semibold text-on-surface">Connecting Feed</div>
            <p className="text-xs text-on-surface-variant font-mono">
              Subscribing to {subscribedMarketList.length} {subscribedMarketList.length === 1 ? 'Index' : 'Indices'}...
            </p>
          </div>
        </div>
      ) : null}

      {subscribedMarketList.length > 0 && isShowingTradedOnly && displayedMarkets.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 bg-surface-container border border-outline border-dashed rounded-xl space-y-2">
          <p className="text-xs text-on-surface-variant">No subscribed markets are enabled for trading.</p>
          {isRunning ? (
            <button
              type="button"
              onClick={() => setSelectedMarkets([...ALL_MARKET_SYMBOLS])}
              className="text-xs text-secondary hover:underline font-semibold cursor-pointer"
            >
              Enable all {subscribedMarketList.length} subscribed markets
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowSelectedOnly(false)}
              className="text-xs text-primary hover:underline font-semibold cursor-pointer"
            >
              Show all {subscribedMarketList.length} subscribed markets
            </button>
          )}
        </div>
      ) : subscribedMarketList.length > 0 ? (
        <section
          aria-label="Live synthetic index monitors"
          className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-stretch"
        >
          {displayedMarkets.map((market) => (
            <MarketCard
              key={market.symbol}
              market={market}
              isEvenOdd={isEvenOdd}
              isDCirclesEvenOdd={isDCirclesEvenOdd}
              evenOddMode={evenOddMode}
              targetStreak={settings.targetStreak || 3}
              lastLostSymbol={lastLostSymbol}
              isWaitingForRecovery={isWaitingForRecovery}
              isSelected={selectedMarkets.includes(market.symbol)}
              onToggleSelect={() => {
                if (isAutoTop3Over1) setSettings({ autoRotateTop3Over1: false });
                toggleMarketSelection(market.symbol);
              }}
              onRemove={() => toggleSubscribedMarket(market.symbol)}
            />
          ))}
        </section>
      ) : null}
    </div>
  );
}

interface MarketCardProps {
  market: MarketData;
  isEvenOdd: boolean;
  isDCirclesEvenOdd: boolean;
  evenOddMode: EvenOddMode;
  targetStreak: number;
  lastLostSymbol: string | null;
  isWaitingForRecovery: boolean;
  isSelected: boolean;
  onToggleSelect: () => void;
  onRemove: () => void;
}

const MarketCard: React.FC<MarketCardProps> = ({
  market,
  isEvenOdd,
  isDCirclesEvenOdd,
  evenOddMode,
  targetStreak,
  lastLostSymbol,
  isWaitingForRecovery,
  isSelected,
  onToggleSelect,
  onRemove,
}) => {
  // 2x5 digit matrix shows the 10 most recent tick digits
  const history = market.streakHistory.slice(-10);
  while (history.length < 10) history.unshift(-1);

  const evenStreak = market.evenStreak || 0;
  const oddStreak = market.oddStreak || 0;
  const activeParity: 'even' | 'odd' | null = evenStreak > 0 ? 'even' : oddStreak > 0 ? 'odd' : null;
  const activeParityStreak = activeParity === 'even' ? evenStreak : activeParity === 'odd' ? oddStreak : 0;

  const currentStreakValue = isEvenOdd ? activeParityStreak : market.streak;
  const isTargetMet = !isDCirclesEvenOdd && currentStreakValue >= targetStreak;
  const inRecoveryThisSymbol = isWaitingForRecovery && lastLostSymbol === market.symbol;

  const mostDigits = market.dCirclesMostDigits || [];
  const leastDigits = market.dCirclesLeastDigits || [];
  const dCirclesTickCount = market.dCirclesTickCount || 0;
  const dCirclesAllEven =
    mostDigits.length > 0 &&
    leastDigits.length > 0 &&
    mostDigits.every((d) => d % 2 === 0) &&
    leastDigits.every((d) => d % 2 === 0);
  const dCirclesAllOdd =
    mostDigits.length > 0 &&
    leastDigits.length > 0 &&
    mostDigits.every((d) => d % 2 !== 0) &&
    leastDigits.every((d) => d % 2 !== 0);
  const dCirclesDirection: 'EVEN' | 'ODD' | null = dCirclesAllEven
    ? 'EVEN'
    : dCirclesAllOdd
      ? 'ODD'
      : null;

  const targetContractLabel =
    activeParity === 'even'
      ? evenOddMode === 'follow'
        ? 'EVEN'
        : 'ODD'
      : evenOddMode === 'follow'
        ? 'ODD'
        : 'EVEN';

  const priceParts = formatPriceParts(market.symbol, market.currentPrice, market.pipSize);
  const tickCadenceLabel = market.symbol.startsWith('1HZ') ? '1s tick' : '2s tick';

  return (
    <article
      className={`bg-surface-container border rounded-xl p-4 flex flex-col justify-between gap-4 h-full transition-colors duration-150 ${
        inRecoveryThisSymbol
          ? 'border-error'
          : isDCirclesEvenOdd && isSelected && dCirclesDirection
            ? dCirclesDirection === 'EVEN'
              ? 'border-primary/70'
              : 'border-tertiary/70'
            : isTargetMet && isSelected
              ? isEvenOdd
                ? 'border-primary/70'
                : 'border-error/70'
              : 'border-outline'
      } ${!isSelected ? 'opacity-65 hover:opacity-90' : ''}`}
    >
      <div className="flex flex-col gap-4">
        {/* Header */}
        <header className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-[15px] font-semibold tracking-tight text-on-surface truncate">
              {market.name}
            </h2>
            {inRecoveryThisSymbol && (
              <span className="text-[10px] bg-error-container text-on-error-container px-2 py-0.5 rounded-full font-semibold uppercase tracking-wider shrink-0">
                Recovery
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onToggleSelect}
              title={
                isSelected
                  ? 'Trading enabled (click to switch to Watch Only)'
                  : 'Watch Only (click to enable trading)'
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-semibold tracking-wider whitespace-nowrap cursor-pointer transition-colors ${
                isSelected
                  ? 'bg-secondary-container text-on-secondary-container hover:opacity-90'
                  : 'bg-surface-tile text-on-surface-variant hover:text-on-surface'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  isSelected ? 'bg-secondary' : 'bg-on-surface-variant'
                }`}
                aria-hidden="true"
              />
              <span>{isSelected ? 'Trading' : 'Watch'}</span>
            </button>
            <button
              type="button"
              onClick={onRemove}
              title={`Close ${market.name}`}
              aria-label={`Close ${market.name}`}
              className="inline-flex items-center justify-center w-6 h-6 rounded-lg text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-colors duration-150 cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>
        </header>

        {/* Live Price */}
        <div className="flex items-baseline justify-between gap-2">
          <p className="font-mono text-[26px] leading-[32px] tracking-[-0.02em] font-semibold text-on-surface tabular-nums">
            {market.currentPrice === 0 ? (
              '---.--'
            ) : (
              <>
                {priceParts.head}
                <span className="text-primary underline underline-offset-4">
                  {priceParts.last}
                </span>
              </>
            )}
          </p>
          <span className="font-mono text-xs text-on-surface-variant tabular-nums">
            {tickCadenceLabel}
          </span>
        </div>

        {/* Digit Matrix (2x5 Grid) */}
        <div className="grid grid-cols-5 gap-2" aria-label="Last 10 tick digits">
          {history.map((digit, i) => {
            if (digit === -1) {
              return (
                <div
                  key={i}
                  className="h-10 rounded-lg bg-surface-tile flex items-center justify-center font-mono text-[15px] font-semibold text-digit-muted/40 tabular-nums"
                >
                  —
                </div>
              );
            }

            if (isDCirclesEvenOdd) {
              const isMostDigit = mostDigits.includes(digit);
              const isLeastDigit = leastDigits.includes(digit);
              return (
                <div
                  key={i}
                  title={isMostDigit ? `${digit} (Most 5K)` : isLeastDigit ? `${digit} (Least 5K)` : `${digit}`}
                  className={`h-10 rounded-lg flex items-center justify-center font-mono text-[15px] font-semibold tabular-nums ${
                    isMostDigit
                      ? 'bg-secondary-container border border-secondary text-on-secondary-container'
                      : isLeastDigit
                        ? 'bg-trigger-tile border border-error text-on-trigger-tile'
                        : 'bg-surface-tile text-digit-muted'
                  }`}
                >
                  {digit}
                </div>
              );
            }

            if (isEvenOdd) {
              const isDigitEven = digit % 2 === 0;
              return (
                <div
                  key={i}
                  title={`${digit} (${isDigitEven ? 'Even' : 'Odd'})`}
                  className={`h-10 rounded-lg flex items-center justify-center font-mono text-[15px] font-semibold tabular-nums border ${
                    isDigitEven
                      ? 'bg-primary-container border-primary/40 text-on-primary-container'
                      : 'bg-tertiary-container border-tertiary/40 text-on-tertiary-container'
                  }`}
                >
                  {digit}
                </div>
              );
            }

            // Default: Digit Over 1 (highlight 0 and 1 in trigger-tile)
            const isTriggerDigit = digit === 0 || digit === 1;
            return (
              <div
                key={i}
                className={`h-10 rounded-lg flex items-center justify-center font-mono text-[15px] font-semibold tabular-nums ${
                  isTriggerDigit
                    ? 'bg-trigger-tile border border-error text-on-trigger-tile'
                    : 'bg-surface-tile text-digit-muted'
                }`}
              >
                {digit}
              </div>
            );
          })}
        </div>
      </div>

      {/* Streak Progress / Signal Footer */}
      {isDCirclesEvenOdd ? (
        <footer className="flex items-center justify-between gap-2 pt-1 font-mono text-xs tabular-nums">
          {dCirclesTickCount === 0 ? (
            <span className="text-on-surface-variant">Seeding 5,000 ticks...</span>
          ) : (
            <>
              <span className="text-on-surface-variant">
                Most <strong className="text-secondary">{mostDigits.join(',')}</strong>
                {' • '}
                Least <strong className="text-error">{leastDigits.join(',')}</strong>
              </span>
              <span
                className={`font-semibold uppercase tracking-wider ${
                  dCirclesDirection === 'EVEN'
                    ? 'text-primary'
                    : dCirclesDirection === 'ODD'
                      ? 'text-tertiary'
                      : 'text-on-surface-variant'
                }`}
              >
                {dCirclesDirection ? `TRIG ${dCirclesDirection}` : 'WAIT'}
              </span>
            </>
          )}
        </footer>
      ) : (
        <footer className="flex items-center gap-2 pt-1">
          {Array.from({ length: targetStreak }).map((_, i) => {
            const filled = i < currentStreakValue;
            const barColor = !filled
              ? 'bg-surface-tile'
              : isEvenOdd
                ? activeParity === 'even'
                  ? 'bg-primary'
                  : 'bg-tertiary'
                : currentStreakValue >= targetStreak
                  ? 'bg-error'
                  : 'bg-tertiary';

            return (
              <div
                key={i}
                className={`flex-1 h-1.5 rounded-full transition-colors duration-200 ${barColor}`}
              />
            );
          })}
          <span
            className={`font-mono text-xs tabular-nums ml-1 whitespace-nowrap ${
              currentStreakValue >= targetStreak
                ? isEvenOdd
                  ? activeParity === 'even'
                    ? 'text-primary font-semibold'
                    : 'text-tertiary font-semibold'
                  : 'text-error font-semibold'
                : currentStreakValue >= Math.max(1, targetStreak - 1)
                  ? 'text-tertiary'
                  : 'text-on-surface-variant'
            }`}
          >
            {isEvenOdd
              ? currentStreakValue >= targetStreak
                ? `EXEC ${targetContractLabel}`
                : `${currentStreakValue}/${targetStreak}`
              : currentStreakValue >= targetStreak
                ? 'EXEC OVER 1'
                : `${currentStreakValue}/${targetStreak}`}
          </span>
        </footer>
      )}
    </article>
  );
};
