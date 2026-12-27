import { useEffect, useState, type ReactNode } from 'react';
import { AlertCircle, Delete, Lock, LogOut, ShieldCheck } from 'lucide-react';
import { clearAdminPin, isAdminPinLockEnabled, readAdminPin, saveAdminPin, verifyAdminPin } from '../utils/adminPin';

const MAX_ATTEMPTS = 5;
const LOCK_SECONDS = 30;

interface AdminPinGateProps {
  uid: string;
  onSignOut: () => void;
  children: ReactNode;
}

export function AdminPinGate({ uid, onSignOut, children }: AdminPinGateProps) {
  const [ready, setReady] = useState(false);
  const [lockEnabled, setLockEnabled] = useState(true);
  const [unlocked, setUnlocked] = useState(false);
  const [digits, setDigits] = useState('');
  const [confirmDigits, setConfirmDigits] = useState('');
  const [step, setStep] = useState<'enter' | 'create' | 'confirm'>('enter');
  const [attempts, setAttempts] = useState(0);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const syncLockSetting = () => {
      const enabled = isAdminPinLockEnabled(uid);
      setLockEnabled(enabled);
      if (!enabled) {
        setUnlocked(true);
        setDigits('');
        setError('');
      } else {
        setUnlocked(false);
        setStep(readAdminPin(uid) ? 'enter' : 'create');
      }
      setReady(true);
    };
    syncLockSetting();
    window.addEventListener('gypcraft-admin-lock-setting-changed', syncLockSetting);
    return () => window.removeEventListener('gypcraft-admin-lock-setting-changed', syncLockSetting);
  }, [uid]);

  useEffect(() => {
    const lock = () => {
      if (!isAdminPinLockEnabled(uid)) return;
      setUnlocked(false);
      setDigits('');
      setError('');
      setStep('enter');
    };
    window.addEventListener('gypcraft-admin-lock', lock);
    return () => window.removeEventListener('gypcraft-admin-lock', lock);
  }, [uid]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => setCooldown((v) => Math.max(0, v - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const acceptDigit = async (digit: string) => {
    if (busy || cooldown > 0 || digits.length >= 6) return;
    const next = digits + digit;
    setDigits(next);
    setError('');
    if (next.length !== 6) return;
    setBusy(true);
    try {
      if (step === 'create') {
        setConfirmDigits(next);
        setDigits('');
        setStep('confirm');
      } else if (step === 'confirm') {
        if (next !== confirmDigits) {
          setError('PINs do not match. Create your PIN again.');
          setDigits('');
          setConfirmDigits('');
          setStep('create');
        } else {
          await saveAdminPin(uid, next);
          setUnlocked(true);
          setDigits('');
        }
      } else {
        const valid = await verifyAdminPin(uid, next);
        if (valid) {
          setAttempts(0);
          setUnlocked(true);
          setDigits('');
        } else {
          const count = attempts + 1;
          setAttempts(count);
          setDigits('');
          if (count >= MAX_ATTEMPTS) {
            setAttempts(0);
            setCooldown(LOCK_SECONDS);
            setError(`Too many incorrect attempts. Try again in ${LOCK_SECONDS} seconds.`);
          } else {
            setError(`Incorrect PIN. ${MAX_ATTEMPTS - count} attempts remaining.`);
          }
        }
      }
    } catch {
      setDigits('');
      setError('Could not save or verify the PIN. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const title = step === 'create' ? 'Create Admin PIN' : step === 'confirm' ? 'Confirm your PIN' : 'Enter Admin PIN';
  const subtitle = step === 'create'
    ? 'Set a 6-digit PIN to enable App Lock.'
    : step === 'confirm'
      ? 'Enter the same 6 digits again.'
      : 'Enter your PIN to unlock.';

  if (!ready) return null;
  if (!lockEnabled || unlocked) return <>{children}</>;
  return (
    <div className="fixed inset-0 z-[100] bg-[#FAF7F2] flex items-center justify-center p-4">
      <section className="w-full max-w-sm rounded-2xl border border-[#E5DDD0] bg-white p-6 text-center shadow-xl space-y-5">
        <div className="mx-auto w-12 h-12 rounded-2xl bg-[#E8F0EC] text-[#1B4332] flex items-center justify-center"><ShieldCheck className="w-6 h-6" /></div>
        <div><h1 className="text-xl font-semibold text-[#1A241E]">{title}</h1><p className="mt-1 text-sm text-[#5A665F]">{subtitle}</p></div>
        <div className="flex justify-center gap-3" aria-label={`${digits.length} of 6 digits entered`}>
          {Array.from({length:6},(_,i)=><span key={i} className={`w-3.5 h-3.5 rounded-full border ${i<digits.length?'bg-[#1B4332] border-[#1B4332]':'bg-[#FAF7F2] border-[#C9BFA9]'}`} />)}
        </div>
        {error && <p role="alert" className="text-xs text-[#8B2E1E] flex items-center justify-center gap-1"><AlertCircle className="w-4 h-4"/>{error}</p>}
        {cooldown > 0 && <p className="text-sm text-[#8B2E1E]">Try again in {cooldown}s</p>}
        <div className="grid grid-cols-3 gap-3 max-w-[260px] mx-auto">
          {['1','2','3','4','5','6','7','8','9'].map(n=><button key={n} type="button" disabled={busy||cooldown>0} onClick={()=>void acceptDigit(n)} className="h-14 rounded-xl border border-[#E5DDD0] bg-[#FAF7F2] text-xl font-semibold text-[#1A241E] disabled:opacity-50">{n}</button>)}
          <span className="h-14 flex items-center justify-center text-[#B68D40]"><Lock className="w-5 h-5"/></span>
          <button type="button" disabled={busy||cooldown>0} onClick={()=>void acceptDigit('0')} className="h-14 rounded-xl border border-[#E5DDD0] bg-[#FAF7F2] text-xl font-semibold text-[#1A241E] disabled:opacity-50">0</button>
          <button type="button" disabled={busy||cooldown>0||digits.length===0} onClick={()=>setDigits(v=>v.slice(0,-1))} aria-label="Delete last digit" className="h-14 rounded-xl border border-[#E5DDD0] bg-[#FAF7F2] flex items-center justify-center"><Delete className="w-5 h-5"/></button>
        </div>
        <button type="button" onClick={() => { clearAdminPin(uid); onSignOut(); }} className="inline-flex items-center gap-2 text-xs font-semibold text-[#5A665F]"><LogOut className="w-4 h-4"/>Forgot PIN? Sign out & recover</button>
      </section>
    </div>
  );
}