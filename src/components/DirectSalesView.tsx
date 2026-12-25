import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Check, Copy, Loader2, ShoppingBag, Trash2 } from 'lucide-react';
import { DIRECT_SALES_RULES_SNIPPET, PAYMENT_METHODS } from '../constants/catalog';
import { deleteDirectSale, recordDirectSale } from '../services/adminService';
import type { CatalogProduct, DirectSale } from '../types/models';
import { formatBDT, formatDateTime, generateIdempotencyKey } from '../utils/adminLedger';

interface DirectSalesViewProps {
  adminUid: string;
  products: CatalogProduct[];
  sales: DirectSale[];
  rulesMissing: boolean;
  onSalesChange: (sales: DirectSale[]) => void;
  onReload: () => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}

export function DirectSalesView({
  adminUid,
  products,
  sales,
  rulesMissing,
  onSalesChange,
  onReload,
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
  const [copiedRule, setCopiedRule] = useState(false);
  const submitLock = useRef(false);

  const activeProductId = productId || products[0]?.id || '';
  const selectedProduct = useMemo(
    () => products.find((p) => p.id === activeProductId) ?? null,
    [products, activeProductId]
  );

  const qtyNum = Math.max(0, Math.round(Number(quantity) || 0));
  const totalPreview = selectedProduct ? qtyNum * selectedProduct.customerPrice : 0;

  const totalRevenue = sales.reduce((s, d) => s + d.totalAmount, 0);
  const totalUnits = sales.reduce((s, d) => s + d.quantity, 0);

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
    if (submitLock.current || !selectedProduct) return;
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty <= 0 || qty > 100000) {
      onToast('error', 'Enter a whole number quantity between 1 and 100,000.');
      return;
    }

    submitLock.current = true;
    setBusy(true);
    try {
      const created = await recordDirectSale({
        adminUid,
        saleId: generateIdempotencyKey('dsale'),
        product: selectedProduct,
        quantity: qty,
        customerName,
        customerPhone,
        paymentMethod,
        note,
        deductGlobalSupply: deductGlobal,
      });
      onSalesChange([created, ...sales]);
      setQuantity('1');
      setCustomerName('');
      setCustomerPhone('');
      setNote('');
      onToast('success', `Direct sale recorded: ${qty} × ${selectedProduct.name} (${formatBDT(created.totalAmount)}).`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to record direct sale.');
    } finally {
      setBusy(false);
      submitLock.current = false;
    }
  };

  const handleDelete = async (sale: DirectSale) => {
    try {
      await deleteDirectSale(sale.id);
      onSalesChange(sales.filter((s) => s.id !== sale.id));
      onToast('success', 'Direct sale entry removed.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to remove entry.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-sm text-[#5A665F]">Tracked separately from store wholesale using Customer Selling Price</p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1A241E] mt-0.5">
            Direct Customer Sales
          </h1>
        </div>
        <div className="flex items-center gap-5 text-sm tabular-nums">
          <div>
            <span className="text-[#5A665F]">Units Sold: </span>
            <span className="font-semibold text-[#1A241E]">{totalUnits}</span>
          </div>
          <div>
            <span className="text-[#5A665F]">Direct Revenue: </span>
            <span className="font-semibold text-[#1B4332]">{formatBDT(totalRevenue)}</span>
          </div>
        </div>
      </div>

      {rulesMissing && (
        <div className="rounded-2xl border border-[#DFC99B] bg-[#F7F1E3] p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-[#6B4E16]">
                One-time Firestore rule required for /directSales
              </p>
              <p className="text-xs text-[#6B4E16] mt-0.5">
                Your live shared Firestore rules do not yet include the new <code className="bg-white/70 px-1 rounded">/directSales/{'{saleId}'}</code> block. Add this snippet in Firebase Console → Firestore Rules so direct customer sales save cleanly without touching the Store Owner App.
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
              Customer Price <strong className="text-[#1B4332]">{formatBDT(selectedProduct.customerPrice)}</strong> · Total{' '}
              <strong className="text-[#1B4332] text-sm">{formatBDT(totalPreview)}</strong>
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
              onChange={(e) => setProductId(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
            >
              {products.length === 0 ? (
                <option value="">No products in catalog</option>
              ) : (
                products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — Customer {formatBDT(p.customerPrice)} (Wholesale {formatBDT(p.wholesalePrice)})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="ds-qty" className="block text-xs font-medium text-[#5A665F]">
              Quantity
            </label>
            <input
              id="ds-qty"
              type="number"
              min={1}
              max={100000}
              step={1}
              required
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm tabular-nums text-[#1A241E]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="ds-method" className="block text-xs font-medium text-[#5A665F]">
              Payment Method
            </label>
            <select
              id="ds-method"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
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
            maxLength={100}
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            placeholder="Customer name (optional)"
            aria-label="Customer name"
            className="min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
          />
          <input
            type="tel"
            maxLength={24}
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
            placeholder="Phone number (optional)"
            aria-label="Customer phone"
            className="min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
          />
          <input
            type="text"
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Order note (optional)"
            aria-label="Sale note"
            className="min-h-[42px] rounded-xl border border-[#D8CEBE] bg-[#FAF7F2] px-3 text-sm text-[#1A241E]"
          />
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-[#5A665F] cursor-pointer">
            <input
              type="checkbox"
              checked={deductGlobal}
              onChange={(e) => setDeductGlobal(e.target.checked)}
              className="w-4 h-4 accent-[#1B4332]"
            />
            Deduct sold quantity from catalog available stock
          </label>
          <button
            type="submit"
            disabled={busy || rulesMissing || products.length === 0}
            className="inline-flex items-center justify-center gap-2 px-5 min-h-[42px] rounded-xl bg-[#1B4332] text-white text-sm font-semibold hover:bg-[#133024] disabled:opacity-55 whitespace-nowrap"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShoppingBag className="w-4 h-4" />}
            Record Direct Sale
          </button>
        </div>
      </form>

      {/* Sales Table */}
      <div className="bg-white border border-[#E5DDD0] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#EFEAE0]">
          <h2 className="font-display text-lg font-semibold text-[#1A241E]">Direct Sales History</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[680px]">
            <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
              <tr>
                <th className="py-2.5 px-5 font-medium">Date</th>
                <th className="py-2.5 px-3 font-medium">Product</th>
                <th className="py-2.5 px-3 font-medium">Customer</th>
                <th className="py-2.5 px-3 font-medium text-right">Qty</th>
                <th className="py-2.5 px-3 font-medium text-right">Price</th>
                <th className="py-2.5 px-3 font-medium text-right">Total</th>
                <th className="py-2.5 px-5 font-medium text-right">Remove</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2ECE1]">
              {sales.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#5A665F]">
                    No direct customer sales recorded yet.
                  </td>
                </tr>
              ) : (
                sales.map((sale) => (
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
                      <p>{sale.customerPhone}</p>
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
                        onClick={() => void handleDelete(sale)}
                        aria-label={`Remove direct sale ${sale.productName}`}
                        className="p-1.5 rounded-lg text-[#B42318] hover:bg-[#FEF4F3]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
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
