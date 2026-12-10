import React, { useEffect, useRef } from 'react';
import { ALL_MARKET_SYMBOLS, useStore } from '../store/useStore';
import { SettingsPanel } from './SettingsPanel';
import { HistoryPanel } from './HistoryPanel';
import { CommunityPanel } from './CommunityPanel';
import { MarketGrid } from './MarketGrid';
import { TradeLog } from './TradeLog';
import { StatsPanel } from './StatsPanel';
import { BacktestLab } from './BacktestLab';
import { DigitCircles } from './DigitCircles';
import { useWakeLock } from '../hooks/useWakeLock';
import { io, Socket } from 'socket.io-client';
import { Activity, AlertTriangle, CircleDot, FlaskConical, X } from 'lucide-react';

import { DerivAuth } from './DerivAuth';
import { getAuthInfo, getStoredOAuthClientId, refreshAccessToken, DEFAULT_APP_ID } from '../utils/derivAuth';

function sanitizeSettingsForServer(settings: any) {
  if (!settings || typeof settings !== 'object') return settings;
  const { apiToken: _stripped, ...safeSettings } = settings;
  return safeSettings;
}

export function Dashboard() {
  useWakeLock();
  
  const isInitialized = useRef<boolean>(false);
  const socketRef = useRef<Socket | null>(null);
  const workerRef = useRef<Worker | null>(null);

  const [isPending, setIsPending] = React.useState(false);
  const [activeView, setActiveView] = React.useState<'live' | 'dcircles' | 'backtest'>('live');
  const [alertBanner, setAlertBanner] = React.useState<{
    type: 'error' | 'warning' | 'info';
    message: string;
  } | null>(null);
  const isRunning = useStore((state) => state.isRunning);
  const setIsRunning = useStore((state) => state.setIsRunning);
  const settings = useStore((state) => state.settings);
  const sessionPnL = useStore((state) => state.sessionPnL);
  
  // Need raw store fns for the worker
  const bulkUpdateMarkets = useStore((state) => state.bulkUpdateMarkets);
  const addTrade = useStore((state) => state.addTrade);
  const updateTrade = useStore((state) => state.updateTrade);
  const incrementDigit = useStore((state) => state.incrementDigit);
  const setConnectionStatus = useStore((state) => state.setConnectionStatus);
  const setBalance = useStore((state) => state.setBalance);
  
  useEffect(() => {
    // 1. Initialize browser Web Worker for direct Deriv WebSocket streaming
    const worker = new Worker(new URL('../worker/derivWorker.ts', import.meta.url), {
      type: 'module'
    });
    workerRef.current = worker;

    // Fetch runtime server config (e.g. DERIV_APP_ID and optional community URLs)
    fetch('/api/config')
      .then(res => res.json())
      .then(cfg => {
        const currentSettings = useStore.getState().settings;
        const patch: Record<string, any> = {};
        if (cfg?.appId && cfg.appId !== '1089' && (currentSettings.appId === '1089' || !currentSettings.appId)) {
          patch.appId = cfg.appId;
          useStore.getState().setAuth({ appId: cfg.appId });
        }
        if (cfg?.whatsappCommunityUrl && !currentSettings.whatsappCommunityUrl) {
          patch.whatsappCommunityUrl = cfg.whatsappCommunityUrl;
        }
        if (cfg?.telegramCommunityUrl && !currentSettings.telegramCommunityUrl) {
          patch.telegramCommunityUrl = cfg.telegramCommunityUrl;
        }
        if (Object.keys(patch).length > 0) {
          useStore.getState().setSettings(patch);
          workerRef.current?.postMessage({
            type: 'UPDATE_SETTINGS',
            settings: { ...useStore.getState().settings, ...patch }
          });
        }
      })
      .catch(() => {});

    // Pass initial settings to worker
    worker.postMessage({
      type: 'INIT',
      settings: useStore.getState().settings
    });

    const handleEngineEvent = (msg: any) => {
      if (!msg) return;
      if (msg.type === 'MARKET_UPDATES') {
        bulkUpdateMarkets(msg.updates);
      } else if (msg.type === 'TRADE_INIT') {
        addTrade(msg.trade);
      } else if (msg.type === 'TRADE_RESULT') {
        updateTrade(msg.id, { 
          result: msg.result, 
          pnl: msg.pnl,
          entryTick: msg.entryTick,
          exitTick: msg.exitTick,
          entryDigit: msg.entryDigit,
          exitDigit: msg.exitDigit,
          contractType: msg.contractType
        });
        socketRef.current?.emit('worker_command', { type: 'SAVE_TRADE', trade: msg });
      } else if (msg.type === 'STATE_SYNC') {
        setIsPending(false);
        if (msg.isRunning !== undefined) {
          useStore.getState().setIsRunning(msg.isRunning);
        }
        if (msg.lastLostSymbol !== undefined) {
          useStore.getState().setLastLostSymbol(msg.lastLostSymbol);
        }
        if (msg.isWaitingForRecovery !== undefined) {
          useStore.getState().setIsWaitingForRecovery(msg.isWaitingForRecovery);
        }
        if (msg.currentStake !== undefined) {
          useStore.getState().setCurrentStake(msg.currentStake);
        }
      } else if (msg.type === 'SCHEDULE_START') {
        useStore.getState().setIsRunning(true);
      } else if (msg.type === 'SCHEDULE_STOP') {
        useStore.getState().setIsRunning(false);
      } else if (msg.type === 'LIMIT_REACHED') {
        useStore.getState().setIsRunning(false);
        useStore.getState().saveAndResetSession();
        if (msg.message) {
          setAlertBanner({
            type: msg.message.toLowerCase().includes('profit') ? 'info' : 'warning',
            message: msg.message,
          });
        }
      } else if (msg.type === 'DIGIT_STAT') {
        incrementDigit(msg.digit);
      } else if (msg.type === 'AUTO_MONITOR_STATUS') {
        const state = useStore.getState();
        state.setAutoRotateInfo({
          seededCount: msg.seededCount ?? state.autoRotateInfo.seededCount,
          totalCount: msg.totalCount ?? state.autoRotateInfo.totalCount,
          ...(Array.isArray(msg.top3) ? { top3: msg.top3 } : {}),
          ...(Array.isArray(msg.topMarkets) ? { topMarkets: msg.topMarkets } : {}),
          ...(msg.evaluatedAt ? { lastEvaluatedAt: msg.evaluatedAt } : {}),
        });
      } else if (msg.type === 'AUTO_MARKETS_UPDATED') {
        const state = useStore.getState();
        const nextTop3 = Array.isArray(msg.top3) ? msg.top3 : [];
        state.setAutoRotateInfo({
          seededCount: msg.seededCount ?? state.autoRotateInfo.seededCount,
          totalCount: msg.totalCount ?? state.autoRotateInfo.totalCount,
          top3: nextTop3,
          topMarkets: Array.isArray(msg.topMarkets) ? msg.topMarkets : state.autoRotateInfo.topMarkets,
          lastEvaluatedAt: msg.rotatedAt ?? Date.now(),
          lastRotatedAt: msg.rotatedAt ?? Date.now(),
        });
        if (nextTop3.length > 0) {
          const currentSub = Array.isArray(state.settings.subscribedMarkets)
            ? state.settings.subscribedMarkets
            : [...ALL_MARKET_SYMBOLS];
          const mergedSub = ALL_MARKET_SYMBOLS.filter(
            (s) => currentSub.includes(s) || nextTop3.includes(s)
          );
          state.setSettings({
            selectedMarkets: nextTop3,
            subscribedMarkets: mergedSub,
          });
          socketRef.current?.emit('worker_command', {
            type: 'UPDATE_SETTINGS',
            settings: sanitizeSettingsForServer(useStore.getState().settings),
          });
          setAlertBanner({
            type: 'info',
            message: `Over 1 Auto-Monitor switched Top 3 markets: ${nextTop3.join(', ')}`,
          });
        }
      } else if (msg.type === 'STATUS') {
        setConnectionStatus(msg.status);
      } else if (msg.type === 'BALANCE') {
        const nextBal = Number(msg.balance);
        setBalance(nextBal);
        const state = useStore.getState();
        if (state.auth.activeAccount) {
          const activeId = state.auth.activeAccount.account;
          useStore.getState().setAuth({
            activeAccount: { ...state.auth.activeAccount, balance: nextBal },
            accounts: state.auth.accounts.map((a) =>
              a.account === activeId ? { ...a, balance: nextBal } : a
            ),
          });
        }
      } else if (msg.type === 'TOPUP_SUCCESS') {
        const balText =
          msg.balance !== undefined ? `$${Number(msg.balance).toFixed(2)}` : 'updated';
        setAlertBanner({
          type: 'info',
          message: `Demo account balance reset (${balText}).`,
        });
      } else if (msg.type === 'AUTH_SUCCESS') {
        useStore.getState().updateFromDerivAuth(msg.account);
        setAlertBanner(null);
      } else if (msg.type === 'TOKEN_EXPIRED') {
        const storedInfo = getAuthInfo(true);
        const clientId =
          getStoredOAuthClientId() ||
          useStore.getState().auth.appId ||
          useStore.getState().settings.appId ||
          DEFAULT_APP_ID;
        if (storedInfo?.refresh_token && clientId) {
          refreshAccessToken(storedInfo.refresh_token, clientId)
            .then((refreshed) => {
              const updatedSettings = {
                ...useStore.getState().settings,
                apiToken: refreshed.access_token,
                authMethod: 'oauth' as const,
              };
              useStore.getState().setSettings(updatedSettings);
              workerRef.current?.postMessage({ type: 'UPDATE_SETTINGS', settings: updatedSettings });
            })
            .catch(() => {
              setIsPending(false);
              setAlertBanner({
                type: 'warning',
                message: 'Deriv session expired. Please log in again.',
              });
            });
        } else {
          setIsPending(false);
          setAlertBanner({
            type: 'warning',
            message: 'Deriv session expired. Please log in again.',
          });
        }
      } else if (msg.type === 'AUTH_ERROR') {
        setIsPending(false);
        setAlertBanner({
          type: 'error',
          message: `Deriv Auth Error: ${msg.message || 'Authentication failed'}`,
        });
      } else if (msg.type === 'ERROR') {
        setIsPending(false);
        setAlertBanner({
          type: 'error',
          message: msg.message || 'Deriv WebSocket error occurred.',
        });
      }
    };

    worker.onerror = (err) => {
      console.error('[Worker] Fatal Error:', err);
      setConnectionStatus('disconnected');
    };

    worker.onmessage = (e) => {
      handleEngineEvent(e.data);
    };

    // 2. Connect Socket.IO for persisted past trades and settings sync
    socketRef.current = io();

    socketRef.current.on('connect', () => {
      socketRef.current?.emit('worker_command', { type: 'REQUEST_SYNC' });
    });

    socketRef.current.on('bot_sync', (data) => {
      if (data.currentSettings !== undefined && data.currentSettings !== null && !isInitialized.current) {
        const localSettings = useStore.getState().settings;
        const hasLocalMarketPrefs = typeof window !== 'undefined' && localStorage.getItem('deriv_selected_markets') !== null;
        const hasLocalSubscribedPrefs = typeof window !== 'undefined' && localStorage.getItem('deriv_subscribed_markets') !== null;
        const legacySelectedMarket = data.currentSettings.selectedMarket;
        const serverSelectedMarkets = Array.isArray(data.currentSettings.selectedMarkets)
          ? data.currentSettings.selectedMarkets
          : legacySelectedMarket && legacySelectedMarket !== 'ALL' && legacySelectedMarket !== 'CUSTOM'
            ? [legacySelectedMarket]
            : localSettings.selectedMarkets;
        const resolvedSelectedMarkets = hasLocalMarketPrefs
          ? localSettings.selectedMarkets
          : serverSelectedMarkets;
        const resolvedSubscribedMarkets = hasLocalSubscribedPrefs
          ? localSettings.subscribedMarkets
          : Array.isArray(data.currentSettings.subscribedMarkets)
            ? data.currentSettings.subscribedMarkets
            : localSettings.subscribedMarkets;
        const { apiToken: _ignoredServerToken, selectedMarket: _ignoredLegacyMarket, ...safeServerSettings } =
          data.currentSettings;
        const merged = {
          ...safeServerSettings,
          apiToken: localSettings.apiToken || '',
          appId: localSettings.appId || data.currentSettings.appId || '1089',
          selectedMarkets: resolvedSelectedMarkets,
          subscribedMarkets: resolvedSubscribedMarkets,
          whatsappCommunityUrl:
            localSettings.whatsappCommunityUrl || data.currentSettings.whatsappCommunityUrl || '',
          telegramCommunityUrl:
            localSettings.telegramCommunityUrl || data.currentSettings.telegramCommunityUrl || ''
        };
        useStore.getState().setSettings(merged);
        workerRef.current?.postMessage({ type: 'UPDATE_SETTINGS', settings: merged });
        isInitialized.current = true;
      }
    });

    socketRef.current.on('past_trades', (pastTrades) => {
      const mapped = pastTrades.map((t: any) => ({
        id: t.id,
        timestamp: t.timestamp || Date.now(), 
        market: t.market || 'R_100', 
        contractId: 0,
        buyPrice: t.buyPrice || 0,
        result: t.result,
        pnl: t.pnl,
        entryTick: t.entryTick,
        exitTick: t.exitTick,
        entryDigit: t.entryDigit,
        exitDigit: t.exitDigit,
        contractType: t.contractType,
      }));
      useStore.getState().setTradeLog(mapped);
    });

    return () => {
      worker.terminate();
      socketRef.current?.disconnect();
    };
  }, [bulkUpdateMarkets, addTrade, updateTrade, incrementDigit, setConnectionStatus, setBalance]);

  useEffect(() => {
    const handleSettingsChange = (e: any) => {
      workerRef.current?.postMessage({ type: 'UPDATE_SETTINGS', settings: e.detail });
      socketRef.current?.emit('worker_command', {
        type: 'UPDATE_SETTINGS',
        settings: sanitizeSettingsForServer(e.detail)
      });
    };
    const handleVirtualTopup = () => {
      workerRef.current?.postMessage({ type: 'TOPUP' });
    };
    window.addEventListener('bot_settings_changed', handleSettingsChange);
    window.addEventListener('deriv_topup_virtual', handleVirtualTopup);
    
    return () => {
      window.removeEventListener('bot_settings_changed', handleSettingsChange);
      window.removeEventListener('deriv_topup_virtual', handleVirtualTopup);
    };
  }, []);

  useEffect(() => {
    if (!alertBanner) return;
    const timer = setTimeout(() => setAlertBanner(null), 8000);
    return () => clearTimeout(timer);
  }, [alertBanner]);

  const connectionStatus = useStore((state) => state.connectionStatus);

  const handleStartBot = (overrideSettings?: typeof settings) => {
    if (isPending) return;
    const effectiveSettings = overrideSettings ?? useStore.getState().settings;
    if (!effectiveSettings.apiToken) {
      setAlertBanner({
        type: 'warning',
        message: 'Log in with your Deriv account or paste an API token to start trading.',
      });
      window.dispatchEvent(new CustomEvent('open_deriv_login_modal'));
      return;
    }
    setIsPending(true);
    setAlertBanner(null);
    const currentSessionPnL = useStore.getState().sessionPnL;
    workerRef.current?.postMessage({
      type: 'START',
      settings: effectiveSettings,
      sessionPnL: currentSessionPnL,
    });
    socketRef.current?.emit('worker_command', {
      type: 'START',
      settings: sanitizeSettingsForServer(effectiveSettings),
      sessionPnL: currentSessionPnL,
    });
  };

  const handleStopBot = () => {
    if (isPending) return;
    setIsPending(true);
    workerRef.current?.postMessage({ type: 'STOP' });
    socketRef.current?.emit('worker_command', { type: 'STOP' });
  };

  const handleToggleBot = () => {
    if (isRunning) {
      handleStopBot();
    } else {
      handleStartBot();
    }
  };

  return (
    <div className="flex flex-col min-h-screen lg:h-screen lg:overflow-hidden bg-surface text-on-surface font-sans antialiased">
      {/* Unified Top Navigation Bar (56px height) */}
      <header className="h-14 border-b border-outline bg-surface px-4 sm:px-5 flex items-center justify-between gap-3 sm:gap-5 shrink-0">
        {/* Left: Monochrome Wordmark + Connected Sage Dot */}
        <div className="flex items-center gap-3 shrink-0">
          <span className="text-[15px] font-semibold tracking-tight text-on-surface whitespace-nowrap">
            DERIV BOT
          </span>
          <div className="h-4 w-px bg-outline hidden sm:block" aria-hidden="true" />
          <div className="inline-flex items-center gap-2" role="status" aria-live="polite">
            <span
              className={`inline-block w-2 h-2 rounded-full ${
                connectionStatus === 'connected'
                  ? 'bg-secondary animate-pulse'
                  : 'bg-error'
              }`}
              aria-hidden="true"
            />
            <span className="text-xs text-on-surface-variant hidden sm:inline">
              {connectionStatus === 'connected' ? 'Connected' : 'Disconnected'}
            </span>
          </div>
        </div>

        {/* Center: Segmented Pill Control (desktop) */}
        <nav aria-label="Workspace navigation" className="hidden md:flex items-center justify-center">
          <div
            role="tablist"
            aria-label="Workspace modes"
            className="inline-flex items-center gap-1 p-1 bg-surface-container rounded-lg border border-outline"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'live'}
              onClick={() => setActiveView('live')}
              className={`px-3 py-1 rounded-lg text-[13px] font-medium whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                activeView === 'live'
                  ? 'bg-surface-container-highest text-on-surface'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              Live Monitor
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'dcircles'}
              onClick={() => setActiveView('dcircles')}
              className={`px-3 py-1 rounded-lg text-[13px] font-medium whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                activeView === 'dcircles'
                  ? 'bg-surface-container-highest text-on-surface'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              D-Circles
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'backtest'}
              onClick={() => setActiveView('backtest')}
              className={`px-3 py-1 rounded-lg text-[13px] font-medium whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                activeView === 'backtest'
                  ? 'bg-surface-container-highest text-on-surface'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              5K Backtester
            </button>
          </div>
        </nav>

        {/* Right: Community Icons + Utilities + Account Pill + START/HALT */}
        <div className="flex items-center gap-2 shrink-0">
          <CommunityPanel />
          <HistoryPanel />
          <SettingsPanel />
          <DerivAuth />
          <button
            type="button"
            disabled={isPending}
            onClick={handleToggleBot}
            className={`inline-flex items-center justify-center px-4 py-1.5 rounded-lg border border-outline text-[13px] font-semibold whitespace-nowrap transition-opacity duration-150 cursor-pointer ${
              isPending
                ? 'opacity-50 cursor-not-allowed bg-surface-container-highest text-on-surface-variant'
                : isRunning
                  ? 'bg-halt text-on-halt hover:opacity-90'
                  : 'bg-secondary text-on-secondary hover:opacity-90'
            }`}
          >
            {isPending ? '...' : isRunning ? 'HALT' : 'START'}
          </button>
        </div>
      </header>

      {/* Mobile Navigation Tabs */}
      <div className="flex md:hidden items-center justify-center px-4 py-2 border-b border-outline bg-surface shrink-0">
        <div
          role="tablist"
          aria-label="Workspace modes mobile"
          className="inline-flex items-center gap-1 p-1 bg-surface-container rounded-lg border border-outline w-full justify-between"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'live'}
            onClick={() => setActiveView('live')}
            className={`flex-1 px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              activeView === 'live'
                ? 'bg-surface-container-highest text-on-surface'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            Live Monitor
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'dcircles'}
            onClick={() => setActiveView('dcircles')}
            className={`flex-1 px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              activeView === 'dcircles'
                ? 'bg-surface-container-highest text-on-surface'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            D-Circles
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'backtest'}
            onClick={() => setActiveView('backtest')}
            className={`flex-1 px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              activeView === 'backtest'
                ? 'bg-surface-container-highest text-on-surface'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            5K Backtester
          </button>
        </div>
      </div>

      {alertBanner && (
        <div
          role="alert"
          className={`px-5 py-2 border-b border-outline text-xs font-mono flex items-center justify-between gap-3 shrink-0 ${
            alertBanner.type === 'error'
              ? 'bg-error-container text-on-error-container'
              : alertBanner.type === 'warning'
                ? 'bg-tertiary-container text-on-tertiary-container'
                : 'bg-secondary-container text-on-secondary-container'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle size={14} className="shrink-0" />
            <span className="truncate">{alertBanner.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setAlertBanner(null)}
            className="opacity-75 hover:opacity-100 p-0.5 cursor-pointer shrink-0"
            aria-label="Dismiss alert"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {activeView === 'backtest' ? (
        <div className="flex-1 overflow-hidden flex flex-col">
          <BacktestLab />
        </div>
      ) : (
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-[1fr_320px] min-h-0 pb-[env(safe-area-inset-bottom)]">
          {/* Main Monitor Area */}
          <main className="p-4 sm:p-5 flex flex-col gap-4 min-w-0 lg:overflow-y-auto">
            {activeView === 'dcircles' ? (
              <>
                <DigitCircles
                  onStartBot={handleStartBot}
                  onStopBot={handleStopBot}
                  isBotPending={isPending}
                />
                <TradeLog />
              </>
            ) : (
              <>
                <MarketGrid />
                <TradeLog />
              </>
            )}
          </main>

          {/* Right Sidebar ("Session Telemetry") */}
          <aside
            aria-label="Session Telemetry"
            className="bg-surface border-t lg:border-t-0 lg:border-l border-outline p-4 sm:p-5 flex flex-col justify-between gap-5 lg:overflow-y-auto"
          >
            <StatsPanel />
          </aside>
        </div>
      )}
    </div>
  );
}
