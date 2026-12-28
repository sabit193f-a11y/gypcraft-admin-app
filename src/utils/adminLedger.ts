import type {
  CatalogProduct,
  DirectSale,
  RevokedUser,
  StoreAccount,
  StoreAccountStatus,
  StoreInventoryItem,
  StorePayment,
  StoreTransaction,
} from '../types/models';
import { LEGACY_PRODUCT_ID_ALIASES } from '../constants/catalog';

export function getLegacyCanonicalId(productId: string): string | null {
  const trimmed = productId.trim();
  return Object.prototype.hasOwnProperty.call(LEGACY_PRODUCT_ID_ALIASES, trimmed)
    ? LEGACY_PRODUCT_ID_ALIASES[trimmed]
    : null;
}

export function resolveCanonicalProductId(productId: string): string {
  const trimmed = productId.trim();
  return getLegacyCanonicalId(trimmed) ?? trimmed;
}

/**
 * Looks up a store inventory record strictly by authoritative Firestore document ID
 * when `docId` is present, falling back to `productId` only for legacy objects without `docId`.
 * Prevents a corrupted embedded `productId` field from hiding or hijacking another product's stock.
 */
export function findInventoryByProductId(
  items: readonly StoreInventoryItem[],
  productId: string
): StoreInventoryItem | null {
  const target = productId.trim();
  if (!target) return null;
  for (const inv of items) {
    const key = (inv.docId ?? inv.productId).trim();
    if (key === target) return inv;
  }
  return null;
}

/**
 * Prevents new supplies from being written to deprecated legacy alias IDs
 * (such as `flowre-vase-type-1` / `flowre-vase-type-2`).
 */
export function checkLegacySupplyBlock(productId: string): {
  blocked: boolean;
  canonicalId: string | null;
  reason?: string;
} {
  const trimmed = productId.trim();
  const canonicalId = getLegacyCanonicalId(trimmed);
  if (!canonicalId) {
    return { blocked: false, canonicalId: null };
  }
  return {
    blocked: true,
    canonicalId,
    reason: `Supply blocked for deprecated legacy ID "${trimmed}". Select canonical ID "${canonicalId}" instead.`,
  };
}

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

export function resolveStoreStatus(store: StoreAccount): StoreAccountStatus {
  return store.accountStatus === 'disabled' ? 'disabled' : 'active';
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

export const FIRESTORE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
export const CUSTOMER_PHONE_REGEX = /^[0-9+\-()\s]{6,24}$/;

export const DIRECT_SALE_LIMITS = {
  minQty: 1,
  maxQty: 100000,
  maxProductName: 120,
  maxCustomerName: 100,
  maxCustomerPhone: 24,
  maxPaymentMethod: 40,
  maxNote: 300,
} as const;

/**
 * Parses an authoritative customer selling price from Firestore.
 * NEVER falls back to wholesalePrice or hardcoded defaults.
 */
export function parseAuthoritativeCustomerPrice(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

export function calculateDirectSaleTotal(
  quantity: number,
  customerPrice: number | null | undefined
): {
  ok: boolean;
  error?: string;
  unitPrice: number;
  totalAmount: number;
} {
  if (!Number.isInteger(quantity) || quantity < DIRECT_SALE_LIMITS.minQty || quantity > DIRECT_SALE_LIMITS.maxQty) {
    return {
      ok: false,
      error: 'Quantity must be a whole number between 1 and 100,000.',
      unitPrice: 0,
      totalAmount: 0,
    };
  }
  if (
    customerPrice === null ||
    customerPrice === undefined ||
    typeof customerPrice !== 'number' ||
    !Number.isFinite(customerPrice) ||
    customerPrice <= 0
  ) {
    return {
      ok: false,
      error: 'Customer selling price is not set or must be greater than ৳0. Update it in Products first.',
      unitPrice: 0,
      totalAmount: 0,
    };
  }
  const unitPrice = Math.round(customerPrice);
  if (unitPrice <= 0) {
    return {
      ok: false,
      error: 'Customer selling price must be at least ৳1. Update it in Products first.',
      unitPrice: 0,
      totalAmount: 0,
    };
  }
  return { ok: true, unitPrice, totalAmount: quantity * unitPrice };
}

export interface NormalizedDirectSaleFields {
  productId: string;
  productName: string;
  quantity: number;
  customerName: string;
  customerPhone: string;
  paymentMethod: string;
  note: string;
}

export function validateDirectSaleInput(input: {
  productId: string;
  productName: string;
  quantity: number;
  customerName: string;
  customerPhone: string;
  paymentMethod: string;
  note: string;
  allowedPaymentMethods: readonly string[];
}): { ok: true; value: NormalizedDirectSaleFields } | { ok: false; error: string } {
  const productId = input.productId.trim();
  if (!FIRESTORE_ID_REGEX.test(productId)) {
    return { ok: false, error: 'Selected product ID is invalid for Firestore.' };
  }
  const productName = input.productName.trim();
  if (!productName) {
    return { ok: false, error: 'Selected product is missing a valid name.' };
  }
  if (productName.length > DIRECT_SALE_LIMITS.maxProductName) {
    return { ok: false, error: `Product name must be ${DIRECT_SALE_LIMITS.maxProductName} characters or fewer.` };
  }
  if (
    !Number.isInteger(input.quantity) ||
    input.quantity < DIRECT_SALE_LIMITS.minQty ||
    input.quantity > DIRECT_SALE_LIMITS.maxQty
  ) {
    return { ok: false, error: 'Quantity must be a whole number between 1 and 100,000.' };
  }
  const customerName = input.customerName.trim();
  if (customerName.length > DIRECT_SALE_LIMITS.maxCustomerName) {
    return { ok: false, error: `Customer name must be ${DIRECT_SALE_LIMITS.maxCustomerName} characters or fewer.` };
  }
  const customerPhone = input.customerPhone.trim();
  if (customerPhone.length > DIRECT_SALE_LIMITS.maxCustomerPhone) {
    return { ok: false, error: `Phone number must be ${DIRECT_SALE_LIMITS.maxCustomerPhone} characters or fewer.` };
  }
  if (customerPhone.length > 0 && !CUSTOMER_PHONE_REGEX.test(customerPhone)) {
    return { ok: false, error: 'Enter a valid phone number (6–24 digits, +, -, spaces, or parentheses).' };
  }
  const paymentMethod = input.paymentMethod.trim();
  if (
    !paymentMethod ||
    paymentMethod.length > DIRECT_SALE_LIMITS.maxPaymentMethod ||
    !input.allowedPaymentMethods.includes(paymentMethod)
  ) {
    return { ok: false, error: 'Select a valid payment method.' };
  }
  const note = input.note.trim();
  if (note.length > DIRECT_SALE_LIMITS.maxNote) {
    return { ok: false, error: `Order note must be ${DIRECT_SALE_LIMITS.maxNote} characters or fewer.` };
  }

  return {
    ok: true,
    value: {
      productId,
      productName,
      quantity: input.quantity,
      customerName,
      customerPhone,
      paymentMethod,
      note,
    },
  };
}

export function planDirectSaleStockDeduction(params: {
  catalogExists: boolean;
  availableSupply: number;
  quantity: number;
  deductGlobalSupply: boolean;
}):
  | { ok: true; stockDeducted: boolean; stockDeductedQty: number; nextAvailableSupply: number }
  | { ok: false; error: string } {
  if (!params.catalogExists) {
    return { ok: false, error: 'Selected product no longer exists in the catalog.' };
  }
  const currentAvail = Number.isFinite(params.availableSupply) ? Math.max(0, Math.round(params.availableSupply)) : 0;
  if (!params.deductGlobalSupply) {
    return {
      ok: true,
      stockDeducted: false,
      stockDeductedQty: 0,
      nextAvailableSupply: currentAvail,
    };
  }
  if (params.quantity > currentAvail) {
    return {
      ok: false,
      error: `Insufficient stock. Only ${currentAvail} ${currentAvail === 1 ? 'unit is' : 'units are'} available in catalog.`,
    };
  }
  return {
    ok: true,
    stockDeducted: true,
    stockDeductedQty: params.quantity,
    nextAvailableSupply: currentAvail - params.quantity,
  };
}

/**
 * Returns the exact quantity to restore when deleting a direct sale.
 * Only restores stock when stockDeducted === true and stockDeductedQty is a positive integer.
 * Legacy records without stock tracking return 0 safely.
 */
export function resolveStockRestoreQty(sale: {
  stockDeducted?: unknown;
  stockDeductedQty?: unknown;
}): number {
  if (sale.stockDeducted !== true) return 0;
  if (typeof sale.stockDeductedQty !== 'number') return 0;
  if (!Number.isInteger(sale.stockDeductedQty)) return 0;
  if (sale.stockDeductedQty <= 0 || sale.stockDeductedQty > DIRECT_SALE_LIMITS.maxQty) return 0;
  return sale.stockDeductedQty;
}

export function validateSupplyInput(input: {
  storeId: string;
  productId: string;
  txId: string;
  quantity: number;
  note?: string;
}): { ok: true; value: { storeId: string; productId: string; txId: string; quantity: number; note: string } } | { ok: false; error: string } {
  const storeId = input.storeId.trim();
  const productId = input.productId.trim();
  const txId = input.txId.trim();
  if (!FIRESTORE_ID_REGEX.test(storeId)) {
    return { ok: false, error: 'Selected store ID is invalid.' };
  }
  if (!FIRESTORE_ID_REGEX.test(productId)) {
    return { ok: false, error: 'Selected product ID is invalid.' };
  }
  if (!FIRESTORE_ID_REGEX.test(txId)) {
    return { ok: false, error: 'Invalid supply transaction ID.' };
  }
  if (!Number.isInteger(input.quantity) || input.quantity <= 0 || input.quantity > DIRECT_SALE_LIMITS.maxQty) {
    return { ok: false, error: 'Supply quantity must be a whole number between 1 and 100,000.' };
  }
  const note = (input.note ?? '').trim().slice(0, DIRECT_SALE_LIMITS.maxNote) || 'Stock supply confirmed by GypCraft Admin.';
  return {
    ok: true,
    value: {
      storeId,
      productId,
      txId,
      quantity: input.quantity,
      note,
    },
  };
}

/**
 * Computes incremental store inventory values without overwriting existing stock or counters.
 * Designed to be written with `{ merge: true }` so any additional Store Owner App fields remain intact.
 */
export function planSupplyInventoryUpdate(params: {
  existingInv: Record<string, unknown> | null;
  storeId: string;
  productId: string;
  quantity: number;
}): {
  productId: string;
  storeId: string;
  currentStock: number;
  totalSupplied: number;
  totalSold: number;
  totalDamaged: number;
} {
  const toNonNeg = (value: unknown): number => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  };
  const existing = params.existingInv ?? {};
  return {
    productId: params.productId,
    storeId: params.storeId,
    currentStock: toNonNeg(existing.currentStock) + params.quantity,
    totalSupplied: toNonNeg(existing.totalSupplied) + params.quantity,
    totalSold: toNonNeg(existing.totalSold),
    totalDamaged: toNonNeg(existing.totalDamaged),
  };
}

export interface InventorySyncIssue {
  kind: 'catalog_id_mismatch' | 'inventory_id_mismatch' | 'duplicate_catalog_name' | 'orphan_inventory_id';
  productId: string;
  detail: string;
}

export function normalizeProductNameKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Pure read-only audit of catalog and store inventory IDs to pinpoint partial sync mismatches
 * without mutating any Firestore data.
 */
export function auditCatalogAndInventoryIds(
  products: CatalogProduct[],
  inventory: StoreInventoryItem[] = []
): {
  catalogMismatches: Map<string, string>;
  duplicateNameIds: Set<string>;
  inventoryIssuesByKey: Map<string, InventorySyncIssue[]>;
  issues: InventorySyncIssue[];
} {
  const catalogIds = new Set(products.map((p) => p.id));
  const catalogMismatches = new Map<string, string>();
  const namesMap = new Map<string, string[]>();
  const issues: InventorySyncIssue[] = [];

  for (const p of products) {
    const embedded = typeof p.embeddedId === 'string' ? p.embeddedId.trim() : '';
    if (embedded && embedded !== p.id) {
      catalogMismatches.set(p.id, embedded);
      issues.push({
        kind: 'catalog_id_mismatch',
        productId: p.id,
        detail: `Catalog doc ID "${p.id}" differs from embedded id field "${embedded}".`,
      });
    }
    const key = normalizeProductNameKey(p.name);
    if (key) {
      const list = namesMap.get(key) ?? [];
      list.push(p.id);
      namesMap.set(key, list);
    }
  }

  const duplicateNameIds = new Set<string>();
  for (const [, ids] of namesMap) {
    if (ids.length > 1) {
      for (const id of ids) duplicateNameIds.add(id);
      issues.push({
        kind: 'duplicate_catalog_name',
        productId: ids[0],
        detail: `Duplicate catalog name shares multiple IDs: ${ids.join(', ')}.`,
      });
    }
  }

  const inventoryIssuesByKey = new Map<string, InventorySyncIssue[]>();
  const pushInvIssue = (rowKey: string, issue: InventorySyncIssue) => {
    const list = inventoryIssuesByKey.get(rowKey) ?? [];
    list.push(issue);
    inventoryIssuesByKey.set(rowKey, list);
    issues.push(issue);
  };

  for (const inv of inventory) {
    const docId = (inv.docId ?? inv.productId).trim();
    const rowKey = `${inv.storeId}:${docId}:${inv.productId}`;
    if (inv.docId && inv.docId !== inv.productId) {
      pushInvIssue(rowKey, {
        kind: 'inventory_id_mismatch',
        productId: inv.productId,
        detail: `Inventory doc ID "${inv.docId}" differs from productId field "${inv.productId}".`,
      });
    }
    if (!catalogIds.has(docId) || !catalogIds.has(inv.productId)) {
      pushInvIssue(rowKey, {
        kind: 'orphan_inventory_id',
        productId: inv.productId,
        detail: `Inventory ID "${docId}" does not match any current catalog product ID.`,
      });
    }
  }

  return { catalogMismatches, duplicateNameIds, inventoryIssuesByKey, issues };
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
  wholesalePrice: number | null;
  customerPrice: number | null;
  storeUnitsSold: number;
  storeRevenue: number;
  directUnitsSold: number;
  directRevenue: number;
  totalUnitsSold: number;
  totalRevenue: number;
  unitsSupplied: number;
  unitsDamaged: number;
}

export type CorrectionTargetType = 'sale' | 'damage' | 'supply' | 'payment' | null;

export function classifyCorrectionTx(tx: Pick<StoreTransaction, 'type' | 'productName' | 'note'>): CorrectionTargetType {
  if (tx.type !== 'correction') return null;
  const noteMatch = /^Approved correction for (sale|damage|supply|payment)\b/i.exec(tx.note || '');
  if (noteMatch) {
    return noteMatch[1].toLowerCase() as Exclude<CorrectionTargetType, null>;
  }
  const name = (tx.productName || '').trim().toLowerCase();
  if (name.startsWith('sale reversal')) return 'sale';
  if (name.startsWith('damage reversal')) return 'damage';
  if (name.startsWith('supply reversal')) return 'supply';
  if (name.startsWith('payment reversal')) return 'payment';
  return null;
}

export function buildProductSalesReport(
  products: CatalogProduct[],
  storeTransactions: StoreTransaction[],
  directSales: DirectSale[]
): ProductSalesSummary[] {
  const map = new Map<string, ProductSalesSummary>();

  // Prefer canonical product entries over legacy alias entries when both exist
  const sortedProducts = [...products].sort((a, b) => {
    const aIsCanonical = a.id === resolveCanonicalProductId(a.id) ? 0 : 1;
    const bIsCanonical = b.id === resolveCanonicalProductId(b.id) ? 0 : 1;
    if (aIsCanonical !== bIsCanonical) return aIsCanonical - bIsCanonical;
    return Number(b.active) - Number(a.active);
  });

  for (const p of sortedProducts) {
    const canonicalId = resolveCanonicalProductId(p.id);
    if (!map.has(canonicalId)) {
      map.set(canonicalId, {
        productId: canonicalId,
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
  }

  const ensureEntry = (
    rawId: string,
    name: string,
    wholesalePrice: number | null,
    customerPrice: number | null
  ): ProductSalesSummary => {
    const id = resolveCanonicalProductId(rawId);
    const existing = map.get(id);
    if (existing) return existing;
    const created: ProductSalesSummary = {
      productId: id,
      name: name || id,
      imagePath: '',
      wholesalePrice,
      customerPrice,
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
    const entry = ensureEntry(tx.productId, tx.productName, tx.unitPrice, null);
    if (tx.type === 'sale') {
      entry.storeUnitsSold += tx.quantity;
      entry.storeRevenue += tx.totalAmount;
      entry.totalUnitsSold += tx.quantity;
      entry.totalRevenue += tx.totalAmount;
    } else if (tx.type === 'supply') {
      entry.unitsSupplied += tx.quantity;
    } else if (tx.type === 'damage') {
      entry.unitsDamaged += tx.quantity;
    } else if (tx.type === 'correction') {
      const target = classifyCorrectionTx(tx);
      if (target === 'sale') {
        entry.storeUnitsSold -= tx.quantity;
        entry.storeRevenue -= tx.totalAmount;
        entry.totalUnitsSold -= tx.quantity;
        entry.totalRevenue -= tx.totalAmount;
      } else if (target === 'supply') {
        entry.unitsSupplied -= tx.quantity;
      } else if (target === 'damage') {
        entry.unitsDamaged -= tx.quantity;
      }
    }
  }

  for (const sale of directSales) {
    if (!sale.productId) continue;
    const entry = ensureEntry(sale.productId, sale.productName, null, sale.unitPrice);
    entry.directUnitsSold += sale.quantity;
    entry.directRevenue += sale.totalAmount;
    entry.totalUnitsSold += sale.quantity;
    entry.totalRevenue += sale.totalAmount;
  }

  for (const entry of map.values()) {
    entry.storeUnitsSold = Math.max(0, entry.storeUnitsSold);
    entry.storeRevenue = Math.max(0, entry.storeRevenue);
    entry.unitsSupplied = Math.max(0, entry.unitsSupplied);
    entry.unitsDamaged = Math.max(0, entry.unitsDamaged);
    entry.totalUnitsSold = Math.max(0, entry.storeUnitsSold + entry.directUnitsSold);
    entry.totalRevenue = Math.max(0, entry.storeRevenue + entry.directRevenue);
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

  const getBucketKey = (rawDate: Date | null | undefined): string => {
    if (!rawDate) return '';
    const d = rawDate instanceof Date ? rawDate : new Date(rawDate);
    if (Number.isNaN(d.getTime())) return '';
    if (period === 'daily') {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    if (period === 'weekly') {
      const nowUtcDay = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
      const dUtcDay = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
      const dayDiff = Math.round((nowUtcDay - dUtcDay) / 86400000);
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
    else if (tx.type === 'supply') pt.suppliedValue += tx.totalAmount;
    else if (tx.type === 'correction') {
      const target = classifyCorrectionTx(tx);
      if (target === 'sale') pt.storeSales -= tx.totalAmount;
      else if (target === 'supply') pt.suppliedValue -= tx.totalAmount;
      else if (target === 'payment') pt.payments -= tx.totalAmount;
    }
  }

  for (const pay of payments) {
    const pt = bucketMap.get(getBucketKey(pay.createdAt));
    if (pt) pt.payments += pay.amount;
  }

  for (const sale of directSales) {
    const pt = bucketMap.get(getBucketKey(sale.createdAt));
    if (pt) pt.directSales += sale.totalAmount;
  }

  for (const pt of buckets) {
    pt.storeSales = Math.max(0, pt.storeSales);
    pt.suppliedValue = Math.max(0, pt.suppliedValue);
    pt.payments = Math.max(0, pt.payments);
  }

  return buckets;
}

export function computeSuppliedValue(
  transactions: StoreTransaction[],
  stores: StoreAccount[],
  products: CatalogProduct[]
): number {
  let fromTx = 0;
  for (const t of transactions) {
    if (t.type === 'supply') fromTx += t.totalAmount || 0;
    else if (t.type === 'correction' && classifyCorrectionTx(t) === 'supply') {
      fromTx -= t.totalAmount || 0;
    }
  }
  if (fromTx > 0) return fromTx;

  // Avoid inventing estimated value when supply transaction logs are absent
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
