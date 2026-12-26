import { useMemo, useState } from 'react';
import { CheckSquare, RotateCcw, ShieldAlert } from 'lucide-react';
import type { StoreAccount } from '../types/models';

interface StoreResetSelectionProps {
  stores: StoreAccount[];
  archivedStores: StoreAccount[];
}

export function StoreResetSelection({ stores, archivedStores }: StoreResetSelectionProps) {
  const allStores = useMemo(() => {
    const byId = new Map<string, StoreAccount>();
    [...stores, ...archivedStores].forEach((store) => byId.set(store.storeId, store));
    return Array.from(byId.values());
  }, [stores, archivedStores]);
  const [selected, setSelected] = useState<string[]>([]);
  const [review, setReview] = useState(false);

  const toggle = (id: string) => {
    setSelected((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
    setReview(false);
  };
  const selectAll = () => {
    setSelected(selected.length === allStores.length ? [] : allStores.map((s) => s.storeId));
    setReview(false);
  };

  return (
    <section className="max-w-2xl rounded-2xl border border-[#E5DDD0] bg-white p-5 sm:p-6 space-y-4">
      <div className="flex items-center gap-2">
        <RotateCcw className="w-5 h-5 text-[#1B4332]" />
        <h2 className="text-base font-semibold text-[#1A241E]">Store Data Reset</h2>
      </div>
      <p className="text-sm text-[#5A665F]">Choose which Store accounts should be included. Product Catalog, Admin Stock and Admin Login will remain untouched.</p>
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
        <button type="button" disabled={selected.length === 0} onClick={() => setReview(true)} className="rounded-xl bg-[#1B4332] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40">Review selection</button>
      </div>
      {review && (
        <div className="rounded-xl border border-[#E5DDD0] bg-[#FAF7F2] p-4 space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#1A241E]"><CheckSquare className="w-4 h-4"/>Ready to review: {selected.length} Store(s)</div>
          <p className="text-xs text-[#5A665F]">{allStores.filter((s) => selected.includes(s.storeId)).map((s) => s.storeName).join(', ')}</p>
          <p className="flex items-start gap-2 text-xs text-[#8B5E18]"><ShieldAlert className="w-4 h-4 shrink-0"/>The reset action will be enabled after the secure server-side deletion endpoint is connected. No data has been changed.</p>
        </div>
      )}
    </section>
  );
}
