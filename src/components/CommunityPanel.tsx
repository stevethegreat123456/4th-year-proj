import React, { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Link2, Users, X } from 'lucide-react';
import { useStore } from '../store/useStore';

export function WhatsAppIcon({ size = 16, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.816 9.816 0 0 0 12.04 2zm5.82 14.12c-.24.68-1.41 1.3-1.95 1.38-.51.08-1.15.11-1.85-.11-.43-.14-.98-.32-1.69-.63-2.98-1.29-4.92-4.29-5.07-4.49-.15-.2-1.21-1.61-1.21-3.07 0-1.46.77-2.18 1.04-2.48.27-.3.59-.38.79-.38.2 0 .4 0 .57.01.18.01.43-.07.67.51.24.59.84 2.04.91 2.19.07.15.12.32.02.52-.1.2-.15.32-.3.5-.15.18-.31.4-.45.54-.15.15-.3.31-.13.61.18.3.78 1.29 1.68 2.09 1.15 1.03 2.12 1.35 2.42 1.5.3.15.47.13.65-.07.18-.2.74-.86.94-1.16.2-.3.4-.25.67-.15.27.1 1.73.82 2.03.96.3.15.5.22.57.35.07.13.07.75-.17 1.43z" />
    </svg>
  );
}

export function TelegramIcon({ size = 16, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M9.78 18.65l.28-4.23 7.68-6.92c.34-.31-.07-.46-.52-.19L7.74 13.3 3.64 12c-.88-.25-.89-.86.2-1.3l15.97-6.16c.73-.33 1.43.18 1.15 1.3l-2.72 12.81c-.19.91-.74 1.13-1.5.71L12.6 16.3l-1.99 1.93c-.23.23-.42.42-.83.42z" />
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

  const headerBtnClass =
    'inline-flex items-center justify-center w-8 h-8 rounded-lg bg-surface-container border border-outline text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-colors duration-150 cursor-pointer shrink-0';

  return (
    <>
      <div className="flex items-center gap-2 shrink-0">
        {whatsappUrl ? (
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="WhatsApp Community"
            title="Join WhatsApp Community"
            className={headerBtnClass}
          >
            <WhatsAppIcon size={16} />
          </a>
        ) : (
          <button
            type="button"
            onClick={() => setIsOpen(true)}
            aria-label="WhatsApp Community"
            title="WhatsApp Community"
            className={headerBtnClass}
          >
            <WhatsAppIcon size={16} />
          </button>
        )}

        {telegramUrl ? (
          <a
            href={telegramUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Telegram Channel"
            title="Join Telegram Channel"
            className={headerBtnClass}
          >
            <TelegramIcon size={16} />
          </a>
        ) : (
          <button
            type="button"
            onClick={() => setIsOpen(true)}
            aria-label="Telegram Channel"
            title="Telegram Channel"
            className={headerBtnClass}
          >
            <TelegramIcon size={16} />
          </button>
        )}
      </div>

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
            className="bg-surface-container border border-outline rounded-xl w-full max-w-xl shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-outline">
              <div className="flex items-center gap-2.5">
                <Users size={18} className="text-secondary" />
                <div>
                  <h2 id="community-modal-title" className="text-sm font-semibold text-on-surface tracking-tight">
                    Trading Communities
                  </h2>
                  <p className="text-xs text-on-surface-variant">
                    Connect with fellow Deriv traders on WhatsApp or Telegram.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="text-on-surface-variant hover:text-on-surface p-1 rounded-lg hover:bg-surface-container-high cursor-pointer"
                aria-label="Close community dialog"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* WhatsApp Community */}
                <div className="p-4 rounded-xl border border-outline bg-surface flex flex-col justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-secondary font-semibold text-sm">
                      <WhatsAppIcon size={17} />
                      <span>WhatsApp</span>
                    </div>
                    <p className="text-xs text-on-surface-variant leading-relaxed">
                      Join the WhatsApp group for trade discussions, strategy presets, and session updates.
                    </p>
                  </div>

                  {whatsappUrl ? (
                    <div className="flex items-center gap-2">
                      <a
                        href={whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-secondary hover:opacity-90 text-on-secondary font-semibold text-xs whitespace-nowrap shrink-0 transition-opacity"
                      >
                        <span>Join WhatsApp</span>
                        <ExternalLink size={13} />
                      </a>
                      <button
                        type="button"
                        onClick={() => handleCopy('whatsapp', whatsappUrl)}
                        className="px-2.5 py-2 rounded-lg border border-outline bg-surface-container hover:bg-surface-container-high text-on-surface text-xs cursor-pointer shrink-0"
                        title="Copy WhatsApp invite link"
                        aria-label="Copy WhatsApp invite link"
                      >
                        {copiedKey === 'whatsapp' ? (
                          <Check size={14} className="text-secondary" />
                        ) : (
                          <Copy size={14} />
                        )}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setIsEditing(true)}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-outline bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface text-xs font-medium whitespace-nowrap cursor-pointer transition-colors"
                    >
                      <Link2 size={13} />
                      <span>Add WhatsApp Link</span>
                    </button>
                  )}
                </div>

                {/* Telegram Community */}
                <div className="p-4 rounded-xl border border-outline bg-surface flex flex-col justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-primary font-semibold text-sm">
                      <TelegramIcon size={17} />
                      <span>Telegram</span>
                    </div>
                    <p className="text-xs text-on-surface-variant leading-relaxed">
                      Join the Telegram channel and chat for market alerts, backtest benchmarks, and support.
                    </p>
                  </div>

                  {telegramUrl ? (
                    <div className="flex items-center gap-2">
                      <a
                        href={telegramUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-primary hover:opacity-90 text-on-primary font-semibold text-xs whitespace-nowrap shrink-0 transition-opacity"
                      >
                        <span>Join Telegram</span>
                        <ExternalLink size={13} />
                      </a>
                      <button
                        type="button"
                        onClick={() => handleCopy('telegram', telegramUrl)}
                        className="px-2.5 py-2 rounded-lg border border-outline bg-surface-container hover:bg-surface-container-high text-on-surface text-xs cursor-pointer shrink-0"
                        title="Copy Telegram invite link"
                        aria-label="Copy Telegram invite link"
                      >
                        {copiedKey === 'telegram' ? (
                          <Check size={14} className="text-secondary" />
                        ) : (
                          <Copy size={14} />
                        )}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setIsEditing(true)}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-outline bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface text-xs font-medium whitespace-nowrap cursor-pointer transition-colors"
                    >
                      <Link2 size={13} />
                      <span>Add Telegram Link</span>
                    </button>
                  )}
                </div>
              </div>

              {savedNotice && (
                <div className="text-xs font-mono text-secondary bg-secondary-container border border-secondary/30 rounded-lg px-3 py-2">
                  Community invite links updated.
                </div>
              )}

              <div className="pt-2 border-t border-outline">
                {!isEditing ? (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-on-surface-variant">
                      {whatsappUrl || telegramUrl
                        ? 'Need to point these buttons to a different group or channel?'
                        : 'Paste your WhatsApp or Telegram community invite links to activate one-click joining.'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsEditing(true)}
                      className="text-xs font-medium text-on-surface hover:text-primary whitespace-nowrap shrink-0 underline underline-offset-4 cursor-pointer"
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
                          className="text-[11px] font-medium text-on-surface-variant block"
                        >
                          WhatsApp Invite URL
                        </label>
                        <input
                          id="whatsapp-invite-input"
                          type="text"
                          value={whatsappInput}
                          onChange={(e) => setWhatsappInput(e.target.value)}
                          placeholder="https://chat.whatsapp.com/..."
                          className="w-full bg-surface border border-outline text-on-surface placeholder-on-surface-variant/60 px-3 py-2 rounded-lg text-xs font-mono outline-none focus:border-secondary"
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor="telegram-invite-input"
                          className="text-[11px] font-medium text-on-surface-variant block"
                        >
                          Telegram Invite URL
                        </label>
                        <input
                          id="telegram-invite-input"
                          type="text"
                          value={telegramInput}
                          onChange={(e) => setTelegramInput(e.target.value)}
                          placeholder="https://t.me/..."
                          className="w-full bg-surface border border-outline text-on-surface placeholder-on-surface-variant/60 px-3 py-2 rounded-lg text-xs font-mono outline-none focus:border-primary"
                        />
                      </div>
                    </div>

                    {errorMsg && (
                      <p className="text-xs text-error font-mono">{errorMsg}</p>
                    )}

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setIsEditing(false);
                          setErrorMsg(null);
                        }}
                        className="px-3 py-1.5 text-xs text-on-surface-variant hover:text-on-surface rounded-lg cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-1.5 bg-secondary hover:opacity-90 text-on-secondary font-semibold text-xs rounded-lg whitespace-nowrap cursor-pointer transition-opacity"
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
