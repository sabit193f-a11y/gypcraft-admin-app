import { useMemo, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { AlertTriangle, Check, Copy, Loader2, RefreshCw, ShoppingBag, Trash2 } from 'lucide-react';
import { DIRECT_SALES_RULES_SNIPPET, PAYMENT_METHODS } from '../constants/catalog';
import { deleteDirectSale, DirectSalePermissionError, recordDirectSale } from '../services/adminService';
import type { CatalogProduct, DirectSale } from '../types/models';
import {
  calculateDirectSaleTotal,
  CUSTOMER_PHONE_REGEX,
  DIRECT_SALE_LIMITS,
  formatBDT,
  formatDateTime,
  generateIdempotencyKey,
  resolveStockRestoreQty,
  validateDirectSaleInput,
} from '../utils/adminLedger';

interface DirectSalesViewProps {
  adminUid: string;
  products: CatalogProduct[];
  sales: DirectSale[];
  rulesMissing: boolean;
  loading?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  onSalesChange: Dispatch<SetStateAction<DirectSale[]>>;
  onReload: () => void;
  onLoadMore?: () => void;
  onRulesMissing?: () => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}

export function DirectSalesView({
  adminUid,
  products,
  sales,
  rulesMissing,
  loading = false,
  hasMore = false,
  loadingMore = false,
  onSalesChange,
  onReload,
  onLoadMore,
  onRulesMissing,
  onToast,
}: DirectSalesViewProps) {
  const [productId, setProductId] = useState(products[0]?.id || '');
  const [quantity, setQuantity] = useState('1');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<string>('Cash');
  const [note, setNote] = useState('');
  const [deductGlobal, setDeductGlobal] = useState(true);
  const [busy, setBusy] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<DirectSale | null>(null);
  const [copiedRule, setCopiedRule] = useState(false);

  const submitLock = useRef(false);
  const pendingSaleIdRef = useRef<string | null>(null);

  // If the previously selected product was deleted, fall back cleanly to the first available product
  const activeProductId = useMemo(() => {
    if (productId && products.some((p) => p.id === productId)) return productId;
    return products[0]?.id ?? '';
  }, [productId, products]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === activeProductId) ?? null,
    [products, activeProductId]
  );

  // Clear pending idempotency key whenever the user edits form inputs
  const resetPendingKey = () => {
    pendingSaleIdRef.current = null;
  };

  const trimmedQty = quantity.trim();
  const parsedQty = trimmedQty === '' ? Number.NaN : Number(trimmedQty);
  const qtyValid =
    Number.isInteger(parsedQty) &&
    parsedQty >= DIRECT_SALE_LIMITS.minQty &&
    parsedQty <= DIRECT_SALE_LIMITS.maxQty;

  const customerPrice = selectedProduct?.customerPrice ?? null;
  const priceCheck = useMemo(
    () => (selectedProduct ? calculateDirectSaleTotal(qtyValid ? parsedQty : 1, customerPrice) : null),
    [selectedProduct, qtyValid, parsedQty, customerPrice]
  );
  const hasValidCustomerPrice = Boolean(priceCheck?.ok);
  const totalPreview = qtyValid && priceCheck?.ok ? priceCheck.totalAmount : null;

  const stockInsufficient =
    Boolean(selectedProduct) &&
    deductGlobal &&
    qtyValid &&
    parsedQty > (selectedProduct?.availableSupply ?? 0);

  const trimmedPhone = customerPhone.trim();
  const phoneInvalid = trimmedPhone.length > 0 && !CUSTOMER_PHONE_REGEX.test(trimmedPhone);

  const totalRevenue = sales.reduce((s, d) => s + d.totalAmount, 0);
  const totalUnits = sales.reduce((s, d) => s + d.quantity, 0);

  const canSubmit =
    !busy &&
    !rulesMissing &&
    products.length > 0 &&
    Boolean(selectedProduct) &&
    qtyValid &&
    hasValidCustomerPrice &&
    !stockInsufficient &&
    !phoneInvalid;

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(DIRECT_SALES_RULES_SNIPPET);
      setCopiedRule(true);
      setTimeout(() => setCopiedRule(false), 1800);
    } catch {
      setCopiedRule(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitLock.current || rulesMissing) return;

    if (!selectedProduct) {
      onToast('error', 'Select a valid product from the catalog first.');
      return;
    }

    const inputCheck = validateDirectSaleInput({
      productId: selectedProduct.id,
      productName: selectedProduct.name,
      quantity: parsedQty,
      customerName,
      customerPhone,
      paymentMethod,
      note,
      allowedPaymentMethods: PAYMENT_METHODS,
    });
    if (!inputCheck.ok) {
      onToast('error', inputCheck.error);
      return;
    }

    const totalCheck = calculateDirectSaleTotal(parsedQty, selectedProduct.customerPrice);
    if (!totalCheck.ok) {
      onToast('error', totalCheck.error || 'Customer selling price is not configured for this product.');
      return;
    }

    if (deductGlobal && parsedQty > selectedProduct.availableSupply) {
      onToast(
        'error',
        `Insufficient stock. Only ${selectedProduct.availableSupply} ${selectedProduct.availableSupply === 1 ? 'unit is' : 'units are'} available in catalog.`
      );
      return;
    }

    // Reuse the same idempotency key across retries until the sale succeeds or inputs change
    if (!pendingSaleIdRef.current) {
      pendingSaleIdRef.current = generateIdempotencyKey('dsale');
    }
    const saleId = pendingSaleIdRef.current;

    submitLock.current = true;
    setBusy(true);
    try {
      const { sale: created, duplicate } = await recordDirectSale({
        adminUid,
        saleId,
        product: selectedProduct,
        quantity: parsedQty,
        customerName,
        customerPhone,
        paymentMethod,
        note,
        deductGlobalSupply: deductGlobal,
      });

      pendingSaleIdRef.current = null;
      onSalesChange((prev) => {
        if (prev.some((s) => s.id === created.id)) return prev;
        return [created, ...prev];
      });
      setQuantity('1');
      setCustomerName('');
      setCustomerPhone('');
      setNote('');

      if (duplicate) {
        onToast('info', 'This direct sale was already recorded. Duplicate prevented.');
      } else {
        onToast(
          'success',
          `Direct sale recorded: ${created.quantity} × ${created.productName} (${formatBDT(created.totalAmount)}).`
        );
      }
    } catch (err) {
      if (err instanceof DirectSalePermissionError) {
        onRulesMissing?.();
      }
      onToast('error', err instanceof Error ? err.message : 'Failed to record direct sale.');
    } finally {
      setBusy(false);
      submitLock.current = false;
    }
  };

  const handleConfirmDelete = async (sale: DirectSale) => {
    if (deletingId) return;
    setDeletingId(sale.id);
    try {
      const result = await deleteDirectSale(sale.id);
      onSalesChange((prev) => prev.filter((s) => s.id !== sale.id));
      setConfirmDelete(null);

      if (result.restoredQty > 0) {
        onToast(
          'success',
          `Direct sale removed and ${result.restoredQty} ${result.restoredQty === 1 ? 'unit' : 'units'} restored to catalog stock.`
        );
      } else if (result.productMissing) {
        onToast(
          'info',
          'Direct sale removed. The product no longer exists in catalog, so stock could not be restored.'
        );
      } else {
        onToast('success', 'Direct sale entry removed (catalog stock unchanged).');
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to remove entry.');
    } finally {
      setDeletingId(null);
    }
  };

  const confirmRestoreQty = confirmDelete ? resolveStockRestoreQty(confirmDelete) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-sm text-[#5A665F]">Tracked separately from store wholesale using Customer Selling Price</p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1A241E] mt-0.5">
            Direct Customer Sales
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-sm tabular-nums">
          <div>
            <span className="text-[#5A665F]">Units Sold: </span>
            <span className="font-semibold text-[#1A241E]">{totalUnits}</span>
          </div>
          <div>
            <span className="text-[#5A665F]">Direct Revenue: </span>
            <span className="font-semibold text-[#1B4332]">{formatBDT(totalRevenue)}</span>
            {hasMore && (
              <span className="block text-[11px] text-[#7A3E00]">
                Loaded latest {sales.length} sales
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={onReload}
            className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl border border-[#D8CEBE] bg-white text-xs font-semibold text-[#1A241E] hover:bg-[#F2ECE1] disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {rulesMissing && (
        <div className="rounded-2xl border border-[#DFC99B] bg-[#F7F1E3] p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-[#6B4E16]">
                Firestore rule required for /directSales
              </p>
              <p className="text-xs text-[#6B4E16] mt-0.5">
                Update your live shared Firestore rules with the <code className="bg-white/70 px-1 rounded">/directSales/{'{saleId}'}</code> block below so direct customer sales save cleanly with stock tracking and validation.
              </p>
            </div>
            <div className="flex gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopySnippet()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#C9A45C] text-xs font-semibold text-[#1B4332]"
              >
                {copiedRule ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedRule ? 'Copied' : 'Copy Rule'}
              </button>
              <button
                type="button"
                onClick={onReload}
                className="px-3 py-1.5 rounded-lg bg-[#1B4332] text-white text-xs font-semibold"
              >
                Retry
              </button>
            </div>
          </div>
          <pre className="text-[11px] bg-white/80 border border-[#E5DDD0] rounded-xl p-3 overflow-x-auto text-[#1A241E]">
            {DIRECT_SALES_RULES_SNIPPET}
          </pre>
        </div>
      )}

      {/* Direct Sale Form */}
      <form onSubmit={handleSubmit} className="bg-white border border-[#E5DDD0] rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="font-display text-lg font-semibold text-[#1A241E]">Record Direct Sale</h2>
          {selectedProduct && (
            <p className="text-xs text-[#5A665F] tabular-nums">
              Customer Price{' '}
              <strong className={hasValidCustomerPrice ? 'text-[#1B4332]' : 'text-[#B42318]'}>
                {hasValidCustomerPrice && priceCheck ? formatBDT(priceCheck.unitPrice) : 'Not set'}
              </strong>{' '}
              · Stock{' '}
              <strong className={stockInsufficient ? 'text-[#B42318]' : 'text-[#1A241E]'}>
                {selectedProduct.availableSupply}
              </strong>{' '}
              · Total{' '}
              <strong className="text-[#1B4332] text-sm">
                {totalPreview !== null ? formatBDT(totalPreview) : '—'}
              </strong>
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="md:col-span-2 space-y-1.5">
            <label htmlFor="ds-product" className="block text-xs font-medium text-[#5A665F]">
              Product (Customer Price applied automatically)
            </label>
            <select
              id="ds-product"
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
                  const priceLabel =
                    p.customerPrice !== null && p.customerPrice > 0
                      ? formatBDT(Math.round(p.customerPrice))
                      : 'Price not set';
                  const statusSuffix = p.active ? '' : ' · Hidden';
                  return (
                    <option key={p.id} value={p.id}>
                      {p.name} · {priceLabel} (Stock: {p.availableSupply}){statusSuffix}
                    </option>
                  );
                })
              )}
            </select>
            {selectedProduct && !hasValidCustomerPrice && (
              <p className="text-xs text-[#B42318] flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                Set a Customer Selling Price (&gt; ৳0) in Products before selling this item.
              </p>
            )}
            {selectedProduct && !selectedProduct.active && (
              <p className="text-xs text-[#7A3E00]">
                Note: This product is currently hidden from the Store Owner App.
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="ds-qty" className="block text-xs font-medium text-[#5A665F]">
              Quantity (1–100,000)
            </label>
            <input
              id="ds-qty"
              type="number"
              min={DIRECT_SALE_LIMITS.minQty}
              max={DIRECT_SALE_LIMITS.maxQty}
              step={1}
              required
              value={quantity}
              onChange={(e) => {
                setQuantity(e.target.value);
                resetPendingKey();
              }}
              className={`w-full min-h-[42px] rounded-xl border bg-[#FAF7F2] px-3 text-sm tabular-nums text-[#1A241E] ${
                !qtyValid || stockInsufficient ? 'border-[#D92D20]' : 'border-[#D8CEBE]'
              }`}
            />
            {!qtyValid && (
              <p className="text-xs text-[#B42318]">Enter a whole number from 1 to 100,000.</p>
            )}
            {qtyValid && stockInsufficient && selectedProduct && (
              <p className="text-xs text-[#B42318]">
                Only {selectedProduct.availableSupply} available in catalog stock.
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="ds-method" className="block text-xs font-medium text-[#5A665F]">
              Payment Method
            </label>
            <select
              id="ds-method"
              value={paymentMethod}
              onChange={(e) => {
                setPaymentMethod(e.target.value);
                resetPendingKey();
              }}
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
          <div className="space-y-1.5">
            <label htmlFor="ds-customer-name" className="block text-xs font-medium text-[#5A665F]">
              Customer Name (optional)
            </label>
            <input
              id="ds-customer-name"
              type="text"
              maxLength={DIRECT_SALE_LIMITS.maxCustomerName}
              value={customerName}
              onChange={(e) => {
                setCustomerName(e.target.value);
                resetPendingKey();
              }}
              placeholder="Walk-in customer"
              className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="ds-customer-phone" className="block text-xs font-medium text-[#5A665F]">
              Phone Number (optional)
            </label>
            <input
              id="ds-customer-phone"
              type="tel"
              maxLength={DIRECT_SALE_LIMITS.maxCustomerPhone}
              value={customerPhone}
              onChange={(e) => {
                setCustomerPhone(e.target.value);
                resetPendingKey();
              }}
              placeholder="01XXXXXXXXX"
              className={`w-full min-h-[42px] rounded-xl border bg-[#FAF7F2] px-3 text-sm text-[#1A241E] ${
                phoneInvalid ? 'border-[#D92D20]' : 'border-[#D8CEBE]'
              }`}
            />
            {phoneInvalid && (
              <p className="text-xs text-[#B42318]">Use 6–24 digits, spaces, +, -, or parentheses.</p>
            )}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="ds-note" className="block text-xs font-medium text-[#5A665F]">
              Order Note (optional)
            </label>
            <input
              id="ds-note"
              type="text"
              maxLength={DIRECT_SALE_LIMITS.maxNote}
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                resetPendingKey();
              }}
              placeholder="Delivery or receipt note"
              className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
            />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-[#5A665F] cursor-pointer">
            <input
              type="checkbox"
              checked={deductGlobal}
              onChange={(e) => {
                setDeductGlobal(e.target.checked);
                resetPendingKey();
              }}
              className="w-4 h-4 accent-[#1B4332]"
            />
            Deduct sold quantity from catalog available stock
          </label>
          <button
            type="submit"
            disabled={!canSubmit}
            className="inline-flex items-center justify-center gap-2 px-5 min-h-[44px] rounded-xl bg-[#1B4332] text-white text-sm font-semibold hover:bg-[#133024] disabled:opacity-55 whitespace-nowrap"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShoppingBag className="w-4 h-4" />}
            Record Direct Sale
          </button>
        </div>
      </form>

      {/* Sales Table */}
      <div className="bg-white border border-[#E5DDD0] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#EFEAE0] flex items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold text-[#1A241E]">Direct Sales History</h2>
          <span className="text-xs text-[#5A665F] tabular-nums">
            {sales.length} {sales.length === 1 ? 'entry' : 'entries'}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[740px]">
            <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
              <tr>
                <th className="py-2.5 px-5 font-medium">Date</th>
                <th className="py-2.5 px-3 font-medium">Product</th>
                <th className="py-2.5 px-3 font-medium">Customer</th>
                <th className="py-2.5 px-3 font-medium">Stock</th>
                <th className="py-2.5 px-3 font-medium text-right">Qty</th>
                <th className="py-2.5 px-3 font-medium text-right">Price</th>
                <th className="py-2.5 px-3 font-medium text-right">Total</th>
                <th className="py-2.5 px-5 font-medium text-right">Remove</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2ECE1]">
              {sales.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-[#5A665F]">
                    {loading ? 'Loading direct sales…' : 'No direct customer sales recorded yet.'}
                  </td>
                </tr>
              ) : (
                sales.map((sale) => {
                  const restoreQty = resolveStockRestoreQty(sale);
                  const stockLabel =
                    sale.stockDeducted === true && restoreQty > 0
                      ? `−${restoreQty}`
                      : sale.stockDeducted === false
                        ? 'No change'
                        : 'Untracked';
                  const stockClass =
                    sale.stockDeducted === true && restoreQty > 0
                      ? 'text-[#1B4332]'
                      : 'text-[#5A665F]';

                  return (
                    <tr key={sale.id}>
                      <td className="py-3 px-5 text-xs text-[#5A665F] tabular-nums whitespace-nowrap">
                        {formatDateTime(sale.createdAt)}
                      </td>
                      <td className="py-3 px-3 font-medium text-[#1A241E]">
                        <p>{sale.productName}</p>
                        <p className="text-xs text-[#5A665F]">
                          {sale.paymentMethod}
                          {sale.note ? ` · ${sale.note}` : ''}
                        </p>
                      </td>
                      <td className="py-3 px-3 text-xs text-[#5A665F]">
                        <p className="text-[#1A241E]">{sale.customerName || 'Walk-in'}</p>
                        {sale.customerPhone && <p>{sale.customerPhone}</p>}
                      </td>
                      <td className={`py-3 px-3 text-xs font-medium tabular-nums whitespace-nowrap ${stockClass}`}>
                        {stockLabel}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums">{sale.quantity}</td>
                      <td className="py-3 px-3 text-right tabular-nums text-[#5A665F]">
                        {formatBDT(sale.unitPrice)}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums font-semibold text-[#1B4332]">
                        {formatBDT(sale.totalAmount)}
                      </td>
                      <td className="py-3 px-5 text-right">
                        <button
                          type="button"
                          disabled={deletingId === sale.id}
                          onClick={() => setConfirmDelete(sale)}
                          aria-label={`Remove direct sale ${sale.productName}`}
                          className="inline-flex items-center justify-center min-w-[40px] min-h-[40px] rounded-xl text-[#B42318] hover:bg-[#FEF4F3] disabled:opacity-50"
                        >
                          {deletingId === sale.id ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Trash2 className="w-4 h-4" />
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {hasMore && onLoadMore && (
          <div className="px-5 py-3.5 border-t border-[#EFEAE0] flex justify-center">
            <button
              type="button"
              disabled={loadingMore}
              onClick={onLoadMore}
              className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-xl border border-[#D8CEBE] bg-white text-xs font-semibold text-[#1A241E] hover:bg-[#F2ECE1] disabled:opacity-60"
            >
              {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Load older sales
            </button>
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4 gc-fade-in">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-sale-title"
            className="bg-white border border-[#E5DDD0] rounded-2xl max-w-sm w-full p-6 space-y-4"
          >
            <h2 id="delete-sale-title" className="font-display text-lg font-semibold text-[#1A241E]">
              Remove direct sale?
            </h2>
            <div className="space-y-2 text-sm text-[#5A665F]">
              <p>
                Remove <span className="font-semibold text-[#1A241E]">{confirmDelete.quantity} × {confirmDelete.productName}</span> ({formatBDT(confirmDelete.totalAmount)})?
              </p>
              <p className="text-xs rounded-xl bg-[#FAF7F2] border border-[#E5DDD0] px-3 py-2">
                {confirmDelete.stockDeducted === true && confirmRestoreQty > 0
                  ? `This will atomically restore ${confirmRestoreQty} ${confirmRestoreQty === 1 ? 'unit' : 'units'} to catalog available stock.`
                  : confirmDelete.stockDeducted === false
                    ? 'This sale did not deduct catalog stock, so stock levels will stay unchanged.'
                    : 'Legacy sale record (stock deduction was not tracked). Deleting removes the entry without changing catalog stock.'}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deletingId === confirmDelete.id}
                onClick={() => setConfirmDelete(null)}
                className="px-4 min-h-[40px] rounded-xl border border-[#D8CEBE] text-sm font-medium text-[#5A665F] hover:bg-[#F2ECE1] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingId === confirmDelete.id}
                onClick={() => void handleConfirmDelete(confirmDelete)}
                className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-xl bg-[#B42318] text-white text-sm font-semibold hover:bg-[#912018] disabled:opacity-60"
              >
                {deletingId === confirmDelete.id && <Loader2 className="w-4 h-4 animate-spin" />}
                Remove Sale
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
