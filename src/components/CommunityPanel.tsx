import React, { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Link2, Users, X } from 'lucide-react';
import { useStore } from '../store/useStore';

export function WhatsAppIcon({ size = 16, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M3 21l1.65-3.8a9 9 0 1 1 3.4 2.9L3 21" />
      <path d="M9 10a.5.5 0 0 0 1 0V9a.5.5 0 0 0-1 0v1a5 5 0 0 0 5 5h1a.5.5 0 0 0 0-1h-1a.5.5 0 0 0 0 1" />
    </svg>
  );
}

export function TelegramIcon({ size = 16, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M21.5 4.5 2.5 11.8l6.6 2.3 2.5 6.4 3.2-4 4.8 3.5L21.5 4.5Z" />
      <path d="m9.1 14.1 8.8-6.4" />
    </svg>
  );
}

export function sanitizeCommunityUrl(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const withProtocol = /^(https?:\/\/|tg:\/\/|whatsapp:\/\/)/i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const parsed = new URL(withProtocol);
    if (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'tg:' ||
      parsed.protocol === 'whatsapp:'
    ) {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function CommunityPanel() {
  const [isOpen, setIsOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'whatsapp' | 'telegram' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const settings = useStore((state) => state.settings);
  const setSettings = useStore((state) => state.setSettings);

  const whatsappUrl = sanitizeCommunityUrl(settings.whatsappCommunityUrl);
  const telegramUrl = sanitizeCommunityUrl(settings.telegramCommunityUrl);

  const [whatsappInput, setWhatsappInput] = useState(settings.whatsappCommunityUrl || '');
  const [telegramInput, setTelegramInput] = useState(settings.telegramCommunityUrl || '');

  useEffect(() => {
    const handleOpen = (ev: Event) => {
      const customEv = ev as CustomEvent<{ edit?: boolean }>;
      setIsOpen(true);
      if (customEv.detail?.edit) {
        setIsEditing(true);
      }
    };
    window.addEventListener('open_community_modal', handleOpen);
    return () => window.removeEventListener('open_community_modal', handleOpen);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setWhatsappInput(settings.whatsappCommunityUrl || '');
    setTelegramInput(settings.telegramCommunityUrl || '');
    setErrorMsg(null);
    setSavedNotice(false);
    if (!whatsappUrl && !telegramUrl) {
      setIsEditing(true);
    }
  }, [isOpen, settings.whatsappCommunityUrl, settings.telegramCommunityUrl, whatsappUrl, telegramUrl]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  const handleCopy = async (platform: 'whatsapp' | 'telegram', url: string) => {
    if (!url || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedKey(platform);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Ignore clipboard permission denials
    }
  };

  const handleSaveLinks = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const rawWa = whatsappInput.trim();
    const rawTg = telegramInput.trim();
    const cleanWa = rawWa ? sanitizeCommunityUrl(rawWa) : '';
    const cleanTg = rawTg ? sanitizeCommunityUrl(rawTg) : '';

    if (rawWa && !cleanWa) {
      setErrorMsg('Enter a valid WhatsApp invite link (e.g. https://chat.whatsapp.com/...).');
      return;
    }
    if (rawTg && !cleanTg) {
      setErrorMsg('Enter a valid Telegram invite link (e.g. https://t.me/...).');
      return;
    }

    const nextSettings = {
      ...settings,
      whatsappCommunityUrl: cleanWa,
      telegramCommunityUrl: cleanTg,
    };

    setSettings({
      whatsappCommunityUrl: cleanWa,
      telegramCommunityUrl: cleanTg,
    });
    window.dispatchEvent(new CustomEvent('bot_settings_changed', { detail: nextSettings }));
    setIsEditing(false);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="px-2.5 py-1.5 text-[#a1a1aa] hover:text-[#e4e4e7] hover:bg-[#27272a] rounded transition-colors flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
        title="Join Trading Communities"
      >
        <Users size={15} />
        <span className="hidden md:inline">Community</span>
      </button>

      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="community-modal-title"
            className="bg-[#111114] border border-[#27272a] rounded-lg w-full max-w-xl shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#27272a]">
              <div className="flex items-center gap-2.5">
                <Users size={18} className="text-[#00ff9c]" />
                <div>
                  <h2 id="community-modal-title" className="text-sm font-bold text-[#e4e4e7] tracking-tight">
                    Trading Communities
                  </h2>
                  <p className="text-xs text-[#a1a1aa]">
                    Connect with fellow Deriv traders on WhatsApp or Telegram.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="text-[#a1a1aa] hover:text-[#e4e4e7] p-1 rounded cursor-pointer"
                aria-label="Close community dialog"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* WhatsApp Community */}
                <div className="p-4 rounded-md border border-[#27272a] bg-black/30 flex flex-col justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-[#25D366] font-semibold text-sm">
                      <WhatsAppIcon size={18} />
                      <span>WhatsApp</span>
                    </div>
                    <p className="text-xs text-[#a1a1aa] leading-relaxed">
                      Join the WhatsApp group for trade discussions, strategy presets, and session updates.
                    </p>
                  </div>

                  {whatsappUrl ? (
                    <div className="flex items-center gap-2">
                      <a
                        href={whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-[#25D366] hover:bg-[#20bd5a] text-[#09090b] font-bold text-xs whitespace-nowrap shrink-0 transition-colors"
                      >
                        <span>Join WhatsApp</span>
                        <ExternalLink size={13} />
                      </a>
                      <button
                        type="button"
                        onClick={() => handleCopy('whatsapp', whatsappUrl)}
                        className="px-2.5 py-2 rounded border border-[#27272a] bg-[#18181b] hover:bg-[#27272a] text-[#e4e4e7] text-xs cursor-pointer shrink-0"
                        title="Copy WhatsApp invite link"
                        aria-label="Copy WhatsApp invite link"
                      >
                        {copiedKey === 'whatsapp' ? (
                          <Check size={14} className="text-[#00ff9c]" />
                        ) : (
                          <Copy size={14} />
                        )}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setIsEditing(true)}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded border border-[#27272a] bg-[#18181b] hover:border-[#25D366]/60 text-[#a1a1aa] hover:text-[#e4e4e7] text-xs font-medium whitespace-nowrap cursor-pointer transition-colors"
                    >
                      <Link2 size={13} />
                      <span>Add WhatsApp Link</span>
                    </button>
                  )}
                </div>

                {/* Telegram Community */}
                <div className="p-4 rounded-md border border-[#27272a] bg-black/30 flex flex-col justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-[#38bdf8] font-semibold text-sm">
                      <TelegramIcon size={18} />
                      <span>Telegram</span>
                    </div>
                    <p className="text-xs text-[#a1a1aa] leading-relaxed">
                      Join the Telegram channel and chat for market alerts, backtest benchmarks, and support.
                    </p>
                  </div>

                  {telegramUrl ? (
                    <div className="flex items-center gap-2">
                      <a
                        href={telegramUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-[#38bdf8] hover:bg-[#22a8e4] text-[#09090b] font-bold text-xs whitespace-nowrap shrink-0 transition-colors"
                      >
                        <span>Join Telegram</span>
                        <ExternalLink size={13} />
                      </a>
                      <button
                        type="button"
                        onClick={() => handleCopy('telegram', telegramUrl)}
                        className="px-2.5 py-2 rounded border border-[#27272a] bg-[#18181b] hover:bg-[#27272a] text-[#e4e4e7] text-xs cursor-pointer shrink-0"
                        title="Copy Telegram invite link"
                        aria-label="Copy Telegram invite link"
                      >
                        {copiedKey === 'telegram' ? (
                          <Check size={14} className="text-[#00ff9c]" />
                        ) : (
                          <Copy size={14} />
                        )}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setIsEditing(true)}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded border border-[#27272a] bg-[#18181b] hover:border-[#38bdf8]/60 text-[#a1a1aa] hover:text-[#e4e4e7] text-xs font-medium whitespace-nowrap cursor-pointer transition-colors"
                    >
                      <Link2 size={13} />
                      <span>Add Telegram Link</span>
                    </button>
                  )}
                </div>
              </div>

              {savedNotice && (
                <div className="text-xs font-mono text-[#00ff9c] bg-[#00ff9c]/10 border border-[#00ff9c]/30 rounded px-3 py-2">
                  Community invite links updated.
                </div>
              )}

              <div className="pt-2 border-t border-[#27272a]">
                {!isEditing ? (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-[#71717a]">
                      {whatsappUrl || telegramUrl
                        ? 'Need to point these buttons to a different group or channel?'
                        : 'Paste your WhatsApp or Telegram community invite links to activate one-click joining.'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsEditing(true)}
                      className="text-xs font-medium text-[#e4e4e7] hover:text-[#00ff9c] whitespace-nowrap shrink-0 underline underline-offset-4 cursor-pointer"
                    >
                      Configure Links
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleSaveLinks} className="space-y-3 pt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label
                          htmlFor="whatsapp-invite-input"
                          className="text-[11px] font-medium text-[#a1a1aa] block"
                        >
                          WhatsApp Invite URL
                        </label>
                        <input
                          id="whatsapp-invite-input"
                          type="text"
                          value={whatsappInput}
                          onChange={(e) => setWhatsappInput(e.target.value)}
                          placeholder="https://chat.whatsapp.com/..."
                          className="w-full bg-[#18181b] border border-[#27272a] text-[#e4e4e7] placeholder-[#52525b] px-3 py-2 rounded text-xs font-mono outline-none focus:border-[#25D366]"
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor="telegram-invite-input"
                          className="text-[11px] font-medium text-[#a1a1aa] block"
                        >
                          Telegram Invite URL
                        </label>
                        <input
                          id="telegram-invite-input"
                          type="text"
                          value={telegramInput}
                          onChange={(e) => setTelegramInput(e.target.value)}
                          placeholder="https://t.me/..."
                          className="w-full bg-[#18181b] border border-[#27272a] text-[#e4e4e7] placeholder-[#52525b] px-3 py-2 rounded text-xs font-mono outline-none focus:border-[#38bdf8]"
                        />
                      </div>
                    </div>

                    {errorMsg && (
                      <p className="text-xs text-[#ff4b4b] font-mono">{errorMsg}</p>
                    )}

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setIsEditing(false);
                          setErrorMsg(null);
                        }}
                        className="px-3 py-1.5 text-xs text-[#a1a1aa] hover:text-[#e4e4e7] rounded cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-1.5 bg-[#00ff9c] hover:bg-[#00e68a] text-[#09090b] font-bold text-xs rounded whitespace-nowrap cursor-pointer transition-colors"
                      >
                        Save Links
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
