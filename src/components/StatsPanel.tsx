import React from 'react';
import { ExternalLink } from 'lucide-react';
import { useStore } from '../store/useStore';
import { TelegramIcon, WhatsAppIcon, sanitizeCommunityUrl } from './CommunityPanel';

export function StatsPanel() {
  const sessionPnL = useStore(state => state.sessionPnL);
  const wins = useStore(state => state.wins);
  const losses = useStore(state => state.losses);
  const saveAndResetSession = useStore(state => state.saveAndResetSession);
  const takeProfit = useStore(state => state.settings.takeProfit);
  const stopLoss = useStore(state => state.settings.stopLoss);
  const baseStake = useStore(state => state.settings.globalStake);
  const currentStake = useStore(state => state.currentStake);
  const whatsappUrl = sanitizeCommunityUrl(useStore(state => state.settings.whatsappCommunityUrl));
  const telegramUrl = sanitizeCommunityUrl(useStore(state => state.settings.telegramCommunityUrl));

  const totalTrades = wins + losses;
  const winRate = totalTrades === 0 ? 0 : (wins / totalTrades) * 100;
  const isInRecovery = currentStake > baseStake + 0.001;

  const openCommunityModal = (edit = false) => {
    window.dispatchEvent(new CustomEvent('open_community_modal', { detail: { edit } }));
  };

  return (
    <div className="flex flex-col gap-4 h-full">
      <div className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider">Session</div>
      
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-3">
        <div className="bg-black/20 p-3 rounded-md border border-[#27272a]">
          <div className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider">PnL</div>
          <div className={`mt-1 font-mono text-[18px] font-bold tabular-nums ${sessionPnL >= 0 ? 'text-[#00ff9c]' : 'text-[#ff4b4b]'}`}>
            {sessionPnL >= 0 ? '+' : ''}${sessionPnL.toFixed(2)}
          </div>
        </div>
        <div className="bg-black/20 p-3 rounded-md border border-[#27272a]">
          <div className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider">Win Rate</div>
          <div className="mt-1 font-mono text-[18px] font-bold text-[#e4e4e7] tabular-nums">{winRate.toFixed(1)}%</div>
        </div>
        <div className="bg-black/20 p-3 rounded-md border border-[#27272a]">
          <div className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider">W / L</div>
          <div className="mt-1 font-mono text-[16px] font-bold text-[#e4e4e7] tabular-nums">
            <span className="text-[#00ff9c]">{wins}</span> / <span className="text-[#ff4b4b]">{losses}</span>
          </div>
        </div>
        <div className="bg-black/20 p-3 rounded-md border border-[#27272a]">
          <div className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider">TP / SL</div>
          <div className="mt-1 font-mono text-[12px] font-bold tabular-nums">
            <span className="text-[#00ff9c]">+${takeProfit}</span>{' '}
            <span className="text-[#52525b]">/</span>{' '}
            <span className="text-[#ff4b4b]">-${stopLoss}</span>
          </div>
        </div>
      </div>

      {/* Live Next Stake Indicator */}
      <div className={`p-3 rounded-md border flex items-center justify-between font-mono ${
        isInRecovery
          ? 'bg-[#ffb000]/10 border-[#ffb000]/40'
          : 'bg-black/20 border-[#27272a]'
      }`}>
        <div>
          <div className="text-[10px] uppercase text-[#a1a1aa] font-semibold tracking-wider">
            Next Stake
          </div>
          {isInRecovery && (
            <div className="text-[10px] font-bold text-[#ffb000] uppercase mt-0.5">
              Recovery Active
            </div>
          )}
        </div>
        <div className={`text-[18px] font-bold tabular-nums ${
          isInRecovery ? 'text-[#ffb000]' : 'text-[#00ff9c]'
        }`}>
          ${currentStake.toFixed(2)}
        </div>
      </div>

      {/* Communities */}
      <div className="pt-3 border-t border-[#27272a] space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[#a1a1aa]">Join Community</span>
          <button
            type="button"
            onClick={() => openCommunityModal(true)}
            className="text-[11px] text-[#71717a] hover:text-[#e4e4e7] underline underline-offset-2 cursor-pointer"
          >
            {whatsappUrl || telegramUrl ? 'Edit Links' : 'Set Links'}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {whatsappUrl ? (
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-[#25D366]/35 bg-[#25D366]/10 hover:bg-[#25D366]/20 text-[#25D366] text-xs font-semibold whitespace-nowrap transition-colors"
            >
              <WhatsAppIcon size={14} />
              <span>WhatsApp</span>
              <ExternalLink size={11} />
            </a>
          ) : (
            <button
              type="button"
              onClick={() => openCommunityModal(true)}
              className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-[#27272a] bg-black/20 hover:border-[#25D366]/50 text-[#e4e4e7] hover:text-[#25D366] text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
            >
              <WhatsAppIcon size={14} />
              <span>WhatsApp</span>
            </button>
          )}

          {telegramUrl ? (
            <a
              href={telegramUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-[#38bdf8]/35 bg-[#38bdf8]/10 hover:bg-[#38bdf8]/20 text-[#38bdf8] text-xs font-semibold whitespace-nowrap transition-colors"
            >
              <TelegramIcon size={14} />
              <span>Telegram</span>
              <ExternalLink size={11} />
            </a>
          ) : (
            <button
              type="button"
              onClick={() => openCommunityModal(true)}
              className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-[#27272a] bg-black/20 hover:border-[#38bdf8]/50 text-[#e4e4e7] hover:text-[#38bdf8] text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
            >
              <TelegramIcon size={14} />
              <span>Telegram</span>
            </button>
          )}
        </div>
      </div>

      <button 
        type="button"
        onClick={saveAndResetSession}
        className="w-full mt-auto py-2 text-[10px] font-mono uppercase tracking-widest text-[#a1a1aa] border border-[#27272a] rounded bg-black/20 hover:bg-[#27272a] hover:text-[#e4e4e7] transition-colors cursor-pointer"
      >
        Reset Session
      </button>
    </div>
  );
}

