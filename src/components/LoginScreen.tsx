import {AlertCircle, Eye, EyeOff, Lock, ShieldCheck, User} from 'lucide-react';
import {useState} from 'react';
import {loginApi, setupAdminApi} from '../lib/apiClient';
import type {AuthLoginResponse} from '../types/agronomy';

interface LoginScreenProps {
  needsAdminSetup: boolean;
  onAuthenticated: (auth: AuthLoginResponse) => void;
  sessionNotice?: string | null;
}

export function LoginScreen({
  needsAdminSetup,
  onAuthenticated,
  sessionNotice,
}: LoginScreenProps) {
  const [username, setUsername] = useState(needsAdminSetup ? 'admin' : '');
  const [displayName, setDisplayName] = useState(
    needsAdminSetup ? 'Administrator' : ''
  );
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedUsername = username.trim();
    if (!trimmedUsername) {
      setError('Please enter your username.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    if (needsAdminSetup) {
      if (password.length < 8) {
        setError('Admin password must be at least 8 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const response = needsAdminSetup
        ? await setupAdminApi({
            username: trimmedUsername,
            displayName: displayName.trim() || trimmedUsername,
            password,
          })
        : await loginApi({
            username: trimmedUsername,
            password,
          });
      onAuthenticated(response);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to sign in. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F8FAFC] px-4 py-12 text-[#0F172A]">
      <div className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-8 shadow-sm">
        {/* Brand Header: Cosmic Crisp Logo + Name */}
        <div className="flex flex-col items-center text-center">
          <div className="flex items-center gap-3">
            <img
              src="/icon.svg"
              alt="Cosmic Crisp logo"
              className="h-11 w-11 rounded-xl shrink-0"
            />
            <span className="font-display text-2xl font-extrabold tracking-tight text-[#0F172A]">
              Cosmic Crisp
            </span>
          </div>
          <p className="mt-2 text-sm text-[#475569]">
            {needsAdminSetup
              ? 'First-run setup · Create the initial administrator account'
              : 'Space-to-Soil Crop, Irrigation & Pest Advisor'}
          </p>
        </div>

        {needsAdminSetup && (
          <div className="mt-6 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-[#F0FDF4] px-3.5 py-3 text-xs text-[#166534]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#15803D]" aria-hidden="true" />
            <p className="leading-relaxed">
              No administrator account exists yet. Claim the initial Admin login below to unlock workspace access and manage user accounts.
            </p>
          </div>
        )}

        {!needsAdminSetup && sessionNotice && (
          <div
            role="status"
            className="mt-6 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900"
          >
            {sessionNotice}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {needsAdminSetup && (
            <div>
              <label
                htmlFor="setup-display-name"
                className="block text-xs font-semibold uppercase tracking-wide text-[#475569]"
              >
                Display Name
              </label>
              <input
                id="setup-display-name"
                type="text"
                autoComplete="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Administrator"
                className="mt-1.5 min-h-[42px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#15803D] focus:outline-none"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="login-username"
              className="block text-xs font-semibold uppercase tracking-wide text-[#475569]"
            >
              Username
            </label>
            <div className="relative mt-1.5">
              <User
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]"
                aria-hidden="true"
              />
              <input
                id="login-username"
                type="text"
                autoComplete="username"
                autoFocus
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter username"
                className="min-h-[42px] w-full rounded-lg border border-[#CBD5E1] bg-white pl-10 pr-3.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#15803D] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="block text-xs font-semibold uppercase tracking-wide text-[#475569]"
            >
              Password
            </label>
            <div className="relative mt-1.5">
              <Lock
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]"
                aria-hidden="true"
              />
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={needsAdminSetup ? 'new-password' : 'current-password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  needsAdminSetup ? 'Minimum 8 characters' : 'Enter password'
                }
                className="min-h-[42px] w-full rounded-lg border border-[#CBD5E1] bg-white pl-10 pr-10 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#15803D] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {needsAdminSetup && (
            <div>
              <label
                htmlFor="setup-confirm-password"
                className="block text-xs font-semibold uppercase tracking-wide text-[#475569]"
              >
                Confirm Password
              </label>
              <div className="relative mt-1.5">
                <Lock
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]"
                  aria-hidden="true"
                />
                <input
                  id="setup-confirm-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="min-h-[42px] w-full rounded-lg border border-[#CBD5E1] bg-white pl-10 pr-3.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#15803D] focus:outline-none"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="mt-2 min-h-[44px] w-full rounded-lg bg-[#15803D] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#166534] disabled:opacity-60 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803D]"
          >
            {submitting
              ? needsAdminSetup
                ? 'Creating Administrator...'
                : 'Signing In...'
              : needsAdminSetup
              ? 'Create Admin Account'
              : 'Log In'}
          </button>
        </form>

        <p className="mt-6 border-t border-[#E2E8F0] pt-4 text-center text-xs text-[#64748B]">
          {needsAdminSetup
            ? 'This one-time setup locks automatically after the first administrator is created.'
            : 'Accounts are provisioned by your workspace administrator.'}
        </p>
      </div>
    </div>
  );
}
