import type {
  CatalogProduct,
  DirectSale,
  RevokedUser,
  StoreAccount,
  StoreAccountStatus,
  StorePayment,
  StoreTransaction,
} from '../types/models';

export function formatBDT(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `৳${safe.toLocaleString('en-US')}`;
}

export function formatDateTime(date: Date | null | undefined): string {
  if (!date) return '—';
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatShortDate(date: Date | null | undefined): string {
  if (!date) return '—';
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

export function slugifyProductId(name: string): string {
  const cleaned = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56);
  return cleaned || `product-${Date.now()}`;
}

export function generateIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function sanitizeImageUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/assets/')) return trimmed;
  if (trimmed.startsWith('data:image/jpeg;base64,') || trimmed.startsWith('data:image/png;base64,') || trimmed.startsWith('data:image/webp;base64,')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

export function resolveStoreStatus(
  store: StoreAccount,
  revokedMap: Record<string, RevokedUser>
): StoreAccountStatus {
  const revoked = revokedMap[store.ownerUid] ?? revokedMap[store.storeId];
  if (revoked) {
    return revoked.reason === 'suspended' ? 'blacklisted' : 'disabled';
  }
  if (store.accountStatus === 'blacklisted' || store.accountStatus === 'disabled') {
    return store.accountStatus;
  }
  return 'active';
}

export interface PaymentApplicationResult {
  ok: boolean;
  error?: string;
  appliedToDue: number;
  remainingDue: number;
  excessAdvance: number;
}

/**
 * Pure payment math matching the Store Owner App contract:
 * Example: Due ৳70 -> Payment ৳50 -> Remaining Due ৳20, Advance ৳0
 *          Due ৳20 -> Payment ৳20 -> Remaining Due ৳0,  Advance ৳0
 *          Due ৳20 -> Payment ৳50 -> Remaining Due ৳0,  Advance ৳30
 */
export function calculatePaymentApplication(
  previousDue: number,
  paymentAmount: number
): PaymentApplicationResult {
  if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
    return {
      ok: false,
      error: 'Payment amount must be greater than zero.',
      appliedToDue: 0,
      remainingDue: Math.max(0, Math.round(previousDue)),
      excessAdvance: 0,
    };
  }
  const roundedPrev = Math.max(0, Math.round(previousDue));
  const roundedPay = Math.round(paymentAmount);
  const appliedToDue = Math.min(roundedPrev, roundedPay);
  const remainingDue = roundedPrev - appliedToDue;
  const excessAdvance = roundedPay - appliedToDue;
  return {
    ok: true,
    appliedToDue,
    remainingDue,
    excessAdvance,
  };
}

export function calculateDirectSaleTotal(quantity: number, customerPrice: number): {
  ok: boolean;
  error?: string;
  totalAmount: number;
} {
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 100000) {
    return {
      ok: false,
      error: 'Quantity must be a whole number between 1 and 100,000.',
      totalAmount: 0,
    };
  }
  if (!Number.isFinite(customerPrice) || customerPrice < 0) {
    return { ok: false, error: 'Customer selling price must be zero or higher.', totalAmount: 0 };
  }
  return { ok: true, totalAmount: Math.round(quantity * customerPrice) };
}

export function calculateDueAdjustment(
  currentDue: number,
  deltaAmount: number
): { ok: boolean; error?: string; nextDue: number; appliedDelta: number } {
  if (!Number.isFinite(deltaAmount) || deltaAmount === 0) {
    return {
      ok: false,
      error: 'Adjustment amount must be non-zero.',
      nextDue: Math.max(0, Math.round(currentDue)),
      appliedDelta: 0,
    };
  }
  const roundedCurrent = Math.max(0, Math.round(currentDue));
  const roundedDelta = Math.round(deltaAmount);
  const nextDue = Math.max(0, roundedCurrent + roundedDelta);
  return {
    ok: true,
    nextDue,
    appliedDelta: nextDue - roundedCurrent,
  };
}

export interface ProductSalesSummary {
  productId: string;
  name: string;
  imagePath: string;
  wholesalePrice: number;
  customerPrice: number;
  storeUnitsSold: number;
  storeRevenue: number;
  directUnitsSold: number;
  directRevenue: number;
  totalUnitsSold: number;
  totalRevenue: number;
  unitsSupplied: number;
  unitsDamaged: number;
}

export function buildProductSalesReport(
  products: CatalogProduct[],
  storeTransactions: StoreTransaction[],
  directSales: DirectSale[]
): ProductSalesSummary[] {
  const map = new Map<string, ProductSalesSummary>();

  for (const p of products) {
    map.set(p.id, {
      productId: p.id,
      name: p.name,
      imagePath: p.imagePath,
      wholesalePrice: p.wholesalePrice,
      customerPrice: p.customerPrice,
      storeUnitsSold: 0,
      storeRevenue: 0,
      directUnitsSold: 0,
      directRevenue: 0,
      totalUnitsSold: 0,
      totalRevenue: 0,
      unitsSupplied: 0,
      unitsDamaged: 0,
    });
  }

  const ensureEntry = (id: string, name: string, price: number): ProductSalesSummary => {
    const existing = map.get(id);
    if (existing) return existing;
    const created: ProductSalesSummary = {
      productId: id,
      name: name || id,
      imagePath: '',
      wholesalePrice: price,
      customerPrice: price,
      storeUnitsSold: 0,
      storeRevenue: 0,
      directUnitsSold: 0,
      directRevenue: 0,
      totalUnitsSold: 0,
      totalRevenue: 0,
      unitsSupplied: 0,
      unitsDamaged: 0,
    };
    map.set(id, created);
    return created;
  };

  for (const tx of storeTransactions) {
    if (!tx.productId) continue;
    const entry = ensureEntry(tx.productId, tx.productName, tx.unitPrice);
    if (tx.type === 'sale') {
      entry.storeUnitsSold += tx.quantity;
      entry.storeRevenue += tx.totalAmount;
      entry.totalUnitsSold += tx.quantity;
      entry.totalRevenue += tx.totalAmount;
    } else if (tx.type === 'supply') {
      entry.unitsSupplied += tx.quantity;
    } else if (tx.type === 'damage') {
      entry.unitsDamaged += tx.quantity;
    }
  }

  for (const sale of directSales) {
    if (!sale.productId) continue;
    const entry = ensureEntry(sale.productId, sale.productName, sale.unitPrice);
    entry.directUnitsSold += sale.quantity;
    entry.directRevenue += sale.totalAmount;
    entry.totalUnitsSold += sale.quantity;
    entry.totalRevenue += sale.totalAmount;
  }

  return Array.from(map.values()).sort(
    (a, b) => b.totalUnitsSold - a.totalUnitsSold || b.totalRevenue - a.totalRevenue || a.name.localeCompare(b.name)
  );
}

export function getBestAndWorstProducts(report: ProductSalesSummary[]): {
  best: ProductSalesSummary[];
  worst: ProductSalesSummary[];
} {
  const withActivity = [...report].sort(
    (a, b) => b.totalUnitsSold - a.totalUnitsSold || b.totalRevenue - a.totalRevenue
  );
  const best = withActivity.filter((p) => p.totalUnitsSold > 0).slice(0, 5);
  const worst = [...report]
    .sort((a, b) => a.totalUnitsSold - b.totalUnitsSold || a.totalRevenue - b.totalRevenue)
    .slice(0, 5);
  return { best, worst };
}

export type ReportPeriod = 'daily' | 'weekly' | 'monthly';

export interface TimeSeriesPoint {
  label: string;
  key: string;
  storeSales: number;
  directSales: number;
  payments: number;
  suppliedValue: number;
}

export function buildTimeSeriesReport(
  transactions: StoreTransaction[],
  payments: StorePayment[],
  directSales: DirectSale[],
  period: ReportPeriod,
  now: Date = new Date()
): TimeSeriesPoint[] {
  const buckets: TimeSeriesPoint[] = [];
  const bucketMap = new Map<string, TimeSeriesPoint>();

  if (period === 'daily') {
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const label = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
      const pt: TimeSeriesPoint = { key, label, storeSales: 0, directSales: 0, payments: 0, suppliedValue: 0 };
      buckets.push(pt);
      bucketMap.set(key, pt);
    }
  } else if (period === 'weekly') {
    for (let i = 7; i >= 0; i--) {
      const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i * 7);
      const key = `w_${end.getFullYear()}_${Math.floor((end.getTime() - new Date(end.getFullYear(), 0, 1).getTime()) / (7 * 86400000))}`;
      const label = `Wk ${end.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}`;
      const pt: TimeSeriesPoint = { key, label, storeSales: 0, directSales: 0, payments: 0, suppliedValue: 0 };
      buckets.push(pt);
      bucketMap.set(key, pt);
    }
  } else {
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' });
      const pt: TimeSeriesPoint = { key, label, storeSales: 0, directSales: 0, payments: 0, suppliedValue: 0 };
      buckets.push(pt);
      bucketMap.set(key, pt);
    }
  }

  const getBucketKey = (rawDate: Date): string => {
    const d = rawDate instanceof Date ? rawDate : new Date(rawDate);
    if (Number.isNaN(d.getTime())) return '';
    if (period === 'daily') {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    if (period === 'weekly') {
      const dayDiff = Math.floor(
        (new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() -
          new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) /
          86400000
      );
      if (dayDiff < 0 || dayDiff >= 56) return '';
      const weekIdx = 7 - Math.floor(dayDiff / 7);
      return buckets[weekIdx]?.key ?? '';
    }
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };

  for (const tx of transactions) {
    const pt = bucketMap.get(getBucketKey(tx.createdAt));
    if (!pt) continue;
    if (tx.type === 'sale') pt.storeSales += tx.totalAmount;
    if (tx.type === 'supply') pt.suppliedValue += tx.totalAmount;
  }

  for (const pay of payments) {
    const pt = bucketMap.get(getBucketKey(pay.createdAt));
    if (pt) pt.payments += pay.amount;
  }

  for (const sale of directSales) {
    const pt = bucketMap.get(getBucketKey(sale.createdAt));
    if (pt) pt.directSales += sale.totalAmount;
  }

  return buckets;
}

export function computeSuppliedValue(
  transactions: StoreTransaction[],
  stores: StoreAccount[],
  products: CatalogProduct[]
): number {
  const fromTx = transactions
    .filter((t) => t.type === 'supply')
    .reduce((sum, t) => sum + (t.totalAmount || 0), 0);
  if (fromTx > 0) return fromTx;

  // Fallback average only when stores already hold stock without supply transaction logs
  const totalUnits = stores.reduce((s, st) => s + (st.totalSupplied || 0), 0);
  if (totalUnits === 0 || products.length === 0) return 0;
  return 0;
}

export function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}

export function buildCsv(headers: string[], rows: unknown[][]): string {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  return lines.join('\r\n');
}

export function shortChartName(name: string): string {
  const map: Record<string, string> = {
    'Flower Vase Type 1': 'Vase T1',
    'Flower Vase Type 2': 'Vase T2',
    'Candle Jar Type 1': 'Jar T1',
    'Candle Jar Type 1 (With Candle)': 'Jar T1+C',
    'Candle Jar Type 1 (With wax, without lid)': 'Jar T1+C',
    'Candle Jar Type 2': 'Jar T2',
    'Candle Jar Type 2 (With Candle)': 'Jar T2+C',
    'Candle Jar Type 2 (With wax, without lid)': 'Jar T2+C',
    'Jewelry Box': 'Jewelry',
    'Gypsum Tray Type 1': 'Tray T1',
    'Gypsum Tray Type 2': 'Tray T2',
    'Gypsum Bowl Type 1': 'Bowl T1',
    'Gypsum Bowl Type 2': 'Bowl T2',
  };
  return map[name] ?? (name.length > 12 ? `${name.slice(0, 10)}…` : name);
}
