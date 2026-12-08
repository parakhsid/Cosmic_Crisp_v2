import {Clock, Download, LogOut, X} from 'lucide-react';
import {useState} from 'react';
import {usePWAInstall} from '../hooks/usePWAInstall';
import {t} from '../i18n/translations';
import type {AuthUser, LanguageCode, NavTab} from '../types/agronomy';

interface TopBarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  lang: LanguageCode;
  alertCount: number;
  currentUser: AuthUser;
  onSignOut: () => void;
  signingOut: boolean;
  secondsRemaining: number | null;
  onExtendSession: () => void;
  extendingSession: boolean;
}

function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function TopBar({
  activeTab,
  onSelectTab,
  lang,
  alertCount,
  currentUser,
  onSignOut,
  signingOut,
  secondsRemaining,
  onExtendSession,
  extendingSession,
}: TopBarProps) {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const showExpiryWarning =
    secondsRemaining !== null && secondsRemaining > 0 && secondsRemaining <= 120;

  const navItems: Array<{id: NavTab; label: string}> = [
    {id: 'overview', label: t(lang, 'nav_overview')},
    {id: 'climate', label: t(lang, 'nav_climate')},
    {id: 'irrigation', label: t(lang, 'nav_irrigation')},
    {id: 'pest_disease', label: t(lang, 'nav_pest')},
    {
      id: 'alerts',
      label:
        alertCount > 0 ? `${t(lang, 'nav_alerts')} (${alertCount})` : t(lang, 'nav_alerts'),
    },
    {id: 'log', label: t(lang, 'nav_log')},
  ];

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 md:h-16 max-w-7xl items-center justify-between gap-4 lg:gap-6 px-4 sm:px-6 lg:px-8">
          {/* Zone 1: Main Cosmic Crisp Logo & Wordmark */}
          <button
            type="button"
            onClick={() => onSelectTab('overview')}
            className="inline-flex items-center gap-2.5 font-display text-xl font-extrabold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803D]"
          >
            <img
              src="/icon.svg"
              alt="Cosmic Crisp logo"
              className="h-8 w-8 rounded-lg shrink-0"
            />
            <span>Cosmic Crisp</span>
          </button>

          {/* Zone 2: Single-line navigation links */}
          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-4 lg:gap-6 text-sm font-medium"
          >
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`relative py-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803D] ${
                    isActive
                      ? 'text-[#15803D] font-semibold'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  {item.label}
                  {isActive && (
                    <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#15803D]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Signed-in Identity, Optional PWA Install, & Prominent Logout */}
          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden xl:inline text-xs text-[#475569] whitespace-nowrap">
              <strong className="font-semibold text-[#0F172A]">
                {currentUser.displayName}
              </strong>
              <span aria-hidden="true"> · </span>
              <span>{currentUser.role === 'admin' ? 'Admin' : 'Farmer'}</span>
            </span>

            {!isInstalled && isInstallable && (
              <button
                type="button"
                onClick={install}
                className="hidden sm:inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#15803D] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#166534] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803D]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                {t(lang, 'btn_install_app')}
              </button>
            )}

            {!isInstalled && !isInstallable && isIOS && (
              <button
                type="button"
                onClick={() => setShowIOSGuide(true)}
                className="hidden sm:inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#15803D] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#166534] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803D]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                {t(lang, 'btn_install_app')}
              </button>
            )}

            <button
              type="button"
              onClick={onSignOut}
              disabled={signingOut}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm font-semibold text-[#0F172A] transition-colors hover:bg-[#F8FAFC] hover:border-[#94A3B8] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803D]"
            >
              <LogOut className="h-4 w-4 text-[#475569]" aria-hidden="true" />
              <span>{signingOut ? 'Logging out...' : 'Logout'}</span>
            </button>
          </div>
        </div>

        {/* 2-Minute Session Inactivity Warning Strip */}
        {showExpiryWarning && (
          <div
            role="alert"
            aria-live="polite"
            className="border-t border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]"
          >
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6 lg:px-8">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-medium">
                <Clock className="h-4 w-4 shrink-0 text-[#B45309]" aria-hidden="true" />
                <span>
                  Session expiring in{' '}
                  <strong className="font-mono-tabular font-bold text-[#78350F]">
                    {formatCountdown(secondsRemaining)}
                  </strong>{' '}
                  due to inactivity.
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onExtendSession}
                  disabled={extendingSession}
                  className="inline-flex min-h-[34px] items-center rounded-lg bg-[#15803D] px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-[#166534] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {extendingSession ? 'Extending...' : 'Stay Signed In'}
                </button>
                <button
                  type="button"
                  onClick={onSignOut}
                  disabled={signingOut}
                  className="inline-flex min-h-[34px] items-center rounded-lg border border-[#F59E0B] bg-white px-3 py-1 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#FEF3C7] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Log Out Now
                </button>
              </div>
            </div>
          </div>
        )}
      </header>

      {showIOSGuide && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-sm rounded-xl border border-[#E2E8F0] bg-white p-6">
            <div className="flex items-start justify-between gap-4">
              <h2 className="font-display text-lg font-bold text-[#0F172A]">
                {t(lang, 'btn_install_app')}
              </h2>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                aria-label="Close"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-[#475569] hover:bg-[#F1F5F9]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <ol className="mt-3 space-y-2 text-sm text-[#475569]">
              <li>1. Tap the Share button in Safari toolbar.</li>
              <li>2. Scroll down and choose Add to Home Screen.</li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="mt-5 w-full min-h-[44px] rounded-lg bg-[#15803D] px-4 py-2 text-sm font-semibold text-white hover:bg-[#166534]"
            >
              OK
            </button>
          </div>
        </div>
      )}
    </>
  );
}
