import { useEffect, useState } from 'react';
import { Bell, Download, KeyRound, Lock, Moon, ShieldCheck, Sun, UserRound, Unlock } from 'lucide-react';
import { isAdminPinLockEnabled, saveAdminPin, setAdminPinLockEnabled, verifyAdminPin } from '../utils/adminPin';
import { StoreResetSelection } from './StoreResetSelection';
import type { StoreAccount } from '../types/models';
import { LanguageSelector } from '../utils/language';
import { enableAdminPushAlerts, getPushPermissionStatus, type PushPermissionStatus } from '../services/messaging';
import { usePWAInstall } from '../hooks/usePWA';

type ThemeMode = 'light' | 'dark';

interface SettingsViewProps {
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  email: string;
  role: string;
  uid: string;
  stores: StoreAccount[];
  archivedStores: StoreAccount[];
}

export function SettingsView({ theme, onThemeChange, email, role, uid, stores, archivedStores }: SettingsViewProps) {
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinMessage, setPinMessage] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [lockEnabled, setLockEnabled] = useState(() => isAdminPinLockEnabled(uid));
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState('');
  const [pushStatus, setPushStatus] = useState<PushPermissionStatus>(() => getPushPermissionStatus());
  const { isInstallable, isInstalled, isIOS, promptInstall } = usePWAInstall();

  useEffect(() => {
    setLockEnabled(isAdminPinLockEnabled(uid));
  }, [uid]);

  const handlePinChange = async () => {
    setPinMessage('');
    if (!/^\d{6}$/.test(currentPin) || !/^\d{6}$/.test(newPin) || !/^\d{6}$/.test(confirmPin)) { setPinMessage('All PIN fields must contain 6 digits.'); return; }
    if (newPin !== confirmPin) { setPinMessage('New PINs do not match.'); return; }
    setPinBusy(true);
    try {
      if (!(await verifyAdminPin(uid, currentPin))) { setPinMessage('Current PIN is incorrect.'); return; }
      await saveAdminPin(uid, newPin);
      setCurrentPin(''); setNewPin(''); setConfirmPin(''); setPinMessage('PIN updated.');
    } catch { setPinMessage('Could not update PIN. Please try again.'); }
    finally { setPinBusy(false); }
  };

  const handleEnablePush = async () => {
    setPushBusy(true);
    setPushMessage('');
    try {
      setPushMessage(await enableAdminPushAlerts());
    } catch (error) {
      setPushMessage(error instanceof Error ? error.message : 'Could not enable Admin push alerts.');
    } finally {
      setPushStatus(getPushPermissionStatus());
      setPushBusy(false);
    }
  };

  const pushStatusMeta: Record<PushPermissionStatus, { label: string; className: string }> = {
    granted: { label: 'Allowed', className: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
    denied: { label: 'Blocked', className: 'bg-rose-50 text-rose-800 border-rose-200' },
    default: { label: 'Not enabled yet', className: 'bg-amber-50 text-amber-800 border-amber-200' },
    unsupported: { label: 'Not supported in this browser', className: 'bg-[#F2ECE1] text-[#5A665F] border-[#D8CEBE]' },
  };

  const toggleAppLock = async () => {
    setPinMessage('');
    setPinBusy(true);
    try {
      if (lockEnabled) {
        if (!/^\d{6}$/.test(currentPin) || !(await verifyAdminPin(uid, currentPin))) {
          setPinMessage('Enter your correct 6-digit PIN to disable App Lock.');
          return;
        }
        setAdminPinLockEnabled(uid, false);
        setLockEnabled(false);
        setCurrentPin('');
        setPinMessage('App Lock disabled.');
      } else {
        setAdminPinLockEnabled(uid, true);
        setLockEnabled(true);
        setPinMessage('App Lock enabled.');
      }
    } catch {
      setPinMessage('Could not update App Lock setting.');
    } finally {
      setPinBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div><h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1A241E]">Settings</h1></div>
      <LanguageSelector />

      <section className="max-w-2xl rounded-2xl border border-[#E5DDD0] bg-white p-5 sm:p-6 space-y-4">
        <h2 className="text-base font-semibold text-[#1A241E]">Appearance</h2>
        <div className="grid grid-cols-2 gap-3">
          <button type="button" aria-pressed={theme === 'light'} onClick={() => onThemeChange('light')} className={`min-h-24 rounded-xl border p-4 flex flex-col items-center justify-center gap-2 transition-colors ${theme === 'light' ? 'border-[#1B4332] bg-[#E8F0EC] text-[#1B4332]' : 'border-[#E5DDD0] bg-[#FAF7F2] text-[#5A665F]'}`}>
            <Sun className="w-5 h-5" /><span className="text-sm font-semibold">Light mode</span>
          </button>
          <button type="button" aria-pressed={theme === 'dark'} onClick={() => onThemeChange('dark')} className={`min-h-24 rounded-xl border p-4 flex flex-col items-center justify-center gap-2 transition-colors ${theme === 'dark' ? 'border-[#1B4332] bg-[#E8F0EC] text-[#1B4332]' : 'border-[#E5DDD0] bg-[#FAF7F2] text-[#5A665F]'}`}>
            <Moon className="w-5 h-5" /><span className="text-sm font-semibold">Dark mode</span>
          </button>
        </div>
      </section>

      <section className="max-w-2xl rounded-2xl border border-[#E5DDD0] bg-white p-5 sm:p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2"><Bell className="w-5 h-5 text-[#1B4332]" /><h2 className="text-base font-semibold text-[#1A241E]">Background Notifications</h2></div>
          <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${pushStatusMeta[pushStatus].className}`}>
            {pushStatusMeta[pushStatus].label}
          </span>
        </div>
        <p className="text-sm text-[#5A665F]">Enable alerts on this device for new store sales, store registrations, correction requests, and restock orders—even when the Admin App is closed.</p>
        <button type="button" disabled={pushBusy || pushStatus === 'unsupported'} onClick={() => void handleEnablePush()} className="rounded-xl bg-[#1B4332] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
          {pushBusy ? 'Enabling…' : 'Enable Admin Alerts'}
        </button>
        {pushStatus === 'denied' && (
          <p className="text-xs text-rose-700">Notifications are blocked by your browser. Open browser site settings and allow Notifications for this site.</p>
        )}
        {pushMessage && <p role="status" className="text-sm text-[#5A665F]">{pushMessage}</p>}
      </section>

      {!isInstalled && (isInstallable || isIOS) && (
        <section className="max-w-2xl rounded-2xl border border-[#E5DDD0] bg-white p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-2"><Download className="w-5 h-5 text-[#1B4332]" /><h2 className="text-base font-semibold text-[#1A241E]">Install Admin App</h2></div>
          <p className="text-sm text-[#5A665F]">Install GypCraft Admin on your device for faster access and offline support.</p>
          {isInstallable ? (
            <button type="button" onClick={() => void promptInstall()} className="inline-flex items-center gap-2 rounded-xl bg-[#1B4332] px-4 py-2.5 text-sm font-semibold text-white">
              <Download className="w-4 h-4" />
              Install App
            </button>
          ) : (
            <p className="text-xs text-[#5A665F]">On iPhone or iPad, tap Share in Safari and select &ldquo;Add to Home Screen&rdquo;.</p>
          )}
        </section>
      )}

      <section className="max-w-2xl rounded-2xl border border-[#E5DDD0] bg-white p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2"><ShieldCheck className="w-5 h-5 text-[#1B4332]" /><h2 className="text-base font-semibold text-[#1A241E]">App Lock</h2></div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm font-medium text-[#1A241E]">App Lock is {lockEnabled ? 'On' : 'Off'}</div>
          <button type="button" disabled={pinBusy} onClick={() => void toggleAppLock()} className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold disabled:opacity-50 ${lockEnabled ? 'border border-[#E5DDD0] text-[#1A241E]' : 'bg-[#1B4332] text-white'}`}>
            {lockEnabled ? <Unlock className="w-4 h-4"/> : <Lock className="w-4 h-4"/>}
            {lockEnabled ? 'Disable App Lock' : 'Enable App Lock'}
          </button>
        </div>
        <input aria-label="Current PIN" inputMode="numeric" maxLength={6} type="password" value={currentPin} onChange={e=>setCurrentPin(e.target.value.replace(/\D/g,'').slice(0,6))} placeholder="Current PIN" className="w-full rounded-xl border border-[#E5DDD0] px-3 py-3 text-sm" />
        <div className="border-t border-[#EFEAE0] pt-4 space-y-3">
          <h3 className="text-sm font-semibold text-[#1A241E]">Change PIN</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <input aria-label="New PIN" inputMode="numeric" maxLength={6} type="password" value={newPin} onChange={e=>setNewPin(e.target.value.replace(/\D/g,'').slice(0,6))} placeholder="New 6-digit PIN" className="min-w-0 rounded-xl border border-[#E5DDD0] px-3 py-3 text-sm" />
            <input aria-label="Confirm new PIN" inputMode="numeric" maxLength={6} type="password" value={confirmPin} onChange={e=>setConfirmPin(e.target.value.replace(/\D/g,'').slice(0,6))} placeholder="Confirm new PIN" className="min-w-0 rounded-xl border border-[#E5DDD0] px-3 py-3 text-sm" />
          </div>
          <button type="button" disabled={pinBusy} onClick={()=>void handlePinChange()} className="rounded-xl bg-[#1B4332] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"><KeyRound className="inline w-4 h-4 mr-2"/>{pinBusy?'Updating…':'Change PIN'}</button>
        </div>
        {pinMessage && <p role="status" className="text-sm text-[#5A665F]">{pinMessage}</p>}
      </section>

      <StoreResetSelection stores={stores} archivedStores={archivedStores} uid={uid} />

      <section className="max-w-2xl rounded-2xl border border-[#E5DDD0] bg-white p-5 sm:p-6 space-y-3">
        <div className="flex items-center gap-2"><UserRound className="w-5 h-5 text-[#1B4332]" /><h2 className="text-base font-semibold text-[#1A241E]">Admin account</h2></div>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-sm"><span className="text-[#5A665F]">Signed in as</span><span className="font-medium text-[#1A241E] break-all">{email}</span></div>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-sm"><span className="text-[#5A665F]">Access role</span><span className="font-medium text-[#1A241E] capitalize">{role.replace('_', ' ')}</span></div>
      </section>
    </div>
  );
}