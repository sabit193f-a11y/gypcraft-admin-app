import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Loader2, Truck } from 'lucide-react';
import { adminConfirmSupply, updateRestockOrderStatus } from '../services/adminService';
import type {
  CatalogProduct,
  RestockOrder,
  RestockOrderStatus,
  StoreAccount,
  StoreInventoryItem,
  StoreTransaction,
} from '../types/models';
import {
  auditCatalogAndInventoryIds,
  checkLegacySupplyBlock,
  findInventoryByProductId,
  formatBDT,
  formatDateTime,
  generateIdempotencyKey,
  getLegacyCanonicalId,
  resolveCanonicalProductId,
  validateSupplyInput,
} from '../utils/adminLedger';

interface SupplyViewProps {
  adminUid: string;
  stores: StoreAccount[];
  products: CatalogProduct[];
  transactions: StoreTransaction[];
  inventoriesByStore: Record<string, StoreInventoryItem[]>;
  restockOrders: RestockOrder[];
  preselectedStoreId?: string;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
  onRefreshLedger: () => void;
}

export function SupplyView({
  adminUid,
  stores,
  products,
  transactions,
  inventoriesByStore,
  restockOrders,
  preselectedStoreId,
  onToast,
  onRefreshLedger,
}: SupplyViewProps) {
  const [storeId, setStoreId] = useState(preselectedStoreId || stores[0]?.storeId || '');
  const [productId, setProductId] = useState(products[0]?.id || '');
  const [quantity, setQuantity] = useState('10');
  const [note, setNote] = useState('');
  const [deductGlobal, setDeductGlobal] = useState(true);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'history' | 'matrix' | 'orders'>('history');
  const submitLock = useRef(false);
  const pendingTxIdRef = useRef<string | null>(null);

  const resetPendingKey = () => {
    pendingTxIdRef.current = null;
  };

  useEffect(() => {
    if (preselectedStoreId && stores.some((s) => s.storeId === preselectedStoreId)) {
      setStoreId(preselectedStoreId);
      pendingTxIdRef.current = null;
    }
  }, [preselectedStoreId, stores]);

  const activeStoreId = useMemo(() => {
    if (storeId && stores.some((s) => s.storeId === storeId)) return storeId;
    return stores[0]?.storeId ?? '';
  }, [storeId, stores]);

  const activeProductId = useMemo(() => {
    if (productId && products.some((p) => p.id === productId)) return productId;
    return products[0]?.id ?? '';
  }, [productId, products]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === activeProductId) ?? null,
    [products, activeProductId]
  );

  const selectedStoreInv = useMemo(() => {
    if (!activeStoreId || !activeProductId) return null;
    const list = inventoriesByStore[activeStoreId] ?? [];
    return findInventoryByProductId(list, activeProductId);
  }, [inventoriesByStore, activeStoreId, activeProductId]);

  const selectedLegacyTarget = useMemo(
    () => (selectedProduct ? getLegacyCanonicalId(selectedProduct.id) : null),
    [selectedProduct]
  );

  const selectedCanonicalInv = useMemo(() => {
    if (!activeStoreId || !selectedLegacyTarget) return null;
    const list = inventoriesByStore[activeStoreId] ?? [];
    return findInventoryByProductId(list, selectedLegacyTarget);
  }, [inventoriesByStore, activeStoreId, selectedLegacyTarget]);

  const supplyHistory = useMemo(
    () => transactions.filter((tx) => tx.type === 'supply'),
    [transactions]
  );

  const allInventoryItems = useMemo(
    () => stores.flatMap((st) => inventoriesByStore[st.storeId] ?? []),
    [stores, inventoriesByStore]
  );

  const idAudit = useMemo(
    () => auditCatalogAndInventoryIds(products, allInventoryItems),
    [products, allInventoryItems]
  );

  const stockMatrix = useMemo(() => {
    const productMap = Object.fromEntries(products.map((p) => [p.id, p.name]));
    const canonicalNameMap = new Map<string, string>();
    for (const p of products) {
      const canonical = resolveCanonicalProductId(p.id);
      if (!canonicalNameMap.has(canonical) || p.id === canonical) {
        canonicalNameMap.set(canonical, p.name);
      }
    }
    const rows: {
      storeId: string;
      storeName: string;
      docId: string;
      productId: string;
      productName: string;
      currentStock: number;
      totalSupplied: number;
      totalSold: number;
      totalDamaged: number;
      legacyTarget: string | null;
      warning: string | null;
    }[] = [];
    for (const st of stores) {
      const items = inventoriesByStore[st.storeId] ?? [];
      for (const inv of items) {
        const docId = inv.docId ?? inv.productId;
        const rowKey = `${inv.storeId}:${docId}:${inv.productId}`;
        const issues = idAudit.inventoryIssuesByKey.get(rowKey);
        const canonicalId = resolveCanonicalProductId(docId);
        const legacyTarget = getLegacyCanonicalId(docId) ?? getLegacyCanonicalId(inv.productId);
        rows.push({
          storeId: st.storeId,
          storeName: st.storeName,
          docId,
          productId: inv.productId,
          productName:
            productMap[inv.productId] ??
            productMap[docId] ??
            canonicalNameMap.get(canonicalId) ??
            inv.productId,
          currentStock: inv.currentStock,
          totalSupplied: inv.totalSupplied,
          totalSold: inv.totalSold,
          totalDamaged: inv.totalDamaged,
          legacyTarget,
          warning: issues && issues.length > 0 ? issues[0].detail : null,
        });
      }
    }
    return rows;
  }, [stores, products, inventoriesByStore, idAudit]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLock.current) return;
    const qty = Number(quantity);
    if (!activeStoreId) {
      onToast('error', 'Select a store first.');
      return;
    }
    if (!selectedProduct) {
      onToast('error', 'Select a product first.');
      return;
    }
    const legacyBlock = checkLegacySupplyBlock(selectedProduct.id);
    if (legacyBlock.blocked) {
      onToast('error', legacyBlock.reason ?? 'Cannot supply to a deprecated legacy product ID.');
      return;
    }
    if (!Number.isInteger(qty) || qty <= 0 || qty > 100000) {
      onToast('error', 'Enter a whole number supply quantity between 1 and 100,000.');
      return;
    }

    if (!pendingTxIdRef.current) {
      pendingTxIdRef.current = generateIdempotencyKey('sup');
    }
    const txId = pendingTxIdRef.current;

    const check = validateSupplyInput({
      storeId: activeStoreId,
      productId: selectedProduct.id,
      txId,
      quantity: qty,
      note,
    });
    if (!check.ok) {
      onToast('error', check.error);
      return;
    }

    submitLock.current = true;
    setBusy(true);
    try {
      const result = await adminConfirmSupply({
        adminUid,
        storeId: activeStoreId,
        product: selectedProduct,
        quantity: qty,
        txId,
        note: note.trim() || 'Stock supply confirmed by GypCraft Admin.',
        deductGlobalSupply: deductGlobal,
      });
      pendingTxIdRef.current = null;
      setNote('');
      if (result.duplicate) {
        onToast('info', 'This supply was already recorded. Duplicate stock addition prevented.');
      } else {
        onToast(
          'success',
          `Supplied ${qty} × ${result.productName} (Store stock: ${result.currentStock}, Supplied: ${result.totalSupplied}).`
        );
      }
      onRefreshLedger();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Supply failed.');
    } finally {
      setBusy(false);
      submitLock.current = false;
    }
  };

  const handleOrderStatus = async (order: RestockOrder, status: RestockOrderStatus) => {
    try {
      await updateRestockOrderStatus({
        storeId: order.storeId,
        orderId: order.id,
        status,
        notifId: generateIdempotencyKey('notif'),
      });
      onToast('success', `Restock order marked ${status}.`);
      onRefreshLedger();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update order status.');
    }
  };

  const qtyPreview = Math.max(0, Math.round(Number(quantity) || 0));
  const valuePreview = selectedProduct ? qtyPreview * selectedProduct.wholesalePrice : 0;

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-[#5A665F]">Dispatch stock to individual stores using atomic transactions</p>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1A241E] mt-0.5">
          Supply Management
        </h1>
      </div>

      {/* Supply Form */}
      <form onSubmit={handleSubmit} className="bg-white border border-[#E5DDD0] rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="font-display text-lg font-semibold text-[#1A241E]">Confirm New Supply</h2>
          <p className="text-xs text-[#5A665F] tabular-nums">
            Supply Value: <span className="font-semibold text-[#1B4332]">{formatBDT(valuePreview)}</span>
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="sup-store" className="block text-xs font-medium text-[#5A665F]">
              Store
            </label>
            <select
              id="sup-store"
              required
              value={activeStoreId}
              onChange={(e) => {
                setStoreId(e.target.value);
                resetPendingKey();
              }}
              className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
            >
              {stores.length === 0 ? (
                <option value="">No registered stores</option>
              ) : (
                stores.map((st) => (
                  <option key={st.storeId} value={st.storeId}>
                    {st.storeName} ({st.ownerName})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="sup-product" className="block text-xs font-medium text-[#5A665F]">
              Product
            </label>
            <select
              id="sup-product"
              required
              value={activeProductId}
              onChange={(e) => {
                setProductId(e.target.value);
                resetPendingKey();
              }}
              className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
            >
              {products.length === 0 ? (
                <option value="">No products in catalog</option>
              ) : (
                products.map((p) => {
                  const isLegacy = getLegacyCanonicalId(p.id) !== null;
                  const tags = [
                    !p.active ? 'Inactive' : '',
                    isLegacy ? 'Legacy ID' : '',
                  ]
                    .filter(Boolean)
                    .join(', ');
                  return (
                    <option key={p.id} value={p.id}>
                      {p.name} — {formatBDT(p.wholesalePrice)} (Avail: {p.availableSupply})
                      {tags ? ` [${tags}]` : ''}
                    </option>
                  );
                })
              )}
            </select>
            {selectedProduct && (
              <div className="space-y-0.5">
                <p className="text-[11px] text-[#5A665F] tabular-nums">
                  ID: <code className="bg-[#F2ECE1] px-1 rounded">{selectedProduct.id}</code> · Store Stock:{' '}
                  <strong className="text-[#1A241E]">{selectedStoreInv?.currentStock ?? 0}</strong> · Supplied:{' '}
                  <strong className="text-[#1A241E]">{selectedStoreInv?.totalSupplied ?? 0}</strong>
                </p>
                {selectedLegacyTarget && (
                  <p className="text-[11px] font-semibold text-[#B42318]">
                    {selectedProduct.active
                      ? `Legacy ID alias: "${selectedProduct.id}" maps to canonical ID "${selectedLegacyTarget}". Avoid supplying to this legacy ID to prevent split stock.`
                      : `Inactive legacy ID: "${selectedProduct.id}" maps to canonical ID "${selectedLegacyTarget}". Do not supply to this inactive legacy product.`}
                  </p>
                )}
                {selectedLegacyTarget && selectedCanonicalInv && (
                  <p className="text-[11px] text-[#5A665F] tabular-nums">
                    Canonical ID <code className="bg-[#F2ECE1] px-1 rounded">{selectedLegacyTarget}</code> stock:{' '}
                    <strong className="text-[#1A241E]">{selectedCanonicalInv.currentStock}</strong> · Supplied:{' '}
                    <strong className="text-[#1A241E]">{selectedCanonicalInv.totalSupplied}</strong>
                  </p>
                )}
                {!selectedProduct.active && !selectedLegacyTarget && (
                  <p className="text-[11px] font-semibold text-[#9A6700]">
                    Warning: This product is inactive and hidden in the Store Owner App.
                  </p>
                )}
                {idAudit.catalogMismatches.has(selectedProduct.id) && (
                  <p className="text-[11px] text-[#B42318]">
                    Doc ID mismatch: id field is &quot;{idAudit.catalogMismatches.get(selectedProduct.id)}&quot;
                  </p>
                )}
                {idAudit.duplicateNameIds.has(selectedProduct.id) && (
                  <p className="text-[11px] text-[#9A6700]">
                    Duplicate product name exists in catalog with multiple IDs. Verify which ID the Store Owner App uses.
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="sup-qty" className="block text-xs font-medium text-[#5A665F]">
              Quantity (Units)
            </label>
            <input
              id="sup-qty"
              type="number"
              min={1}
              max={100000}
              step={1}
              required
              value={quantity}
              onChange={(e) => {
                setQuantity(e.target.value);
                resetPendingKey();
              }}
              className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm tabular-nums text-[#1A241E]"
            />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <input
            type="text"
            maxLength={300}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              resetPendingKey();
            }}
            placeholder="Optional delivery note (challan number, courier, etc.)"
            aria-label="Supply note"
            className="flex-1 min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
          />
          <label className="inline-flex items-center gap-2 text-xs text-[#5A665F] whitespace-nowrap cursor-pointer">
            <input
              type="checkbox"
              checked={deductGlobal}
              onChange={(e) => {
                setDeductGlobal(e.target.checked);
                resetPendingKey();
              }}
              className="w-4 h-4 accent-[#1B4332]"
            />
            Deduct from catalog stock
          </label>
          <button
            type="submit"
            disabled={busy || stores.length === 0 || products.length === 0 || selectedLegacyTarget !== null}
            className="inline-flex items-center justify-center gap-2 px-5 min-h-[42px] rounded-xl bg-[#1B4332] text-white text-sm font-semibold hover:bg-[#133024] disabled:opacity-55 whitespace-nowrap"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Truck className="w-4 h-4" />}
            Confirm Supply
          </button>
        </div>
      </form>

      {/* Tabs */}
      <div className="bg-white border border-[#E5DDD0] rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[#EFEAE0]">
          <div className="inline-flex items-center gap-1 p-1 bg-[#F2ECE1] rounded-xl">
            {([
              ['history', `Supply History (${supplyHistory.length})`],
              ['matrix', `Store Inventory (${stockMatrix.length})`],
              ['orders', `Restock Orders (${restockOrders.length})`],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                  tab === key ? 'bg-white text-[#1B4332] shadow-xs' : 'text-[#5A665F] hover:text-[#1A241E]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {tab === 'history' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[660px]">
              <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Date</th>
                  <th className="py-2.5 px-3 font-medium">Store</th>
                  <th className="py-2.5 px-3 font-medium">Product</th>
                  <th className="py-2.5 px-3 font-medium text-right">Qty</th>
                  <th className="py-2.5 px-3 font-medium text-right">Unit Price</th>
                  <th className="py-2.5 px-5 font-medium text-right">Total Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE1]">
                {supplyHistory.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[#5A665F]">
                      No supply entries recorded yet.
                    </td>
                  </tr>
                ) : (
                  supplyHistory.map((tx) => (
                    <tr key={`${tx.storeId}-${tx.id}`}>
                      <td className="py-3 px-5 text-xs text-[#5A665F] tabular-nums whitespace-nowrap">
                        {formatDateTime(tx.createdAt)}
                      </td>
                      <td className="py-3 px-3 font-medium text-[#1A241E]">{tx.storeName || tx.storeId}</td>
                      <td className="py-3 px-3 text-[#1A241E]">
                        <p>{tx.productName}</p>
                        {tx.note && <p className="text-xs text-[#5A665F]">{tx.note}</p>}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums font-medium">{tx.quantity}</td>
                      <td className="py-3 px-3 text-right tabular-nums text-[#5A665F]">{formatBDT(tx.unitPrice)}</td>
                      <td className="py-3 px-5 text-right tabular-nums font-semibold text-[#1B4332]">
                        {formatBDT(tx.totalAmount)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : tab === 'matrix' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[640px]">
              <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Store</th>
                  <th className="py-2.5 px-3 font-medium">Product</th>
                  <th className="py-2.5 px-3 font-medium text-right">Current Units</th>
                  <th className="py-2.5 px-3 font-medium text-right">Supplied</th>
                  <th className="py-2.5 px-3 font-medium text-right">Sold</th>
                  <th className="py-2.5 px-5 font-medium text-right">Damaged</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE1]">
                {stockMatrix.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[#5A665F]">
                      No store inventory records yet.
                    </td>
                  </tr>
                ) : (
                  stockMatrix.map((row) => (
                    <tr key={`${row.storeId}-${row.docId}-${row.productId}`}>
                      <td className="py-3 px-5 font-medium text-[#1A241E]">{row.storeName}</td>
                      <td className="py-3 px-3 text-[#1A241E]">
                        <p>{row.productName}</p>
                        <p className="text-[11px] text-[#5A665F]">
                          doc: <code className="bg-[#F2ECE1] px-1 rounded">{row.docId}</code>
                          {row.docId !== row.productId && (
                            <> · field: <code className="bg-[#FEF4F3] text-[#B42318] px-1 rounded">{row.productId}</code></>
                          )}
                        </p>
                        {row.legacyTarget && (
                          <p className="text-[11px] text-[#9A6700] mt-0.5">
                            Legacy alias → <code className="bg-[#FBF4E4] px-1 rounded">{row.legacyTarget}</code>
                          </p>
                        )}
                        {row.warning && (
                          <p className="text-[11px] text-[#B42318] mt-0.5">{row.warning}</p>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums font-semibold text-[#1B4332]">
                        {row.currentStock}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums text-[#5A665F]">{row.totalSupplied}</td>
                      <td className="py-3 px-3 text-right tabular-nums text-[#5A665F]">{row.totalSold}</td>
                      <td className="py-3 px-5 text-right tabular-nums text-[#5A665F]">{row.totalDamaged}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[680px]">
              <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Date</th>
                  <th className="py-2.5 px-3 font-medium">Store</th>
                  <th className="py-2.5 px-3 font-medium">Requested Items</th>
                  <th className="py-2.5 px-3 font-medium text-right">Est. Total</th>
                  <th className="py-2.5 px-5 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE1]">
                {restockOrders.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[#5A665F]">
                      No WhatsApp restock requests logged yet.
                    </td>
                  </tr>
                ) : (
                  restockOrders.map((ord) => (
                    <tr key={`${ord.storeId}-${ord.id}`}>
                      <td className="py-3 px-5 text-xs text-[#5A665F] tabular-nums whitespace-nowrap">
                        {formatDateTime(ord.createdAt)}
                      </td>
                      <td className="py-3 px-3 font-medium text-[#1A241E]">{ord.storeName}</td>
                      <td className="py-3 px-3 text-[#1A241E]">{ord.itemsSummary}</td>
                      <td className="py-3 px-3 text-right tabular-nums font-medium">
                        {formatBDT(ord.estimatedTotal)}
                      </td>
                      <td className="py-3 px-5 text-right">
                        <select
                          aria-label={`Order status for ${ord.storeName}`}
                          value={ord.status}
                          onChange={(e) =>
                            void handleOrderStatus(ord, e.target.value as RestockOrderStatus)
                          }
                          className="min-h-[34px] rounded-lg border border-[#D8CEBE] bg-[#FAF7F2] px-2 text-xs text-[#1A241E]"
                        >
                          <option value="whatsapp_draft">Draft</option>
                          <option value="confirmed">Confirmed</option>
                          <option value="dispatched">Dispatched</option>
                          <option value="cancelled">Cancelled</option>
                        </select>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
