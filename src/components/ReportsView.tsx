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
import { Download } from 'lucide-react';
import type {
  CatalogProduct,
  DirectSale,
  StoreAccount,
  StorePayment,
  StoreTransaction,
} from '../types/models';
import {
  buildCsv,
  buildProductSalesReport,
  buildTimeSeriesReport,
  formatBDT,
  type ReportPeriod,
} from '../utils/adminLedger';
import { downloadCsvFile } from '../utils/download';

interface ReportsViewProps {
  stores: StoreAccount[];
  products: CatalogProduct[];
  transactions: StoreTransaction[];
  payments: StorePayment[];
  directSales: DirectSale[];
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}

export function ReportsView({
  stores,
  products,
  transactions,
  payments,
  directSales,
  onToast,
}: ReportsViewProps) {
  const [period, setPeriod] = useState<ReportPeriod>('daily');
  const [section, setSection] = useState<'sales' | 'stores' | 'products' | 'dues'>('sales');

  const series = useMemo(
    () => buildTimeSeriesReport(transactions, payments, directSales, period),
    [transactions, payments, directSales, period]
  );

  const productReport = useMemo(
    () => buildProductSalesReport(products, transactions, directSales),
    [products, transactions, directSales]
  );

  const storeSummary = useMemo(() => {
    return [...stores].sort((a, b) => b.totalSalesAmount - a.totalSalesAmount);
  }, [stores]);

  const dueSummary = useMemo(() => {
    return [...stores].sort((a, b) => b.outstandingDue - a.outstandingDue);
  }, [stores]);

  const handleExport = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    if (section === 'sales') {
      const csv = buildCsv(
        ['Period', 'Store Wholesale Sales (BDT)', 'Direct Customer Sales (BDT)', 'Payments Received (BDT)', 'Supplied Value (BDT)'],
        series.map((s) => [s.label, s.storeSales, s.directSales, s.payments, s.suppliedValue])
      );
      downloadCsvFile(`gypcraft-${period}-sales-${stamp}.csv`, csv);
    } else if (section === 'stores') {
      const csv = buildCsv(
        ['Store Name', 'Owner', 'Phone', 'Supplied Units', 'Current Stock', 'Sold Units', 'Damaged Units', 'Total Sales (BDT)', 'Paid (BDT)', 'Due (BDT)'],
        storeSummary.map((st) => [
          st.storeName,
          st.ownerName,
          st.phone,
          st.totalSupplied,
          st.totalStock,
          st.totalSold,
          st.totalDamaged,
          st.totalSalesAmount,
          st.totalPaymentsReceived,
          st.outstandingDue,
        ])
      );
      downloadCsvFile(`gypcraft-store-report-${stamp}.csv`, csv);
    } else if (section === 'products') {
      const csv = buildCsv(
        ['Product', 'Wholesale Price', 'Customer Price', 'Supplied', 'Store Sold', 'Store Revenue', 'Direct Sold', 'Direct Revenue', 'Damaged', 'Total Units Sold', 'Total Revenue'],
        productReport.map((p) => [
          p.name,
          p.wholesalePrice ?? '',
          p.customerPrice ?? '',
          p.unitsSupplied,
          p.storeUnitsSold,
          p.storeRevenue,
          p.directUnitsSold,
          p.directRevenue,
          p.unitsDamaged,
          p.totalUnitsSold,
          p.totalRevenue,
        ])
      );
      downloadCsvFile(`gypcraft-product-report-${stamp}.csv`, csv);
    } else {
      const csv = buildCsv(
        ['Store Name', 'Owner', 'Phone', 'Total Sales (BDT)', 'Payments Received (BDT)', 'Advance Credit (BDT)', 'Outstanding Due (BDT)'],
        dueSummary.map((st) => [
          st.storeName,
          st.ownerName,
          st.phone,
          st.totalSalesAmount,
          st.totalPaymentsReceived,
          st.advanceBalance,
          st.outstandingDue,
        ])
      );
      downloadCsvFile(`gypcraft-due-report-${stamp}.csv`, csv);
    }
    onToast('success', 'CSV report downloaded.');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-sm text-[#5A665F]">Daily, weekly, monthly, store-wise, product-wise & due reports</p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1A241E] mt-0.5">
            Reports
          </h1>
        </div>
        <button
          type="button"
          onClick={handleExport}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#1B4332] text-white text-sm font-semibold hover:bg-[#133024] whitespace-nowrap self-start sm:self-auto"
        >
          <Download className="w-4 h-4" />
          Export CSV
        </button>
      </div>

      {/* Report Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 bg-[#F2ECE1] rounded-xl overflow-x-auto max-w-full">
          {([
            ['sales', 'Sales Timeline'],
            ['stores', 'Store-wise'],
            ['products', 'Product-wise'],
            ['dues', 'Payments & Due'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSection(key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                section === key ? 'bg-white text-[#1B4332] shadow-xs' : 'text-[#5A665F] hover:text-[#1A241E]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {section === 'sales' && (
          <div className="inline-flex items-center p-1 bg-[#F2ECE1] rounded-xl">
            {(['daily', 'weekly', 'monthly'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize whitespace-nowrap ${
                  period === p ? 'bg-white text-[#1B4332] shadow-xs' : 'text-[#5A665F] hover:text-[#1A241E]'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        )}
      </div>

      {section === 'sales' && (
        <div className="space-y-4">
          <div className="bg-white border border-[#E5DDD0] rounded-2xl p-5 sm:p-6">
            <h2 className="font-display text-lg font-semibold text-[#1A241E] capitalize mb-4">
              {period} Revenue Breakdown
            </h2>
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#EFEAE0" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#5A665F' }} axisLine={{ stroke: '#E5DDD0' }} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#5A665F' }} axisLine={false} tickLine={false} tickFormatter={(v) => `৳${v}`} />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#fff', borderColor: '#E5DDD0', borderRadius: '12px', fontSize: '12px' }}
                    formatter={(value: unknown, name: unknown) => [formatBDT(Number(value) || 0), String(name)]}
                  />
                  <Bar dataKey="storeSales" name="Store Wholesale" fill="#1B4332" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="directSales" name="Direct Customer" fill="#B68D40" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white border border-[#E5DDD0] rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[600px]">
                <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
                  <tr>
                    <th className="py-2.5 px-5 font-medium">Period</th>
                    <th className="py-2.5 px-3 font-medium text-right">Store Sales</th>
                    <th className="py-2.5 px-3 font-medium text-right">Direct Sales</th>
                    <th className="py-2.5 px-3 font-medium text-right">Supplied Value</th>
                    <th className="py-2.5 px-5 font-medium text-right">Payments Received</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE1]">
                  {[...series].reverse().map((row) => (
                    <tr key={row.key}>
                      <td className="py-2.5 px-5 font-medium text-[#1A241E]">{row.label}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums">{formatBDT(row.storeSales)}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[#7A3E00]">{formatBDT(row.directSales)}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[#5A665F]">{formatBDT(row.suppliedValue)}</td>
                      <td className="py-2.5 px-5 text-right tabular-nums font-semibold text-[#1B4332]">{formatBDT(row.payments)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {section === 'stores' && (
        <div className="bg-white border border-[#E5DDD0] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[760px]">
              <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
                <tr>
                  <th className="py-3 px-5 font-medium">Store</th>
                  <th className="py-3 px-3 font-medium text-right">Supplied</th>
                  <th className="py-3 px-3 font-medium text-right">Current</th>
                  <th className="py-3 px-3 font-medium text-right">Sold</th>
                  <th className="py-3 px-3 font-medium text-right">Damaged</th>
                  <th className="py-3 px-3 font-medium text-right">Sales</th>
                  <th className="py-3 px-3 font-medium text-right">Paid</th>
                  <th className="py-3 px-5 font-medium text-right">Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE1]">
                {storeSummary.length === 0 ? (
                  <tr><td colSpan={8} className="py-8 text-center text-[#5A665F]">No stores available.</td></tr>
                ) : (
                  storeSummary.map((st) => (
                    <tr key={st.storeId}>
                      <td className="py-3 px-5 font-medium text-[#1A241E]">
                        <p>{st.storeName}</p>
                        <p className="text-xs text-[#5A665F]">{st.ownerName}</p>
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums">{st.totalSupplied}</td>
                      <td className="py-3 px-3 text-right tabular-nums">{st.totalStock}</td>
                      <td className="py-3 px-3 text-right tabular-nums">{st.totalSold}</td>
                      <td className="py-3 px-3 text-right tabular-nums text-[#5A665F]">{st.totalDamaged}</td>
                      <td className="py-3 px-3 text-right tabular-nums font-medium text-[#1B4332]">{formatBDT(st.totalSalesAmount)}</td>
                      <td className="py-3 px-3 text-right tabular-nums">{formatBDT(st.totalPaymentsReceived)}</td>
                      <td className="py-3 px-5 text-right tabular-nums font-semibold text-[#7A3E00]">{formatBDT(st.outstandingDue)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {section === 'products' && (
        <div className="bg-white border border-[#E5DDD0] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[780px]">
              <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
                <tr>
                  <th className="py-3 px-5 font-medium">Product</th>
                  <th className="py-3 px-3 font-medium text-right">Supplied</th>
                  <th className="py-3 px-3 font-medium text-right">Store Sold</th>
                  <th className="py-3 px-3 font-medium text-right">Store Rev</th>
                  <th className="py-3 px-3 font-medium text-right">Direct Sold</th>
                  <th className="py-3 px-3 font-medium text-right">Direct Rev</th>
                  <th className="py-3 px-3 font-medium text-right">Damaged</th>
                  <th className="py-3 px-5 font-medium text-right">Total Rev</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE1]">
                {productReport.length === 0 ? (
                  <tr><td colSpan={8} className="py-8 text-center text-[#5A665F]">No products in catalog.</td></tr>
                ) : (
                  productReport.map((p) => (
                    <tr key={p.productId}>
                      <td className="py-3 px-5 font-medium text-[#1A241E]">{p.name}</td>
                      <td className="py-3 px-3 text-right tabular-nums text-[#5A665F]">{p.unitsSupplied}</td>
                      <td className="py-3 px-3 text-right tabular-nums">{p.storeUnitsSold}</td>
                      <td className="py-3 px-3 text-right tabular-nums">{formatBDT(p.storeRevenue)}</td>
                      <td className="py-3 px-3 text-right tabular-nums">{p.directUnitsSold}</td>
                      <td className="py-3 px-3 text-right tabular-nums text-[#7A3E00]">{formatBDT(p.directRevenue)}</td>
                      <td className="py-3 px-3 text-right tabular-nums text-[#5A665F]">{p.unitsDamaged}</td>
                      <td className="py-3 px-5 text-right tabular-nums font-semibold text-[#1B4332]">{formatBDT(p.totalRevenue)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {section === 'dues' && (
        <div className="bg-white border border-[#E5DDD0] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[640px]">
              <thead className="bg-[#FAF7F2] text-left text-xs text-[#5A665F]">
                <tr>
                  <th className="py-3 px-5 font-medium">Store</th>
                  <th className="py-3 px-3 font-medium text-right">Total Sales</th>
                  <th className="py-3 px-3 font-medium text-right">Total Paid</th>
                  <th className="py-3 px-3 font-medium text-right">Advance Balance</th>
                  <th className="py-3 px-5 font-medium text-right">Outstanding Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE1]">
                {dueSummary.length === 0 ? (
                  <tr><td colSpan={5} className="py-8 text-center text-[#5A665F]">No store balances available.</td></tr>
                ) : (
                  dueSummary.map((st) => (
                    <tr key={st.storeId}>
                      <td className="py-3 px-5 font-medium text-[#1A241E]">
                        <p>{st.storeName}</p>
                        <p className="text-xs text-[#5A665F]">{st.phone}</p>
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums">{formatBDT(st.totalSalesAmount)}</td>
                      <td className="py-3 px-3 text-right tabular-nums text-[#1B4332]">{formatBDT(st.totalPaymentsReceived)}</td>
                      <td className="py-3 px-3 text-right tabular-nums text-[#5A665F]">{formatBDT(st.advanceBalance)}</td>
                      <td className="py-3 px-5 text-right tabular-nums font-semibold text-[#7A3E00]">{formatBDT(st.outstandingDue)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
