import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, ClipboardCheck, RefreshCw } from 'lucide-react';
import type {
  AdminTab,
  CatalogProduct,
  DirectSale,
  StoreAccount,
  StorePayment,
  StoreTransaction,
} from '../types/models';
import {
  buildProductSalesReport,
  buildTimeSeriesReport,
  computeSuppliedValue,
  formatBDT,
  formatShortDate,
  getBestAndWorstProducts,
  type ReportPeriod,
} from '../utils/adminLedger';
import { ProductImage } from './ProductImage';

interface OverviewViewProps {
  stores: StoreAccount[];
  products: CatalogProduct[];
  transactions: StoreTransaction[];
  payments: StorePayment[];
  directSales: DirectSale[];
  directSalesHasMore?: boolean;
  pendingCorrectionsCount: number;
  ledgerLoading: boolean;
  onRefreshLedger: () => void;
  onNavigate: (tab: AdminTab) => void;
}

const TX_LABELS: Record<StoreTransaction['type'], string> = {
  supply: 'Supply',
  sale: 'Store Sale',
  damage: 'Damaged',
  payment: 'Payment',
  due_adjustment: 'Adjustment',
  correction: 'Correction',
};

export function OverviewView({
  stores,
  products,
  transactions,
  payments,
  directSales,
  directSalesHasMore = false,
  pendingCorrectionsCount,
  ledgerLoading,
  onRefreshLedger,
  onNavigate,
}: OverviewViewProps) {
  const [chartPeriod, setChartPeriod] = useState<ReportPeriod>('weekly');

  const totals = useMemo(() => {
    const storeSalesTotal = stores.reduce((s, st) => s + st.totalSalesAmount, 0);
    const directSalesTotal = directSales.reduce((s, d) => s + d.totalAmount, 0);
    const totalOutstandingDue = stores.reduce((s, st) => s + st.outstandingDue, 0);
    const totalPayments = stores.reduce((s, st) => s + st.totalPaymentsReceived, 0);
    const suppliedValue = computeSuppliedValue(transactions, stores, products);
    const totalSuppliedUnits = stores.reduce((s, st) => s + st.totalSupplied, 0);
    return {
      storeSalesTotal,
      directSalesTotal,
      combinedSales: storeSalesTotal + directSalesTotal,
      totalOutstandingDue,
      totalPayments,
      suppliedValue,
      totalSuppliedUnits,
    };
  }, [stores, directSales, transactions, products]);

  const series = useMemo(
    () => buildTimeSeriesReport(transactions, payments, directSales, chartPeriod),
    [transactions, payments, directSales, chartPeriod]
  );

  const productReport = useMemo(
    () => buildProductSalesReport(products, transactions, directSales),
    [products, transactions, directSales]
  );

  const { best, worst } = useMemo(() => getBestAndWorstProducts(productReport), [productReport]);

  const recentActivity = transactions.slice(0, 8);

  return (
    <div className="space-y-6 lg:space-y-8">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-sm text-[#5A665F]">Shared live ledger across all GypCraft stores</p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1A241E] mt-0.5 text-balance">
            Business Overview
          </h1>
        </div>
        <button
          type="button"
          onClick={onRefreshLedger}
          disabled={ledgerLoading}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-[#D8CEBE] bg-white text-sm font-medium text-[#1A241E] hover:bg-[#F2ECE1] disabled:opacity-60 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-4 h-4 ${ledgerLoading ? 'animate-spin' : ''}`} />
          Refresh Data
        </button>
      </div>

      {/* Pending Correction Requests Alert */}
      {pendingCorrectionsCount > 0 && (
        <button
          type="button"
          onClick={() => onNavigate('corrections')}
          className="w-full text-left rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3 hover:bg-amber-100/70 transition-colors"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-amber-200/70 text-amber-900 flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-amber-950">
                <span>Correction Requests</span>{' '}
                <span className="tabular-nums">({pendingCorrectionsCount} pending)</span>
              </p>
              <p className="text-xs text-amber-900/80">
                Review mistaken sale, damage, supply and payment entries from store owners.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-950 whitespace-nowrap">
            Review pending corrections <ArrowRight className="w-3.5 h-3.5" />
          </span>
        </button>
      )}

      {/* KPI Strip — single clean border grid, tabular numerals */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
        <div className="bg-white border border-[#E5DDD0] rounded-2xl p-4 sm:p-5">
          <p className="text-xs text-[#5A665F]">Total Stores</p>
          <p className="text-2xl sm:text-[28px] font-semibold text-[#1A241E] tabular-nums mt-1.5 leading-none">
            {stores.length}
          </p>
          <button
            type="button"
            onClick={() => onNavigate('stores')}
            className="mt-3 text-xs font-medium text-[#1B4332] hover:underline inline-flex items-center gap-1"
          >
            View stores <ArrowRight className="w-3 h-3" />
          </button>
        </div>

        <div className="bg-white border border-[#E5DDD0] rounded-2xl p-4 sm:p-5">
          <p className="text-xs text-[#5A665F]">Total Products</p>
          <p className="text-2xl sm:text-[28px] font-semibold text-[#1A241E] tabular-nums mt-1.5 leading-none">
            {products.length}
          </p>
          <p className="mt-3 text-xs text-[#5A665F] tabular-nums">
            {products.filter((p) => p.active).length} active
          </p>
        </div>

        <div className="bg-white border border-[#E5DDD0] rounded-2xl p-4 sm:p-5">
          <p className="text-xs text-[#5A665F]">Supplied Value</p>
          <p className="text-2xl sm:text-[28px] font-semibold text-[#1A241E] tabular-nums mt-1.5 leading-none">
            {formatBDT(totals.suppliedValue)}
          </p>
          <p className="mt-3 text-xs text-[#5A665F] tabular-nums">
            {totals.totalSuppliedUnits.toLocaleString('en-US')} units supplied
          </p>
        </div>

        <div className="bg-white border border-[#E5DDD0] rounded-2xl p-4 sm:p-5">
          <p className="text-xs text-[#5A665F]">Total Sales</p>
          <p className="text-2xl sm:text-[28px] font-semibold text-[#1B4332] tabular-nums mt-1.5 leading-none">
            {formatBDT(totals.combinedSales)}
          </p>
          <p className="mt-3 text-xs text-[#5A665F] tabular-nums">
            Store {formatBDT(totals.storeSalesTotal)} · Direct {formatBDT(totals.directSalesTotal)}
          </p>
          {directSalesHasMore && (
            <p className="mt-1 text-[11px] text-amber-800">
              Showing latest direct sales. Older records are excluded from totals until loaded.
            </p>
          )}
        </div>

        <div className="col-span-2 lg:col-span-1 bg-[#F7F1E3] border border-[#DFC99B] rounded-2xl p-4 sm:p-5">
          <p className="text-xs text-[#6B4E16]">Outstanding Due</p>
          <p className="text-2xl sm:text-[28px] font-semibold text-[#7A3E00] tabular-nums mt-1.5 leading-none">
            {formatBDT(totals.totalOutstandingDue)}
          </p>
          <p className="mt-3 text-xs text-[#6B4E16] tabular-nums">
            Paid {formatBDT(totals.totalPayments)}
          </p>
        </div>
      </section>

      {/* Weekly / Monthly Sales Chart */}
      <section className="bg-white border border-[#E5DDD0] rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-semibold text-[#1A241E]">
              {chartPeriod === 'weekly' ? 'Weekly' : 'Monthly'} Sales & Collections
            </h2>
            <p className="text-xs text-[#5A665F] mt-0.5">
              Store wholesale sales, direct customer sales, and payments received (BDT)
            </p>
          </div>
          <div className="inline-flex items-center p-1 bg-[#F2ECE1] rounded-xl self-start sm:self-auto">
            {(['weekly', 'monthly'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setChartPeriod(p)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  chartPeriod === p ? 'bg-white text-[#1B4332] shadow-xs' : 'text-[#5A665F] hover:text-[#1A241E]'
                }`}
              >
                {p === 'weekly' ? 'Weekly' : 'Monthly'}
              </button>
            ))}
          </div>
        </div>

        <div className="h-[280px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#EFEAE0" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 12, fill: '#5A665F' }}
                axisLine={{ stroke: '#E5DDD0' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 12, fill: '#5A665F' }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => `৳${v}`}
              />
              <Tooltip
                cursor={{ fill: '#FAF7F2' }}
                contentStyle={{
                  backgroundColor: '#FFFFFF',
                  borderColor: '#E5DDD0',
                  borderRadius: '12px',
                  fontSize: '12px',
                }}
                formatter={(value: unknown, name: unknown) => [formatBDT(Number(value) || 0), String(name)]}
              />
              <Bar dataKey="storeSales" name="Store Sales" fill="#1B4332" radius={[4, 4, 0, 0]} />
              <Bar dataKey="directSales" name="Direct Sales" fill="#B68D40" radius={[4, 4, 0, 0]} />
              <Bar dataKey="payments" name="Payments Received" fill="#52796F" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#5A665F] pt-1">
          <span className="inline-flex items-center gap-2">
            <span className="w-3 h-3 rounded-xs bg-[#1B4332]" /> Store Wholesale Sales
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="w-3 h-3 rounded-xs bg-[#B68D40]" /> Direct Customer Sales
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="w-3 h-3 rounded-xs bg-[#52796F]" /> Payments Received
          </span>
        </div>
      </section>

      {/* Best & Worst Selling Products */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-6">
        <div className="bg-white border border-[#E5DDD0] rounded-2xl p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-[#EFEAE0]">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#1A241E]">Best Selling Products</h2>
              <p className="text-xs text-[#5A665F]">Ranked by total units sold</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="text-xs font-medium text-[#1B4332] hover:underline whitespace-nowrap"
            >
              Full report
            </button>
          </div>
          {best.length === 0 ? (
            <p className="py-8 text-sm text-[#5A665F] text-center">No sales recorded yet.</p>
          ) : (
            <ul className="divide-y divide-[#F2ECE1]">
              {best.map((item) => (
                <li key={item.productId} className="py-3 flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl overflow-hidden border border-[#E5DDD0] shrink-0">
                    <ProductImage src={item.imagePath} alt={item.name} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[#1A241E] truncate">{item.name}</p>
                    <p className="text-xs text-[#5A665F] tabular-nums">
                      Store {item.storeUnitsSold} · Direct {item.directUnitsSold}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-semibold text-[#1B4332] tabular-nums">
                      {item.totalUnitsSold} sold
                    </p>
                    <p className="text-xs text-[#5A665F] tabular-nums">{formatBDT(item.totalRevenue)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="bg-white border border-[#E5DDD0] rounded-2xl p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-[#EFEAE0]">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#1A241E]">Lowest Moving Products</h2>
              <p className="text-xs text-[#5A665F]">Products with fewest units sold</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('products')}
              className="text-xs font-medium text-[#1B4332] hover:underline whitespace-nowrap"
            >
              Manage catalog
            </button>
          </div>
          {worst.length === 0 ? (
            <p className="py-8 text-sm text-[#5A665F] text-center">Add products to track movement.</p>
          ) : (
            <ul className="divide-y divide-[#F2ECE1]">
              {worst.map((item) => (
                <li key={item.productId} className="py-3 flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl overflow-hidden border border-[#E5DDD0] shrink-0">
                    <ProductImage src={item.imagePath} alt={item.name} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[#1A241E] truncate">{item.name}</p>
                    <p className="text-xs text-[#5A665F] tabular-nums">
                      Wholesale {item.wholesalePrice !== null ? formatBDT(item.wholesalePrice) : '—'} · Customer {item.customerPrice !== null ? formatBDT(item.customerPrice) : 'Not set'}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-semibold text-[#5A665F] tabular-nums">
                      {item.totalUnitsSold} sold
                    </p>
                    <p className="text-xs text-[#5A665F] tabular-nums">{formatBDT(item.totalRevenue)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Recent Store Activity */}
      <section className="bg-white border border-[#E5DDD0] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 sm:px-6 border-b border-[#EFEAE0] flex items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold text-[#1A241E]">Recent Store Transactions</h2>
          <button
            type="button"
            onClick={() => onNavigate('payments')}
            className="text-xs font-medium text-[#1B4332] hover:underline whitespace-nowrap"
          >
            Payments & Due
          </button>
        </div>
        {ledgerLoading && recentActivity.length === 0 ? (
          <div className="p-8 text-sm text-[#5A665F] text-center">Loading transactions from Firestore…</div>
        ) : recentActivity.length === 0 ? (
          <div className="p-8 text-sm text-[#5A665F] text-center">
            No store transactions recorded yet. Supply products to a store to begin.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[640px]">
              <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Date</th>
                  <th className="py-2.5 px-3 font-medium">Store</th>
                  <th className="py-2.5 px-3 font-medium">Type</th>
                  <th className="py-2.5 px-3 font-medium">Item</th>
                  <th className="py-2.5 px-3 font-medium text-right">Qty</th>
                  <th className="py-2.5 px-5 font-medium text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE1]">
                {recentActivity.map((tx) => (
                  <tr key={`${tx.storeId}-${tx.id}`} className="hover:bg-[#FAF7F2]/60">
                    <td className="py-3 px-5 text-[#5A665F] tabular-nums whitespace-nowrap">
                      {formatShortDate(tx.createdAt)}
                    </td>
                    <td className="py-3 px-3 font-medium text-[#1A241E]">{tx.storeName || tx.storeId}</td>
                    <td className="py-3 px-3 text-[#5A665F]">{TX_LABELS[tx.type]}</td>
                    <td className="py-3 px-3 text-[#1A241E]">{tx.productName || '—'}</td>
                    <td className="py-3 px-3 text-right tabular-nums text-[#5A665F]">
                      {tx.quantity > 0 ? tx.quantity : '—'}
                    </td>
                    <td className="py-3 px-5 text-right font-semibold tabular-nums text-[#1A241E]">
                      {formatBDT(tx.totalAmount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
