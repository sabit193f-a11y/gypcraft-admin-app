import { useMemo, useState } from 'react';
import { CheckSquare, RotateCcw, ShieldAlert } from 'lucide-react';
import type { StoreAccount } from '../types/models';
import { auth } from '../services/firebase';
import { verifyAdminPin } from '../utils/adminPin';

interface StoreResetSelectionProps {
  stores: StoreAccount[];
  archivedStores: StoreAccount[];
  uid: string;
}

interface ResetPreview {
  documentCount: number;
  stores: { storeId: string; roots: string[] }[];
}

const CONFIRMATION_PHRASE = 'RESET SELECTED STORES';
const RESET_API_URL = (import.meta.env.VITE_STORE_RESET_API_URL || '').replace(/\/$/, '');

export function StoreResetSelection({ stores, archivedStores, uid }: StoreResetSelectionProps) {
  const allStores = useMemo(() => {
    const byId = new Map<string, StoreAccount>();
    [...stores, ...archivedStores].forEach((store) => byId.set(store.storeId, store));
    return Array.from(byId.values());
  }, [stores, archivedStores]);
  const [selected, setSelected] = useState<string[]>([]);
  const [review, setReview] = useState(false);
  const [preview, setPreview] = useState<ResetPreview | null>(null);
  const [pin, setPin] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const clearPreview = () => {
    setPreview(null);
    setPin('');
    setConfirmation('');
    setError('');
    setSuccess('');
  };

  const toggle = (id: string) => {
    setSelected((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
    setReview(false);
    clearPreview();
  };

  const selectAll = () => {
    setSelected(selected.length === allStores.length ? [] : allStores.map((s) => s.storeId));
    setReview(false);
    clearPreview();
  };

  const requestPreview = async () => {
    setError('');
    setSuccess('');
    if (!RESET_API_URL) {
      setError('Secure Reset Backend URL is not configured yet.');
      return;
    }
    const user = auth.currentUser;
    if (!user || user.uid !== uid) {
      setError('Admin session expired. Sign in again.');
      return;
    }
    setBusy(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch(`${RESET_API_URL}/preview`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ storeIds: selected }),
      });
      const result = await response.json() as ResetPreview & { error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not preview selected Stores.');
      setPreview(result);
      setReview(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not preview selected Stores.');
    } finally {
      setBusy(false);
    }
  };

  const executeReset = async () => {
    setError('');
    setSuccess('');
    if (!preview) return;
    if (confirmation !== CONFIRMATION_PHRASE) {
      setError(`Type exactly: ${CONFIRMATION_PHRASE}`);
      return;
    }
    setBusy(true);
    try {
      if (!(await verifyAdminPin(uid, pin))) {
        setError('Admin PIN is incorrect.');
        return;
      }
      const user = auth.currentUser;
      if (!user || user.uid !== uid) throw new Error('Admin session expired. Sign in again.');
      const token = await user.getIdToken(true);
      const response = await fetch(`${RESET_API_URL}/execute`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ storeIds: selected, confirmation }),
      });
      const result = await response.json() as { error?: string; completed?: string[]; deletedDocumentCount?: number };
      if (!response.ok) throw new Error(result.error || 'Store reset failed.');
      setSuccess(`Reset complete: ${result.completed?.length || 0} Store(s), ${result.deletedDocumentCount || 0} records removed.`);
      setSelected([]);
      clearPreview();
      setReview(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Store reset failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="max-w-2xl rounded-2xl border border-[#E5DDD0] bg-white p-5 sm:p-6 space-y-4">
      <div className="flex items-center gap-2">
        <RotateCcw className="w-5 h-5 text-[#1B4332]" />
        <h2 className="text-base font-semibold text-[#1A241E]">Store Data Reset</h2>
      </div>
      <p className="text-sm text-[#5A665F]">Select only the Store accounts to remove. Their Store records and histories will be deleted. Product Catalog, Admin Stock, Direct Sales and Admin Login stay untouched.</p>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-[#1A241E]">{allStores.length} Store account(s)</span>
        <button type="button" onClick={selectAll} className="text-sm font-semibold text-[#1B4332]">{selected.length === allStores.length && allStores.length > 0 ? 'Clear selection' : 'Select all'}</button>
      </div>
      <div className="max-h-64 overflow-y-auto rounded-xl border border-[#E5DDD0] divide-y divide-[#EFEAE0]">
        {allStores.length === 0 ? <p className="p-4 text-sm text-[#8A8174]">No Store accounts found.</p> : allStores.map((store) => (
          <label key={store.storeId} className="flex items-center gap-3 p-3 cursor-pointer hover:bg-[#FAF7F2]">
            <input type="checkbox" checked={selected.includes(store.storeId)} onChange={() => toggle(store.storeId)} className="h-4 w-4 accent-[#1B4332]" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-[#1A241E] truncate">{store.storeName || 'Unnamed Store'}</span>
              <span className="block text-xs text-[#8A8174] truncate">{store.email || store.storeId}</span>
            </span>
            <span className="text-[11px] text-[#8A8174]">{store.isArchived ? 'Archived' : store.accountStatus === 'disabled' ? 'Disabled' : 'Active'}</span>
          </label>
        ))}
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-[#5A665F]">{selected.length} selected</span>
        <button type="button" disabled={selected.length === 0 || busy} onClick={() => void requestPreview()} className="rounded-xl bg-[#1B4332] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40">{busy ? 'Please wait…' : 'Preview Reset'}</button>
      </div>

      {preview && (
        <div className="rounded-xl border border-[#E5DDD0] bg-[#FAF7F2] p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#1A241E]"><CheckSquare className="w-4 h-4"/>Preview verified</div>
          <p className="text-sm text-[#1A241E]">{preview.stores.length} Store(s) selected · {preview.documentCount} Firestore record(s) found.</p>
          <p className="text-xs text-[#5A665F]">{allStores.filter((s) => selected.includes(s.storeId)).map((s) => s.storeName).join(', ')}</p>
          <div className="border-t border-[#E5DDD0] pt-3 space-y-2">
            <p className="text-xs font-semibold text-[#1A241E]">Final confirmation</p>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="Enter Admin 6-digit PIN again"
              className="w-full rounded-xl border border-[#D8CEBE] bg-white px-3 py-2.5 text-sm"
              aria-label="Re-enter Admin PIN"
            />
            <input
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
              placeholder={CONFIRMATION_PHRASE}
              className="w-full rounded-xl border border-[#D8CEBE] bg-white px-3 py-2.5 text-sm"
              aria-label="Type reset confirmation phrase"
            />
            <button type="button" disabled={busy || pin.length !== 6 || confirmation !== CONFIRMATION_PHRASE} onClick={() => void executeReset()} className="w-full rounded-xl bg-[#A12B22] px-4 py-3 text-sm font-semibold text-white disabled:opacity-40">{busy ? 'Resetting…' : 'Permanently Reset Selected Stores'}</button>
          </div>
          <p className="flex items-start gap-2 text-xs text-[#8B5E18]"><ShieldAlert className="w-4 h-4 shrink-0"/>This cannot be undone. If your Admin sign-in is older than five minutes, sign out and sign in again before executing.</p>
        </div>
      )}
      {error && <p role="alert" className="rounded-lg bg-[#FEF4F3] p-3 text-sm text-[#912018]">{error}</p>}
      {success && <p role="status" className="rounded-lg bg-[#E8F0EC] p-3 text-sm text-[#1B4332]">{success}</p>}
      {!RESET_API_URL && <p className="text-xs text-[#8A8174]">Backend is not connected yet. Reset remains disabled until the Worker is deployed and its URL is configured.</p>}
    </section>
  );
}
