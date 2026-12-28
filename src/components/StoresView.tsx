import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Search,
  Send,
  ShieldOff,
  Trash2,
} from 'lucide-react';
import { PAYMENT_ARRANGEMENT_LABELS } from '../constants/catalog';
import {
  fetchStoreSubData,
  permanentlyDeleteArchivedStore,
  sendStoreNotification,
  setStoreAccountStatus,
  updateStorePaymentArrangement,
} from '../services/adminService';
import type {
  CatalogProduct,
  NotificationCategory,
  PaymentArrangement,
  StoreAccount,
  StoreAccountStatus,
  StoreSubData,
} from '../types/models';
import {
  auditCatalogAndInventoryIds,
  formatBDT,
  formatDateTime,
  generateIdempotencyKey,
  resolveStoreStatus,
} from '../utils/adminLedger';

interface StoresViewProps {
  adminUid: string;
  stores: StoreAccount[];
  archivedStores: StoreAccount[];
  products: CatalogProduct[];
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
  onRefreshLedger: () => void;
  onQuickSupply: (storeId: string) => void;
  onQuickPayment: (storeId: string) => void;
}

const STATUS_LABEL: Record<StoreAccountStatus, string> = {
  active: 'Active',
  disabled: 'Disabled',
};

const STATUS_TEXT_COLOR: Record<StoreAccountStatus, string> = {
  active: 'text-[#1B4332]',
  disabled: 'text-[#9A6700]',
};

export function StoresView({
  adminUid,
  stores,
  archivedStores,
  products,
  onToast,
  onRefreshLedger,
  onQuickSupply,
  onQuickPayment,
}: StoresViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | StoreAccountStatus | 'archived'>('active');
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
  const [subData, setSubData] = useState<StoreSubData | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [deletingStoreId, setDeletingStoreId] = useState<string | null>(null);
  const [deleteCandidate, setDeleteCandidate] = useState<StoreAccount | null>(null);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const [detailTab, setDetailTab] = useState<'activity' | 'inventory' | 'payments' | 'orders'>('activity');

  // Notification form state
  const [notifCategory, setNotifCategory] = useState<NotificationCategory>('announcement');
  const [notifTitle, setNotifTitle] = useState('');
  const [notifBody, setNotifBody] = useState('');
  const [statusReason, setStatusReason] = useState('');

  const selectedStore = useMemo(
    () => [...stores, ...archivedStores].find((s) => s.storeId === selectedStoreId) ?? null,
    [stores, archivedStores, selectedStoreId]
  );

  const productNameMap = useMemo(
    () => Object.fromEntries(products.map((p) => [p.id, p.name])),
    [products]
  );

  const inventoryAudit = useMemo(
    () => auditCatalogAndInventoryIds(products, subData?.inventory ?? []),
    [products, subData?.inventory]
  );

  const filteredStores = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...stores, ...archivedStores].filter((st) => {
      const status = resolveStoreStatus(st);
      if (statusFilter === 'archived' && !st.isArchived) return false;
      if (statusFilter !== 'all' && statusFilter !== 'archived' && (st.isArchived || status !== statusFilter)) return false;
      if (!q) return true;
      return (
        st.storeName.toLowerCase().includes(q) ||
        st.ownerName.toLowerCase().includes(q) ||
        st.email.toLowerCase().includes(q) ||
        st.phone.toLowerCase().includes(q)
      );
    });
  }, [stores, archivedStores, search, statusFilter]);

  useEffect(() => {
    if (!selectedStore) {
      setSubData(null);
      return;
    }
    let active = true;
    setLoadingDetail(true);
    fetchStoreSubData(selectedStore)
      .then((data) => {
        if (active) setSubData(data);
      })
      .catch((err) => {
        if (active) onToast('error', err instanceof Error ? err.message : 'Failed to load store activity.');
      })
      .finally(() => {
        if (active) setLoadingDetail(false);
      });
    return () => {
      active = false;
    };
  }, [selectedStore?.storeId]);

  const handleStatusChange = async (store: StoreAccount, status: StoreAccountStatus) => {
    if (store.isArchived) return;
    setBusyAction(true);
    try {
      await setStoreAccountStatus({
        adminUid,
        store,
        status,
        reason: statusReason,
      });
      setStatusReason('');
      onToast(
        'success',
        `${store.storeName} is now ${STATUS_LABEL[status].toLowerCase()}.`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update store status.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteArchivedStore = (store: StoreAccount) => {
    if (!store.isArchived || deletingStoreId) return;
    setDeleteConfirmName('');
    setDeleteCandidate(store);
  };

  const confirmDeleteArchivedStore = async () => {
    const store = deleteCandidate;
    if (!store || !store.isArchived || deletingStoreId) return;
    if (deleteConfirmName.trim() !== store.storeName) {
      onToast('info', 'Store name did not match. Nothing was deleted.');
      return;
    }

    setDeletingStoreId(store.storeId);
    try {
      await permanentlyDeleteArchivedStore({ storeId: store.storeId, adminUid });
      onToast('success', `${store.storeName} data was deleted and Store Owner access was blocked.`);
      setDeleteCandidate(null);
      setDeleteConfirmName('');
      if (selectedStoreId === store.storeId) setSelectedStoreId(null);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not permanently delete this store.');
    } finally {
      setDeletingStoreId(null);
    }
  };

  const handleSyncSelectedStore = () => {
    onRefreshLedger();
    if (!selectedStore) return;
    setLoadingDetail(true);
    fetchStoreSubData(selectedStore)
      .then((data) => setSubData(data))
      .catch((err) => onToast('error', err instanceof Error ? err.message : 'Failed to load store activity.'))
      .finally(() => setLoadingDetail(false));
  };

  const deleteModal = deleteCandidate && (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-store-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#E5DDD0] bg-white p-6 space-y-4 shadow-xl">
        <div className="space-y-1.5">
          <h2 id="delete-store-title" className="text-lg font-semibold text-[#912018]">
            Delete Archived Store
          </h2>
          <p className="text-sm text-[#5A665F] leading-relaxed">
            Permanently delete <strong className="text-[#1A241E]">{deleteCandidate.storeName}</strong> and all archived store records, then block this account from using the Store Owner App? This cannot be undone.
          </p>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="confirm-delete-store-name" className="block text-xs font-medium text-[#5A665F]">
            Type &ldquo;{deleteCandidate.storeName}&rdquo; to confirm:
          </label>
          <input
            id="confirm-delete-store-name"
            type="text"
            autoFocus
            value={deleteConfirmName}
            onChange={(e) => setDeleteConfirmName(e.target.value)}
            placeholder={deleteCandidate.storeName}
            className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E] focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-600"
          />
        </div>
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={!!deletingStoreId}
            onClick={() => {
              setDeleteCandidate(null);
              setDeleteConfirmName('');
            }}
            className="min-h-[40px] px-4 rounded-xl border border-[#D8CEBE] bg-white text-sm font-medium text-[#5A665F] hover:bg-[#FAF7F2] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!!deletingStoreId || deleteConfirmName.trim() !== deleteCandidate.storeName}
            onClick={() => void confirmDeleteArchivedStore()}
            className="inline-flex min-h-[40px] items-center gap-1.5 px-4 rounded-xl bg-rose-700 text-white text-sm font-semibold hover:bg-rose-800 disabled:opacity-50"
          >
            {deletingStoreId === deleteCandidate.storeId && <Loader2 className="w-4 h-4 animate-spin" />}
            Delete
          </button>
        </div>
      </div>
    </div>
  );

  const handleArrangementChange = async (store: StoreAccount, arrangement: PaymentArrangement) => {
    if (store.paymentArrangement === arrangement) return;
    setBusyAction(true);
    try {
      await updateStorePaymentArrangement({
        adminUid,
        storeId: store.storeId,
        arrangement,
        notifId: generateIdempotencyKey('notif'),
      });
      onToast('success', `Updated payment terms for ${store.storeName}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update payment terms.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSendNotification = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedStore) return;
    if (notifTitle.trim().length < 2 || notifBody.trim().length < 2) {
      onToast('error', 'Enter both a title and message.');
      return;
    }
    setBusyAction(true);
    try {
      await sendStoreNotification({
        storeId: selectedStore.storeId,
        notificationId: generateIdempotencyKey('notif'),
        category: notifCategory,
        title: notifTitle,
        body: notifBody,
      });
      setNotifTitle('');
      setNotifBody('');
      onToast('success', `Notification sent to ${selectedStore.storeName}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to send notification.');
    } finally {
      setBusyAction(false);
    }
  };

  if (selectedStore) {
    const status = resolveStoreStatus(selectedStore);
    return (
      <div className="space-y-6 gc-page-in">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setSelectedStoreId(null)}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[#1B4332] hover:underline"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to all stores
            </button>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1A241E]">
              {selectedStore.storeName}
            </h1>
            <p className="text-sm text-[#5A665F]">
              {selectedStore.ownerName} · {selectedStore.phone} · {selectedStore.email} ·{' '}
              <span className={`font-semibold ${STATUS_TEXT_COLOR[status]}`}>{selectedStore.isArchived ? 'Archived' : STATUS_LABEL[status]}</span>
            </p>
          </div>
          {!selectedStore.isArchived && <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onQuickSupply(selectedStore.storeId)}
              className="px-4 py-2 rounded-xl bg-[#1B4332] text-white text-sm font-semibold hover:bg-[#133024] whitespace-nowrap"
            >
              Supply Products
            </button>
            <button
              type="button"
              onClick={() => onQuickPayment(selectedStore.storeId)}
              className="px-4 py-2 rounded-xl border border-[#D8CEBE] bg-white text-[#1A241E] text-sm font-semibold hover:bg-[#F2ECE1] whitespace-nowrap"
            >
              Record Payment
            </button>
          </div>}
        </div>

        {selectedStore.isArchived && <p className="rounded-xl border border-[#D8CEBE] bg-[#F2ECE1] px-4 py-3 text-sm text-[#5A665F]">Archived store history — read-only.</p>}

        {/* Metrics */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="bg-white border border-[#E5DDD0] rounded-xl p-4">
            <p className="text-xs text-[#5A665F]">Current Stock</p>
            <p className="text-xl font-semibold tabular-nums text-[#1A241E] mt-1">{selectedStore.totalStock}</p>
          </div>
          <div className="bg-white border border-[#E5DDD0] rounded-xl p-4">
            <p className="text-xs text-[#5A665F]">Supplied / Sold</p>
            <p className="text-xl font-semibold tabular-nums text-[#1A241E] mt-1">
              {selectedStore.totalSupplied} / {selectedStore.totalSold}
            </p>
          </div>
          <div className="bg-white border border-[#E5DDD0] rounded-xl p-4">
            <p className="text-xs text-[#5A665F]">Damaged</p>
            <p className="text-xl font-semibold tabular-nums text-[#1A241E] mt-1">{selectedStore.totalDamaged}</p>
          </div>
          <div className="bg-white border border-[#E5DDD0] rounded-xl p-4">
            <p className="text-xs text-[#5A665F]">Total Sales</p>
            <p className="text-xl font-semibold tabular-nums text-[#1B4332] mt-1">
              {formatBDT(selectedStore.totalSalesAmount)}
            </p>
          </div>
          <div className="col-span-2 lg:col-span-1 bg-[#F7F1E3] border border-[#DFC99B] rounded-xl p-4">
            <p className="text-xs text-[#6B4E16]">Outstanding Due</p>
            <p className="text-xl font-semibold tabular-nums text-[#7A3E00] mt-1">
              {formatBDT(selectedStore.outstandingDue)}
            </p>
            {selectedStore.advanceBalance > 0 && (
              <p className="text-xs text-[#6B4E16] tabular-nums mt-0.5">
                Advance {formatBDT(selectedStore.advanceBalance)}
              </p>
            )}
          </div>
        </div>

        {/* Account Controls & Info */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-[#E5DDD0] rounded-2xl p-5 space-y-4">
            <h2 className="font-display text-lg font-semibold text-[#1A241E]">{selectedStore.isArchived ? 'Archived Store Details' : 'Account Controls'}</h2>
            <p className="text-xs text-[#5A665F]">
              Address: {selectedStore.address || '—'} · Joined {formatDateTime(selectedStore.createdAt)}
            </p>

            <div className="space-y-1.5">
              <label htmlFor="store-terms" className="block text-xs font-medium text-[#5A665F]">
                Payment Arrangement
              </label>
              <select
                id="store-terms"
                disabled={busyAction || Boolean(selectedStore.isArchived)}
                value={selectedStore.paymentArrangement}
                onChange={(e) =>
                  void handleArrangementChange(selectedStore, e.target.value as PaymentArrangement)
                }
                className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
              >
                <option value="pay_after_sale">Pay After Sale</option>
                <option value="partial_advance">Partial Advance Payment</option>
                <option value="prepaid">Full Payment Before Receiving Products</option>
              </select>
            </div>

            {!selectedStore.isArchived && <div className="space-y-1.5">
              <label htmlFor="status-reason" className="block text-xs font-medium text-[#5A665F]">
                Optional reason note (stored with status change)
              </label>
              <input
                id="status-reason"
                type="text"
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
                placeholder="e.g. Pending overdue payment follow-up"
                className="w-full min-h-[40px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
              />
            </div>}

            {!selectedStore.isArchived && <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                disabled={busyAction || status === 'active'}
                onClick={() => void handleStatusChange(selectedStore, 'active')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#BDD4C7] bg-[#E8F0EC] text-[#1B4332] text-xs font-semibold hover:bg-[#D7E6DD] disabled:opacity-45"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Enable
              </button>
              <button
                type="button"
                disabled={busyAction || status === 'disabled'}
                onClick={() => void handleStatusChange(selectedStore, 'disabled')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E6D0A1] bg-[#FBF4E4] text-[#9A6700] text-xs font-semibold hover:bg-[#F5E8C8] disabled:opacity-45"
              >
                <ShieldOff className="w-3.5 h-3.5" />
                Disable
              </button>
            </div>}
          </div>

          {!selectedStore.isArchived && <form onSubmit={handleSendNotification} className="bg-white border border-[#E5DDD0] rounded-2xl p-5 space-y-3">
            <h2 className="font-display text-lg font-semibold text-[#1A241E]">Send Store Notification</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <select
                aria-label="Notification category"
                value={notifCategory}
                onChange={(e) => setNotifCategory(e.target.value as NotificationCategory)}
                className="min-h-[40px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
              >
                <option value="announcement">Announcement</option>
                <option value="supply">Supply</option>
                <option value="payment">Payment</option>
                <option value="due">Due Reminder</option>
                <option value="order">Order Update</option>
              </select>
              <input
                type="text"
                required
                maxLength={120}
                value={notifTitle}
                onChange={(e) => setNotifTitle(e.target.value)}
                placeholder="Title"
                className="sm:col-span-2 min-h-[40px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
              />
            </div>
            <textarea
              required
              maxLength={500}
              rows={2}
              value={notifBody}
              onChange={(e) => setNotifBody(e.target.value)}
              placeholder="Write a message that will appear inside the Store Owner App…"
              className="w-full rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] p-3 text-sm text-[#1A241E] resize-none"
            />
            <button
              type="submit"
              disabled={busyAction}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1B4332] text-white text-sm font-semibold hover:bg-[#133024] disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" />
              Send Message
            </button>
          </form>}
        </div>

        {/* Store Activity Sub-Tabs */}
        <div className="bg-white border border-[#E5DDD0] rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#EFEAE0] flex items-center justify-between gap-3 flex-wrap">
            <div className="inline-flex items-center gap-1 p-1 bg-[#F2ECE1] rounded-xl">
              {([
                ['activity', 'Activity'],
                ['inventory', 'Inventory'],
                ['payments', 'Payments'],
                ['orders', 'Restock Orders'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setDetailTab(key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                    detailTab === key ? 'bg-white text-[#1B4332] shadow-xs' : 'text-[#5A665F] hover:text-[#1A241E]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleSyncSelectedStore}
              className="text-xs font-medium text-[#1B4332] hover:underline"
            >
              Sync ledger
            </button>
          </div>

          {loadingDetail ? (
            <div className="p-8 flex items-center justify-center gap-2 text-sm text-[#5A665F]">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading store records…
            </div>
          ) : detailTab === 'activity' ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[600px]">
                <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
                  <tr>
                    <th className="py-2.5 px-5 font-medium">Date</th>
                    <th className="py-2.5 px-3 font-medium">Type</th>
                    <th className="py-2.5 px-3 font-medium">Product / Note</th>
                    <th className="py-2.5 px-3 font-medium text-right">Qty</th>
                    <th className="py-2.5 px-3 font-medium text-right">Amount</th>
                    <th className="py-2.5 px-5 font-medium text-right">Due Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE1]">
                  {(subData?.transactions ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[#5A665F]">
                        No activity recorded for this store yet.
                      </td>
                    </tr>
                  ) : (
                    subData!.transactions.map((tx) => (
                      <tr key={tx.id}>
                        <td className="py-3 px-5 text-xs text-[#5A665F] tabular-nums whitespace-nowrap">
                          {formatDateTime(tx.createdAt)}
                        </td>
                        <td className="py-3 px-3 capitalize text-[#1A241E]">{tx.type.replace('_', ' ')}</td>
                        <td className="py-3 px-3 text-[#1A241E]">
                          <p>{tx.productName || '—'}</p>
                          {tx.note && <p className="text-xs text-[#5A665F]">{tx.note}</p>}
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums text-[#5A665F]">
                          {tx.quantity || '—'}
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums font-medium">{formatBDT(tx.totalAmount)}</td>
                        <td className="py-3 px-5 text-right tabular-nums font-medium">
                          {tx.dueDelta === 0
                            ? '—'
                            : `${tx.dueDelta > 0 ? '+' : '-'}${formatBDT(Math.abs(tx.dueDelta))}`}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : detailTab === 'inventory' ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[520px]">
                <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
                  <tr>
                    <th className="py-2.5 px-5 font-medium">Product</th>
                    <th className="py-2.5 px-3 font-medium text-right">Current Units</th>
                    <th className="py-2.5 px-3 font-medium text-right">Supplied</th>
                    <th className="py-2.5 px-3 font-medium text-right">Sold</th>
                    <th className="py-2.5 px-5 font-medium text-right">Damaged</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE1]">
                  {(subData?.inventory ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[#5A665F]">
                        No stock supplied to this store yet.
                      </td>
                    </tr>
                  ) : (
                    subData!.inventory.map((inv) => {
                      const docId = inv.docId ?? inv.productId;
                      const rowKey = `${inv.storeId}:${docId}:${inv.productId}`;
                      const issues = inventoryAudit.inventoryIssuesByKey.get(rowKey);
                      return (
                        <tr key={`${docId}-${inv.productId}`}>
                          <td className="py-3 px-5 font-medium text-[#1A241E]">
                            <p>{productNameMap[inv.productId] ?? productNameMap[docId] ?? inv.productId}</p>
                            <p className="text-[11px] font-normal text-[#5A665F]">
                              doc: <code className="bg-[#F2ECE1] px-1 rounded">{docId}</code>
                              {docId !== inv.productId && (
                                <> · field: <code className="bg-[#FEF4F3] text-[#B42318] px-1 rounded">{inv.productId}</code></>
                              )}
                            </p>
                            {issues && issues.length > 0 && (
                              <p className="text-[11px] font-normal text-[#B42318] mt-0.5">{issues[0].detail}</p>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums font-semibold text-[#1B4332]">
                            {inv.currentStock}
                          </td>
                        <td className="py-3 px-3 text-right tabular-nums text-[#5A665F]">{inv.totalSupplied}</td>
                        <td className="py-3 px-3 text-right tabular-nums text-[#5A665F]">{inv.totalSold}</td>
                        <td className="py-3 px-5 text-right tabular-nums text-[#5A665F]">{inv.totalDamaged}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          ) : detailTab === 'payments' ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[540px]">
                <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
                  <tr>
                    <th className="py-2.5 px-5 font-medium">Date</th>
                    <th className="py-2.5 px-3 font-medium">Method / Ref</th>
                    <th className="py-2.5 px-3 font-medium text-right">Prev Due</th>
                    <th className="py-2.5 px-3 font-medium text-right">Paid</th>
                    <th className="py-2.5 px-5 font-medium text-right">Remaining</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE1]">
                  {(subData?.payments ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[#5A665F]">
                        No payments recorded for this store yet.
                      </td>
                    </tr>
                  ) : (
                    subData!.payments.map((p) => (
                      <tr key={p.id}>
                        <td className="py-3 px-5 text-xs text-[#5A665F] tabular-nums whitespace-nowrap">
                          {formatDateTime(p.createdAt)}
                        </td>
                        <td className="py-3 px-3 text-[#1A241E]">
                          {p.method}
                          {p.reference && <span className="text-xs text-[#5A665F]"> · {p.reference}</span>}
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums text-[#5A665F]">{formatBDT(p.previousDue)}</td>
                        <td className="py-3 px-3 text-right tabular-nums font-semibold text-[#1B4332]">
                          {formatBDT(p.amount)}
                        </td>
                        <td className="py-3 px-5 text-right tabular-nums font-medium">{formatBDT(p.remainingDue)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[560px]">
                <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
                  <tr>
                    <th className="py-2.5 px-5 font-medium">Date</th>
                    <th className="py-2.5 px-3 font-medium">Items</th>
                    <th className="py-2.5 px-3 font-medium text-right">Units</th>
                    <th className="py-2.5 px-3 font-medium text-right">Est. Total</th>
                    <th className="py-2.5 px-5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE1]">
                  {(subData?.restockOrders ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[#5A665F]">
                        No restock requests submitted yet.
                      </td>
                    </tr>
                  ) : (
                    subData!.restockOrders.map((ord) => (
                      <tr key={ord.id}>
                        <td className="py-3 px-5 text-xs text-[#5A665F] tabular-nums whitespace-nowrap">
                          {formatDateTime(ord.createdAt)}
                        </td>
                        <td className="py-3 px-3 text-[#1A241E]">{ord.itemsSummary}</td>
                        <td className="py-3 px-3 text-right tabular-nums">{ord.totalUnits}</td>
                        <td className="py-3 px-3 text-right tabular-nums font-medium">
                          {formatBDT(ord.estimatedTotal)}
                        </td>
                        <td className="py-3 px-5 capitalize text-[#5A665F]">{ord.status.replace('_', ' ')}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
        {deleteModal}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1A241E] mt-0.5">
            Store Owners
          </h1>
        </div>
        <p className="text-sm text-[#5A665F] tabular-nums">
          {filteredStores.length} matching stores · {stores.length} active/disabled · {archivedStores.length} archived
        </p>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#5A665F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search store name, owner, email or phone"
            aria-label="Search store owners"
            className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-white pl-10 pr-3.5 text-sm text-[#1A241E] focus:outline-none focus:ring-2 focus:ring-[#1B4332]/20 focus:border-[#1B4332]"
          />
        </div>
        <div className="inline-flex items-center p-1 bg-[#F2ECE1] rounded-xl self-start">
          {(['all', 'active', 'disabled', 'archived'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize whitespace-nowrap ${
                statusFilter === st ? 'bg-white text-[#1B4332] shadow-xs' : 'text-[#5A665F] hover:text-[#1A241E]'
              }`}
            >
              {st === 'all' ? 'All' : st === 'archived' ? 'Archived' : st}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-[#E5DDD0] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[780px]">
            <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
              <tr>
                <th className="py-3 px-5 font-medium">Store</th>
                <th className="py-3 px-3 font-medium">Contact</th>
                <th className="py-3 px-3 font-medium">Terms</th>
                <th className="py-3 px-3 font-medium text-right">Stock</th>
                <th className="py-3 px-3 font-medium text-right">Sales</th>
                <th className="py-3 px-3 font-medium text-right">Due</th>
                <th className="py-3 px-3 font-medium">Status</th>
                <th className="py-3 px-5 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2ECE1]">
              {filteredStores.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#5A665F]">
                    {stores.length === 0
                      ? 'No store owners have registered yet. Accounts created in the Store Owner App appear here automatically.'
                      : 'No stores match your current search or filter.'}
                  </td>
                </tr>
              ) : (
                filteredStores.map((st) => {
                  const status = resolveStoreStatus(st);
                  return (
                    <tr key={st.storeId} className="hover:bg-[#FAF7F2]/60">
                      <td className="py-3.5 px-5">
                        <p className="font-semibold text-[#1A241E]">{st.storeName}</p>
                        <p className="text-xs text-[#5A665F]">{st.ownerName}</p>
                      </td>
                      <td className="py-3.5 px-3 text-xs text-[#5A665F]">
                        <p className="text-[#1A241E]">{st.phone || '—'}</p>
                        <p>{st.email || '—'}</p>
                      </td>
                      <td className="py-3.5 px-3 text-xs text-[#5A665F]">
                        {PAYMENT_ARRANGEMENT_LABELS[st.paymentArrangement].shortLabel}
                      </td>
                      <td className="py-3.5 px-3 text-right tabular-nums text-[#1A241E]">
                        {st.totalStock}
                      </td>
                      <td className="py-3.5 px-3 text-right tabular-nums font-medium text-[#1B4332]">
                        {formatBDT(st.totalSalesAmount)}
                      </td>
                      <td className="py-3.5 px-3 text-right tabular-nums font-semibold text-[#7A3E00]">
                        {formatBDT(st.outstandingDue)}
                      </td>
                      <td className={`py-3.5 px-3 text-xs font-semibold ${STATUS_TEXT_COLOR[status]}`}>
                        {st.isArchived ? 'Archived' : STATUS_LABEL[status]}
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        <div className="inline-flex items-center justify-end gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              setDetailTab('activity');
                              setSelectedStoreId(st.storeId);
                            }}
                            className="text-xs font-semibold text-[#1B4332] hover:underline whitespace-nowrap"
                          >
                            Manage
                          </button>
                          {st.isArchived && (
                            <button
                              type="button"
                              disabled={deletingStoreId === st.storeId}
                              onClick={() => void handleDeleteArchivedStore(st)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 hover:text-red-900 disabled:opacity-50 whitespace-nowrap"
                              aria-label={`Permanently delete ${st.storeName}`}
                            >
                              {deletingStoreId === st.storeId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                              Delete
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      {deleteModal}
    </div>
  );
}
