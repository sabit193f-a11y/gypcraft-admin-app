import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Banknote, Loader2, SlidersHorizontal } from 'lucide-react';
import { PAYMENT_METHODS } from '../constants/catalog';
import { adminAdjustDue, adminConfirmPayment } from '../services/adminService';
import type { StoreAccount, StorePayment } from '../types/models';
import {
  calculatePaymentApplication,
  formatBDT,
  formatDateTime,
  generateIdempotencyKey,
} from '../utils/adminLedger';

interface PaymentsViewProps {
  adminUid: string;
  stores: StoreAccount[];
  payments: StorePayment[];
  preselectedStoreId?: string;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
  onRefreshLedger: () => void;
}

export function PaymentsView({
  adminUid,
  stores,
  payments,
  preselectedStoreId,
  onToast,
  onRefreshLedger,
}: PaymentsViewProps) {
  const [storeId, setStoreId] = useState(preselectedStoreId || stores[0]?.storeId || '');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<string>('Cash');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateIdempotencyKey('pay'));
  const [adjustIdempotencyKey, setAdjustIdempotencyKey] = useState(() => generateIdempotencyKey('adj'));
  const submitLock = useRef(false);

  // Due adjustment panel
  const [showAdjust, setShowAdjust] = useState(false);
  const [adjDelta, setAdjDelta] = useState('');
  const [adjNote, setAdjNote] = useState('');

  const [search, setSearch] = useState('');

  const activeStoreId = stores.some((s) => s.storeId === storeId)
    ? storeId
    : stores[0]?.storeId || '';
  const selectedStore = useMemo(
    () => stores.find((s) => s.storeId === activeStoreId) ?? null,
    [stores, activeStoreId]
  );

  const preview = useMemo(() => {
    const val = Number(amount);
    if (!selectedStore || !Number.isFinite(val) || val <= 0) return null;
    return calculatePaymentApplication(selectedStore.outstandingDue, val);
  }, [selectedStore, amount]);

  const totalDue = stores.reduce((s, st) => s + st.outstandingDue, 0);
  const totalCollected = stores.reduce((s, st) => s + st.totalPaymentsReceived, 0);

  const filteredPayments = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return payments;
    return payments.filter(
      (p) =>
        (p.storeName || '').toLowerCase().includes(q) ||
        p.method.toLowerCase().includes(q) ||
        p.reference.toLowerCase().includes(q) ||
        p.note.toLowerCase().includes(q)
    );
  }, [payments, search]);

  const handleRecordPayment = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLock.current || !selectedStore) return;
    const payAmt = Number(amount);
    if (!Number.isFinite(payAmt) || payAmt <= 0) {
      onToast('error', 'Enter a payment amount greater than zero.');
      return;
    }

    submitLock.current = true;
    setBusy(true);
    try {
      const res = await adminConfirmPayment({
        adminUid,
        storeId: selectedStore.storeId,
        paymentId: idempotencyKey,
        amount: payAmt,
        method,
        reference,
        note,
      });
      setAmount('');
      setReference('');
      setNote('');
      // Generate a fresh key ONLY after confirmed success so accidental retries can never duplicate
      setIdempotencyKey(generateIdempotencyKey('pay'));
      onToast(
        'success',
        `Payment recorded. Previous due ${formatBDT(res.previousDue)} → Remaining due ${formatBDT(res.remainingDue)}.`
      );
      onRefreshLedger();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to record payment.');
    } finally {
      setBusy(false);
      submitLock.current = false;
    }
  };

  const handleAdjustDue = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLock.current || !selectedStore) return;
    const delta = Number(adjDelta);
    if (!Number.isFinite(delta) || delta === 0) {
      onToast('error', 'Enter a positive or negative adjustment amount.');
      return;
    }
    submitLock.current = true;
    setBusy(true);
    try {
      const res = await adminAdjustDue({
        adminUid,
        storeId: selectedStore.storeId,
        txId: adjustIdempotencyKey,
        deltaAmount: delta,
        note: adjNote,
      });
      setAdjDelta('');
      setAdjNote('');
      setShowAdjust(false);
      setAdjustIdempotencyKey(generateIdempotencyKey('adj'));
      onToast('success', `Due adjusted to ${formatBDT(res.nextDue)}.`);
      onRefreshLedger();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to adjust due.');
    } finally {
      setBusy(false);
      submitLock.current = false;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-sm text-[#5A665F]">Duplicate-protected offline payments & due balance ledger</p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1A241E] mt-0.5">
            Payments & Due
          </h1>
        </div>
        <div className="flex items-center gap-5 text-sm tabular-nums">
          <div>
            <span className="text-[#5A665F]">Collected: </span>
            <span className="font-semibold text-[#1B4332]">{formatBDT(totalCollected)}</span>
          </div>
          <div>
            <span className="text-[#5A665F]">Total Due: </span>
            <span className="font-semibold text-[#7A3E00]">{formatBDT(totalDue)}</span>
          </div>
        </div>
      </div>

      {/* Record Payment Form */}
      <div className="bg-white border border-[#E5DDD0] rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="font-display text-lg font-semibold text-[#1A241E]">Record Offline Payment</h2>
          <button
            type="button"
            onClick={() => setShowAdjust((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#5A665F] hover:text-[#1B4332]"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            {showAdjust ? 'Hide due adjustment' : 'Manual due adjustment'}
          </button>
        </div>

        <form onSubmit={handleRecordPayment} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="md:col-span-2 space-y-1.5">
              <label htmlFor="pay-store" className="block text-xs font-medium text-[#5A665F]">
                Store Account
              </label>
              <select
                id="pay-store"
                required
                value={activeStoreId}
                onChange={(e) => {
                  setStoreId(e.target.value);
                  setIdempotencyKey(generateIdempotencyKey('pay'));
                }}
                className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
              >
                {stores.length === 0 ? (
                  <option value="">No registered stores</option>
                ) : (
                  stores.map((st) => (
                    <option key={st.storeId} value={st.storeId}>
                      {st.storeName} — Due: {formatBDT(st.outstandingDue)}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="pay-amount" className="block text-xs font-medium text-[#5A665F]">
                Payment Received (৳)
              </label>
              <input
                id="pay-amount"
                type="number"
                min={1}
                step={1}
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="e.g. 500"
                className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm tabular-nums text-[#1A241E]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="pay-method" className="block text-xs font-medium text-[#5A665F]">
                Method
              </label>
              <select
                id="pay-method"
                value={method}
                onChange={(e) => setMethod(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              type="text"
              maxLength={120}
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="Transaction ref / receipt no. (optional)"
              aria-label="Payment reference"
              className="min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
            />
            <input
              type="text"
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note (optional)"
              aria-label="Payment note"
              className="min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
            />
            <button
              type="submit"
              disabled={busy || !selectedStore}
              className="inline-flex items-center justify-center gap-2 px-5 min-h-[42px] rounded-xl bg-[#1B4332] text-white text-sm font-semibold hover:bg-[#133024] disabled:opacity-55 whitespace-nowrap"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Banknote className="w-4 h-4" />}
              Confirm Payment
            </button>
          </div>

          {selectedStore && preview && preview.ok && (
            <div className="rounded-xl bg-[#FAF7F2] border border-[#E5DDD0] px-4 py-3 text-xs sm:text-sm flex flex-wrap items-center gap-x-5 gap-y-1 tabular-nums">
              <span className="text-[#5A665F]">
                Current Due: <strong className="text-[#1A241E]">{formatBDT(selectedStore.outstandingDue)}</strong>
              </span>
              <span className="text-[#5A665F]">
                Applied to Due: <strong className="text-[#1B4332]">{formatBDT(preview.appliedToDue)}</strong>
              </span>
              <span className="text-[#5A665F]">
                Remaining Due: <strong className="text-[#7A3E00]">{formatBDT(preview.remainingDue)}</strong>
              </span>
              {preview.excessAdvance > 0 && (
                <span className="text-[#5A665F]">
                  Added to Advance: <strong className="text-[#1B4332]">{formatBDT(preview.excessAdvance)}</strong>
                </span>
              )}
            </div>
          )}
        </form>

        {showAdjust && selectedStore && (
          <form onSubmit={handleAdjustDue} className="pt-4 border-t border-[#EFEAE0] grid grid-cols-1 md:grid-cols-4 gap-3">
            <input
              type="number"
              required
              step={1}
              value={adjDelta}
              onChange={(e) => setAdjDelta(e.target.value)}
              placeholder="Adjustment (+ add / - reduce)"
              aria-label="Due adjustment amount"
              className="min-h-[40px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm tabular-nums text-[#1A241E]"
            />
            <input
              type="text"
              required
              maxLength={300}
              value={adjNote}
              onChange={(e) => setAdjNote(e.target.value)}
              placeholder="Required reason for adjustment"
              aria-label="Due adjustment reason"
              className="md:col-span-2 min-h-[40px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
            />
            <button
              type="submit"
              disabled={busy}
              className="min-h-[40px] px-4 rounded-xl bg-[#7A3E00] text-white text-sm font-semibold hover:bg-[#5E2F00] disabled:opacity-55"
            >
              Apply Adjustment
            </button>
          </form>
        )}
      </div>

      {/* Store Balances Table */}
      <div className="bg-white border border-[#E5DDD0] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#EFEAE0]">
          <h2 className="font-display text-lg font-semibold text-[#1A241E]">Store Balances</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[640px]">
            <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
              <tr>
                <th className="py-2.5 px-5 font-medium">Store</th>
                <th className="py-2.5 px-3 font-medium text-right">Total Sales</th>
                <th className="py-2.5 px-3 font-medium text-right">Paid</th>
                <th className="py-2.5 px-3 font-medium text-right">Advance Credit</th>
                <th className="py-2.5 px-5 font-medium text-right">Outstanding Due</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2ECE1]">
              {stores.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-[#5A665F]">
                    No stores found.
                  </td>
                </tr>
              ) : (
                [...stores]
                  .sort((a, b) => b.outstandingDue - a.outstandingDue)
                  .map((st) => (
                    <tr key={st.storeId} className="hover:bg-[#FAF7F2]/60">
                      <td className="py-3 px-5">
                        <p className="font-semibold text-[#1A241E]">{st.storeName}</p>
                        <p className="text-xs text-[#5A665F]">{st.phone}</p>
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums text-[#1A241E]">
                        {formatBDT(st.totalSalesAmount)}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums text-[#1B4332] font-medium">
                        {formatBDT(st.totalPaymentsReceived)}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums text-[#5A665F]">
                        {formatBDT(st.advanceBalance)}
                      </td>
                      <td className="py-3 px-5 text-right tabular-nums font-semibold text-[#7A3E00]">
                        {formatBDT(st.outstandingDue)}
                      </td>
                    </tr>
                  ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payment History */}
      <div className="bg-white border border-[#E5DDD0] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#EFEAE0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold text-[#1A241E]">Payment History</h2>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search store, method or ref"
            aria-label="Search payment history"
            className="min-h-[38px] sm:w-64 rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-xs text-[#1A241E]"
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[680px]">
            <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
              <tr>
                <th className="py-2.5 px-5 font-medium">Date</th>
                <th className="py-2.5 px-3 font-medium">Store</th>
                <th className="py-2.5 px-3 font-medium">Method / Ref</th>
                <th className="py-2.5 px-3 font-medium text-right">Prev Due</th>
                <th className="py-2.5 px-3 font-medium text-right">Paid</th>
                <th className="py-2.5 px-5 font-medium text-right">Remaining</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2ECE1]">
              {filteredPayments.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#5A665F]">
                    No payments recorded yet.
                  </td>
                </tr>
              ) : (
                filteredPayments.map((p) => (
                  <tr key={`${p.storeId}-${p.id}`}>
                    <td className="py-3 px-5 text-xs text-[#5A665F] tabular-nums whitespace-nowrap">
                      {formatDateTime(p.createdAt)}
                    </td>
                    <td className="py-3 px-3 font-medium text-[#1A241E]">{p.storeName || p.storeId}</td>
                    <td className="py-3 px-3 text-[#1A241E]">
                      {p.method}
                      {p.reference && <span className="text-xs text-[#5A665F]"> · {p.reference}</span>}
                      {p.note && <p className="text-xs text-[#5A665F]">{p.note}</p>}
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums text-[#5A665F]">
                      {formatBDT(p.previousDue)}
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums font-semibold text-[#1B4332]">
                      {formatBDT(p.amount)}
                    </td>
                    <td className="py-3 px-5 text-right tabular-nums font-medium text-[#7A3E00]">
                      {formatBDT(p.remainingDue)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
