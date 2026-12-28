import { useMemo, useState } from 'react';
import { CheckCircle2, Clock3, FileCheck2, XCircle } from 'lucide-react';
import type { CorrectionRequest } from '../types/models';
import { formatBDT, formatDateTime } from '../utils/adminLedger';

interface Props {
  requests: CorrectionRequest[];
  loading: boolean;
  onReview: (request: CorrectionRequest, decision: 'approved' | 'rejected', note: string, legacySupplyDeducted?: boolean) => Promise<void>;
}

export function CorrectionApprovalsView({ requests, loading, onReview }: Props) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [supplyDeductionChoices, setSupplyDeductionChoices] = useState<Record<string, 'yes' | 'no' | ''>>({});
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');

  const sorted = useMemo(() => [...requests].sort((a, b) => {
    if (a.status === 'pending' && b.status !== 'pending') return -1;
    if (b.status === 'pending' && a.status !== 'pending') return 1;
    return b.createdAt.getTime() - a.createdAt.getTime();
  }), [requests]);

  const review = async (request: CorrectionRequest, decision: 'approved' | 'rejected') => {
    if (busyId) return;
    const requestKey = `${request.storeId}:${request.id}`;
    const note = notes[requestKey] ?? '';
    if (decision === 'rejected' && note.trim().length < 3) {
      setError('Add a short reason before rejecting.');
      return;
    }
    const legacySupplyDeducted = request.transactionType === 'supply' && request.originalGlobalSupplyDeducted === undefined
      ? supplyDeductionChoices[requestKey] === 'yes' ? true : supplyDeductionChoices[requestKey] === 'no' ? false : undefined
      : undefined;
    if (decision === 'approved' && request.transactionType === 'supply' && request.originalGlobalSupplyDeducted === undefined) {
      if (legacySupplyDeducted === undefined) {
        setError('Select whether central stock was deducted for this older supply record.');
        return;
      }
      if (note.trim().length < 3) {
        setError('Add a short reconciliation note explaining the evidence for this older supply record.');
        return;
      }
    }
    setBusyId(requestKey);
    setError('');
    try {
      await onReview(request, decision, note, legacySupplyDeducted);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not review this request.');
    } finally {
      setBusyId('');
    }
  };

  const pendingCount = requests.filter((r) => r.status === 'pending').length;

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-3xl font-semibold text-[#1A241E]">Correction Requests</h1>
          <p className="mt-1 text-xs sm:text-sm text-[#5A665F]">Review mistaken sale, damage, supply and payment entries from store owners.</p>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">{pendingCount} pending</div>
      </header>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</div>}
      {loading ? <div className="rounded-xl border border-[#E5DDD0] bg-white p-8 text-center text-sm text-[#5A665F]">Loading requests…</div> :
        sorted.length === 0 ? <div className="rounded-xl border border-dashed border-[#D8CEBE] bg-white p-10 text-center text-sm text-[#5A665F]">No correction requests found.</div> :
        <div className="space-y-3">
          {sorted.map((request) => {
            const requestKey = `${request.storeId}:${request.id}`;
            const pending = request.status === 'pending';
            const statusClass = request.status === 'approved' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : request.status === 'rejected' ? 'bg-rose-50 text-rose-800 border-rose-200' : 'bg-amber-50 text-amber-800 border-amber-200';
            return <article key={requestKey} className="rounded-2xl border border-[#E5DDD0] bg-white p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-[#1A241E]">{request.storeName}</p>
                  <p className="text-xs text-[#5A665F]">{request.productName} · {request.transactionType.toUpperCase()}</p>
                </div>
                <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${statusClass}`}>
                  {pending ? <Clock3 className="h-3.5 w-3.5" /> : request.status === 'approved' ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                  {request.status.toUpperCase()}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-xl bg-[#FAF7F2] p-3 text-xs">
                <div><p className="text-[#7D8780]">Quantity</p><p className="font-semibold text-[#1A241E]">{request.quantity > 0 ? request.quantity : '—'}</p></div>
                <div><p className="text-[#7D8780]">Amount</p><p className="font-semibold text-[#1A241E]">{formatBDT(request.totalAmount)}</p></div>
                <div><p className="text-[#7D8780]">Due impact</p><p className="font-semibold text-[#1A241E]">{formatBDT(request.dueDelta)}</p></div>
                <div><p className="text-[#7D8780]">Submitted</p><p className="font-semibold text-[#1A241E]">{formatDateTime(request.createdAt)}</p></div>
              </div>
              <div><p className="text-xs font-semibold text-[#5A665F]">Owner's reason</p><p className="mt-1 text-sm text-[#1A241E]">{request.reason}</p></div>
              {pending ? <>
                {request.transactionType === 'supply' && (request.originalGlobalSupplyDeducted === undefined ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2">
                    <p className="text-xs font-semibold text-amber-900">Legacy supply reconciliation</p>
                    <p className="text-xs text-amber-800">This record does not contain central-stock history. Check the original supply record/stock history, then select the correct option.</p>
                    <div className="flex flex-wrap gap-4 text-sm text-amber-950">
                      <label className="inline-flex items-center gap-2"><input type="radio" name={`central-stock-${requestKey}`} checked={supplyDeductionChoices[requestKey] === 'yes'} onChange={() => setSupplyDeductionChoices((prev) => ({ ...prev, [requestKey]: 'yes' }))} /> Central stock was deducted</label>
                      <label className="inline-flex items-center gap-2"><input type="radio" name={`central-stock-${requestKey}`} checked={supplyDeductionChoices[requestKey] === 'no'} onChange={() => setSupplyDeductionChoices((prev) => ({ ...prev, [requestKey]: 'no' }))} /> Central stock was not deducted</label>
                    </div>
                  </div>
                ) : <p className="rounded-xl bg-[#F1F5F2] p-3 text-xs text-[#365044]">Central stock history verified from the original record: {request.originalGlobalSupplyDeducted ? 'Deducted' : 'Not deducted'}.</p>)}
                <label className="block text-xs font-medium text-[#5A665F]">Admin note (required for rejection and legacy supply reconciliation)</label>
                <textarea rows={2} maxLength={500} value={notes[requestKey] ?? ''} onChange={(e) => setNotes((prev) => ({ ...prev, [requestKey]: e.target.value }))} placeholder="Add review note…" className="w-full rounded-xl border border-[#D8CEBE] px-3 py-2 text-sm outline-none focus:border-[#1B4332]" />
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={!!busyId} onClick={() => void review(request, 'approved')} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#1B4332] px-4 text-sm font-semibold text-white disabled:opacity-50">
                    <FileCheck2 className="h-4 w-4" /> {busyId === requestKey ? 'Working…' : 'Approve & Correct'}
                  </button>
                  <button type="button" disabled={!!busyId} onClick={() => void review(request, 'rejected')} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-rose-200 bg-white px-4 text-sm font-semibold text-rose-700 disabled:opacity-50">
                    <XCircle className="h-4 w-4" /> Reject
                  </button>
                </div>
              </> : <>
                {request.reviewNote && <p className="rounded-xl bg-[#FAF7F2] p-3 text-xs text-[#5A665F]">Admin note: {request.reviewNote}</p>}
                <p className="text-[11px] text-[#7D8780]">Reviewed {request.reviewedAt ? formatDateTime(request.reviewedAt) : '—'}</p>
              </>}
            </article>;
          })}
        </div>
      }
      <p className="text-xs text-[#7D8780]">Approval restores stock and reverses the related sale or damage totals. If a sale's due has already been settled, approval is blocked for manual reconciliation.</p>
    </div>
  );
}
