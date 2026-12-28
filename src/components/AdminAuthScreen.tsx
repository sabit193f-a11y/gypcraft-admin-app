import { useState, type FormEvent } from 'react';
import {
  GoogleAuthProvider,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
} from 'firebase/auth';
import { Copy, Eye, EyeOff, Loader2, LogOut, ShieldAlert, Check } from 'lucide-react';
import { auth, FIREBASE_PROJECT_ID, FIRESTORE_DATABASE_ID } from '../services/firebase';
import { BrandLogo } from './BrandLogo';

interface AdminAuthScreenProps {
  unauthorizedUser?: { uid: string; email: string | null; revoked: boolean } | null;
  onSignOut?: () => Promise<void>;
}

function mapAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Invalid email or password. Please check your admin credentials.';
  }
  if (code === 'auth/invalid-email') {
    return 'Please enter a valid email address.';
  }
  if (code === 'auth/missing-password') {
    return 'Please enter your password.';
  }
  if (code === 'auth/user-disabled') {
    return 'This account has been disabled in Firebase Authentication.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many failed attempts. Please wait a moment and try again.';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Google sign-in popup was closed before finishing.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Google sign-in popup was blocked by your browser. Please allow popups and try again.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This domain is not authorized in Firebase Authentication settings.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error. Please check your internet connection.';
  }
  return err instanceof Error ? err.message : 'Unable to sign in right now.';
}

export function AdminAuthScreen({ unauthorizedUser, onSignOut }: AdminAuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'forgot'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState(false);

  const handleCopyUid = async () => {
    if (!unauthorizedUser?.uid) return;
    try {
      await navigator.clipboard.writeText(unauthorizedUser.uid);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleForgot = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setNotice('Password reset link sent to your email.');
      setMode('login');
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  if (unauthorizedUser) {
    return (
      <div className="min-h-dvh bg-[#FAF7F2] flex items-center justify-center p-4 sm:p-6">
        <div className="max-w-lg w-full bg-white border border-[#E5DDD0] rounded-2xl p-6 sm:p-8 space-y-6 gc-page-in">
          <div className="flex items-center gap-3">
            <BrandLogo size="md" />
            <div>
              <p className="font-display text-xl font-semibold text-[#1B4332]">GypCraft Admin</p>
              <p className="text-xs text-[#5A665F]">Authorization Required</p>
            </div>
          </div>

          <div className="rounded-xl border border-[#F2C9C5] bg-[#FEF4F3] p-4 flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-[#B42318] shrink-0 mt-0.5" />
            <div className="space-y-1 text-sm">
              <p className="font-semibold text-[#912018]">
                {unauthorizedUser.revoked ? 'This account is suspended' : 'Access denied — not an authorized admin'}
              </p>
              <p className="text-[#5A665F] leading-relaxed">
                {unauthorizedUser.revoked
                  ? 'This user ID is currently listed in revokedUsers and cannot access the admin console.'
                  : 'Admin privileges are strictly verified against the /admins/{uid} collection. This app never grants admin access from the browser.'}
              </p>
            </div>
          </div>

          {!unauthorizedUser.revoked && (
            <div className="space-y-2.5 text-sm">
              <p className="font-medium text-[#1A241E]">Signed in as {unauthorizedUser.email || 'Unknown user'}</p>
              <div className="flex items-center gap-2 rounded-xl border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2.5">
                <code className="text-xs text-[#1A241E] flex-1 break-all select-text">{unauthorizedUser.uid}</code>
                <button
                  type="button"
                  onClick={() => void handleCopyUid()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-[#D8CEBE] text-xs font-medium text-[#1B4332] hover:bg-[#E8F0EC] whitespace-nowrap shrink-0"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy UID'}
                </button>
              </div>
              <p className="text-xs text-[#5A665F] leading-relaxed">
                To authorize this account, create document <span className="font-medium text-[#1A241E]">/admins/{unauthorizedUser.uid}</span> in Firestore database <span className="font-medium text-[#1A241E] break-all">{FIRESTORE_DATABASE_ID}</span> (project <span className="font-medium text-[#1A241E]">{FIREBASE_PROJECT_ID}</span>) with fields <code className="text-[11px] bg-[#F2ECE1] px-1 py-0.5 rounded">uid</code> and <code className="text-[11px] bg-[#F2ECE1] px-1 py-0.5 rounded">role: &quot;admin&quot;</code>, then sign in again.
              </p>
            </div>
          )}

          <button
            type="button"
            onClick={() => void onSignOut?.()}
            className="w-full min-h-[44px] rounded-xl bg-[#1B4332] text-white text-sm font-semibold hover:bg-[#133024] transition-colors flex items-center justify-center gap-2"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[#FAF7F2] flex flex-col lg:flex-row">
      {/* Left Brand Showcase (Desktop) */}
      <aside className="hidden lg:flex lg:w-[44%] xl:w-[46%] bg-[#1B4332] text-[#FAF7F2] p-12 flex-col justify-between relative overflow-hidden">
        <div className="flex items-center gap-3.5">
          <BrandLogo size="md" />
          <span className="font-display text-2xl font-semibold tracking-tight">GypCraft Admin</span>
        </div>

        <div className="space-y-6 max-w-md">
          <h1 className="font-display text-4xl xl:text-5xl font-semibold leading-[1.12] text-balance">
            Manage stores, supply, payments & sales in one ledger.
          </h1>
          <p className="text-[#D9E5DF] text-[15px] leading-relaxed">
            Connected directly to your shared GypCraft Store Owner database so stock supplies, offline payment confirmations, catalog prices, and account controls stay instantly in sync.
          </p>
          <div className="pt-4 border-t border-white/15 grid grid-cols-3 gap-4 text-sm">
            <div>
              <p className="font-semibold text-[#DFC99B] tabular-nums">11</p>
              <p className="text-[#C8DBD2] text-xs mt-0.5">Core products</p>
            </div>
            <div>
              <p className="font-semibold text-[#DFC99B]">BDT (৳)</p>
              <p className="text-[#C8DBD2] text-xs mt-0.5">Wholesale & retail</p>
            </div>
            <div>
              <p className="font-semibold text-[#DFC99B]">Atomic</p>
              <p className="text-[#C8DBD2] text-xs mt-0.5">Safe transactions</p>
            </div>
          </div>
        </div>

        <p className="text-xs text-[#A8C2B5]">
          GypCraft Studio Operations · Restricted Admin Console
        </p>
      </aside>

      {/* Right Sign-In Form */}
      <main className="flex-1 flex items-center justify-center p-5 sm:p-8 lg:p-12">
        <div className="w-full max-w-[420px] space-y-6 gc-page-in">
          <div className="flex lg:hidden items-center gap-3">
            <BrandLogo size="md" />
            <div>
              <p className="font-display text-xl font-semibold text-[#1B4332]">GypCraft Admin</p>
              <p className="text-xs text-[#5A665F]">Operations Console</p>
            </div>
          </div>

          <div className="space-y-1.5">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#1A241E]">
              {mode === 'login' ? 'Admin sign in' : 'Reset password'}
            </h2>
            <p className="text-sm text-[#5A665F]">
              {mode === 'login'
                ? 'Sign in with an authorized GypCraft administrator account.'
                : 'We will send a password reset link to your admin email.'}
            </p>
          </div>

          <div className="bg-white border border-[#E5DDD0] rounded-2xl p-6 space-y-5">
            {error && (
              <div role="alert" className="rounded-xl bg-[#FEF4F3] border border-[#F2C9C5] px-3.5 py-2.5 text-sm text-[#912018]">
                {error}
              </div>
            )}
            {notice && (
              <div role="status" className="rounded-xl bg-[#E8F0EC] border border-[#BDD4C7] px-3.5 py-2.5 text-sm text-[#1B4332]">
                {notice}
              </div>
            )}

            {mode === 'login' ? (
              <form onSubmit={handleLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="admin-email" className="block text-sm font-medium text-[#1A241E]">
                    Email Address
                  </label>
                  <input
                    id="admin-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@gypcraft.com"
                    className="w-full min-h-[44px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3.5 text-sm text-[#1A241E] focus:outline-none focus:ring-2 focus:ring-[#1B4332]/25 focus:border-[#1B4332]"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="admin-password" className="block text-sm font-medium text-[#1A241E]">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setError('');
                        setNotice('');
                        setMode('forgot');
                      }}
                      className="text-xs font-medium text-[#1B4332] hover:underline"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="admin-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full min-h-[44px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] pl-3.5 pr-11 text-sm text-[#1A241E] focus:outline-none focus:ring-2 focus:ring-[#1B4332]/25 focus:border-[#1B4332]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-[#5A665F] hover:text-[#1A241E]"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full min-h-[46px] rounded-xl bg-[#1B4332] text-white text-sm font-semibold hover:bg-[#133024] disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
                >
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                  Sign In to Admin
                </button>
              </form>
            ) : (
              <form onSubmit={handleForgot} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="reset-email" className="block text-sm font-medium text-[#1A241E]">
                    Email Address
                  </label>
                  <input
                    id="reset-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@gypcraft.com"
                    className="w-full min-h-[44px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3.5 text-sm text-[#1A241E] focus:outline-none focus:ring-2 focus:ring-[#1B4332]/25 focus:border-[#1B4332]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full min-h-[46px] rounded-xl bg-[#1B4332] text-white text-sm font-semibold hover:bg-[#133024] disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
                >
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                  Send Reset Link
                </button>
                <button
                  type="button"
                  onClick={() => setMode('login')}
                  className="w-full py-2 text-sm font-medium text-[#5A665F] hover:text-[#1A241E]"
                >
                  Back to sign in
                </button>
              </form>
            )}

            {mode === 'login' && (
              <>
                <div className="flex items-center gap-3 text-xs text-[#7D8780]">
                  <span className="h-px flex-1 bg-[#E5DDD0]" />
                  <span>or</span>
                  <span className="h-px flex-1 bg-[#E5DDD0]" />
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleGoogleSignIn()}
                  className="w-full min-h-[44px] rounded-xl border border-[#D8CEBE] bg-white text-[#1A241E] text-sm font-semibold hover:bg-[#FAF7F2] disabled:opacity-60 transition-colors flex items-center justify-center gap-2.5"
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                  </svg>
                  Continue with Google
                </button>
              </>
            )}
          </div>

          <p className="text-xs text-[#5A665F] text-center">
            Admin access is verified securely through <code className="text-[11px]">/admins/{'{uid}'}</code>.
          </p>
        </div>
      </main>
    </div>
  );
}
