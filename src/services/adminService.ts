import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { INITIAL_GYPCRAFT_CATALOG, PAYMENT_METHODS } from '../constants/catalog';
import type {
  AdminMember,
  CatalogProduct,
  CorrectionRequest,
  DirectSale,
  NotificationCategory,
  PaymentArrangement,
  RestockOrder,
  RestockOrderStatus,
  RevokedUser,
  StoreAccount,
  StoreAccountStatus,
  StoreInventoryItem,
  StorePayment,
  StoreSubData,
  StoreTransaction,
} from '../types/models';
import {
  calculateDirectSaleTotal,
  calculateDueAdjustment,
  calculatePaymentApplication,
  checkLegacySupplyBlock,
  FIRESTORE_ID_REGEX,
  parseAuthoritativeCustomerPrice,
  planDirectSaleStockDeduction,
  planSupplyInventoryUpdate,
  resolveStockRestoreQty,
  sanitizeImageUrl,
  validateDirectSaleInput,
  validateSupplyInput,
} from '../utils/adminLedger';
import { auth, db, handleFirestoreError, isPermissionDeniedError, OperationType, storage } from './firebase';

const PUSH_WORKER_URL = 'https://gypcraft-push.sabit-193f.workers.dev';

async function sendStorePushNotification(storeId: string, notificationId: string): Promise<void> {
  try {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    const idToken = await currentUser.getIdToken();
    const response = await fetch(`${PUSH_WORKER_URL}/admin/send-store`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ storeId, notificationId }),
    });
    if (!response.ok) {
      const detail = await response.text();
      console.warn('Background push was not delivered:', response.status, detail.slice(0, 250));
    }
  } catch (error) {
    console.warn('Background push request failed; Firestore notification remains saved.', error);
  }
}


function toDate(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

function toOptionalDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d;
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function mapCatalogDoc(id: string, data: Record<string, unknown>): CatalogProduct {
  const wholesalePrice = num(data.wholesalePrice);
  // STRICT: Never fall back to wholesalePrice or hardcoded defaults for customerPrice.
  const customerPrice = parseAuthoritativeCustomerPrice(data.customerPrice);
  const embeddedId =
    data.id === undefined || data.id === null ? undefined : String(data.id).trim();
  return {
    id,
    embeddedId,
    name: String(data.name ?? id),
    category: String(data.category ?? 'Other'),
    wholesalePrice,
    customerPrice,
    availableSupply: num(data.availableSupply),
    imagePath: sanitizeImageUrl(String(data.imagePath ?? '')),
    sortOrder: num(data.sortOrder) || 99,
    active: data.active !== false,
    updatedAt: toOptionalDate(data.updatedAt),
  };
}

function mapStoreDoc(id: string, data: Record<string, unknown>): StoreAccount {
  return {
    storeId: String(data.storeId ?? id),
    ownerUid: String(data.ownerUid ?? id),
    storeName: String(data.storeName ?? 'Unnamed Store'),
    ownerName: String(data.ownerName ?? '—'),
    email: String(data.email ?? ''),
    phone: String(data.phone ?? ''),
    address: String(data.address ?? ''),
    paymentArrangement:
      data.paymentArrangement === 'partial_advance' || data.paymentArrangement === 'prepaid'
        ? data.paymentArrangement
        : 'pay_after_sale',
    outstandingDue: num(data.outstandingDue),
    advanceBalance: num(data.advanceBalance),
    totalStock: num(data.totalStock),
    totalSupplied: num(data.totalSupplied),
    totalSold: num(data.totalSold),
    totalDamaged: num(data.totalDamaged),
    totalSalesAmount: num(data.totalSalesAmount),
    totalPaymentsReceived: num(data.totalPaymentsReceived),
    whatsappNumber: String(data.whatsappNumber ?? ''),
    pinHash: String(data.pinHash ?? ''),
    pinEnabled: Boolean(data.pinEnabled),
    accountStatus: data.accountStatus === 'disabled' ? 'disabled' : 'active',
    accountStatusReason: data.accountStatusReason ? String(data.accountStatusReason) : undefined,
    disabledAt: toOptionalDate(data.disabledAt),
    fcmToken: data.fcmToken ? String(data.fcmToken) : undefined,
    createdAt: toOptionalDate(data.createdAt),
    updatedAt: toOptionalDate(data.updatedAt),
  };
}

function mapTransactionDoc(id: string, data: Record<string, unknown>, storeName?: string): StoreTransaction {
  return {
    id: String(data.id ?? id),
    storeId: String(data.storeId ?? ''),
    storeName,
    type:
      data.type === 'supply' ||
      data.type === 'sale' ||
      data.type === 'damage' ||
      data.type === 'payment' ||
      data.type === 'due_adjustment' ||
      data.type === 'correction'
        ? data.type
        : 'supply',
    productId: String(data.productId ?? ''),
    productName: String(data.productName ?? ''),
    quantity: num(data.quantity),
    unitPrice: num(data.unitPrice),
    totalAmount: num(data.totalAmount),
    dueDelta: num(data.dueDelta),
    advanceUsed: num(data.advanceUsed),
    paymentArrangement:
      data.paymentArrangement === 'partial_advance' || data.paymentArrangement === 'prepaid'
        ? data.paymentArrangement
        : 'pay_after_sale',
    note: String(data.note ?? ''),
    createdBy: String(data.createdBy ?? ''),
    createdAt: toDate(data.createdAt),
    globalSupplyDeducted: typeof data.globalSupplyDeducted === 'boolean' ? data.globalSupplyDeducted : undefined,
  };
}

function mapPaymentDoc(id: string, data: Record<string, unknown>, storeName?: string): StorePayment {
  return {
    id: String(data.id ?? id),
    storeId: String(data.storeId ?? ''),
    storeName,
    amount: num(data.amount),
    previousDue: num(data.previousDue),
    remainingDue: num(data.remainingDue),
    method: String(data.method ?? 'Cash'),
    reference: String(data.reference ?? ''),
    note: String(data.note ?? ''),
    confirmedBy: String(data.confirmedBy ?? ''),
    createdAt: toDate(data.createdAt),
  };
}

function mapOrderDoc(id: string, data: Record<string, unknown>): RestockOrder {
  return {
    id: String(data.id ?? id),
    storeId: String(data.storeId ?? ''),
    storeName: String(data.storeName ?? ''),
    itemsSummary: String(data.itemsSummary ?? ''),
    totalUnits: num(data.totalUnits),
    estimatedTotal: num(data.estimatedTotal),
    status:
      data.status === 'confirmed' || data.status === 'dispatched' || data.status === 'cancelled'
        ? data.status
        : 'whatsapp_draft',
    whatsappNumber: String(data.whatsappNumber ?? ''),
    createdAt: toDate(data.createdAt),
  };
}

function mapDirectSaleDoc(id: string, data: Record<string, unknown>): DirectSale {
  const stockDeducted =
    typeof data.stockDeducted === 'boolean' ? data.stockDeducted : undefined;
  const rawDeductedQty = data.stockDeductedQty;
  const stockDeductedQty =
    typeof rawDeductedQty === 'number' && Number.isInteger(rawDeductedQty) && rawDeductedQty >= 0
      ? rawDeductedQty
      : undefined;
  return {
    id: String(data.id ?? id),
    productId: String(data.productId ?? ''),
    productName: String(data.productName ?? ''),
    quantity: num(data.quantity),
    unitPrice: num(data.unitPrice),
    totalAmount: num(data.totalAmount),
    customerName: String(data.customerName ?? ''),
    customerPhone: String(data.customerPhone ?? ''),
    paymentMethod: String(data.paymentMethod ?? 'Cash'),
    note: String(data.note ?? ''),
    createdBy: String(data.createdBy ?? ''),
    createdAt: toOptionalDate(data.createdAt),
    stockDeducted,
    stockDeductedQty,
  };
}

/**
 * Verifies admin authorization strictly via read-only lookup of /admins/{uid}
 * and ensures the user is not listed in /revokedUsers/{uid}.
 * Never creates or modifies /admins/* from client code.
 */
export async function verifyAdminAccess(uid: string): Promise<{
  allowed: boolean;
  revoked: boolean;
  member: AdminMember | null;
}> {
  try {
    const revSnap = await getDoc(doc(db, 'revokedUsers', uid));
    if (revSnap.exists()) {
      return { allowed: false, revoked: true, member: null };
    }
  } catch (err) {
    if (!isPermissionDeniedError(err)) {
      console.warn('Revocation check warning:', err);
    }
  }

  try {
    const adminSnap = await getDoc(doc(db, 'admins', uid));
    if (!adminSnap.exists()) {
      return { allowed: false, revoked: false, member: null };
    }
    const data = adminSnap.data();
    return {
      allowed: true,
      revoked: false,
      member: {
        uid,
        email: data.email ? String(data.email) : undefined,
        role: data.role === 'super_admin' ? 'super_admin' : 'admin',
      },
    };
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      return { allowed: false, revoked: false, member: null };
    }
    handleFirestoreError(err, OperationType.GET, `admins/${uid}`);
  }
}

export function subscribeStores(
  onData: (stores: StoreAccount[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'stores';
  const q = query(collection(db, path), limit(250));
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs
        .map((d) => mapStoreDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
      onData(rows);
    },
    (error) => {
      console.error('Stores listener failed:', error);
      onError(new Error('Could not load store accounts. Verify admin permissions.'));
    }
  );
}

export function subscribeArchivedStores(
  onData: (stores: StoreAccount[]) => void,
  onError: (err: Error) => void,
  onRulesMissing?: (missing: boolean) => void
): Unsubscribe {
  const q = query(collection(db, 'archivedStores'), limit(250));
  return onSnapshot(
    q,
    (snap) => {
      onRulesMissing?.(false);
      const rows = snap.docs
        .filter((d) => d.data().archiveStatus === 'complete')
        .map((d) => ({ ...mapStoreDoc(d.id, d.data() as Record<string, unknown>), isArchived: true }))
        .sort((a, b) => (b.disabledAt?.getTime() ?? 0) - (a.disabledAt?.getTime() ?? 0));
      onData(rows);
    },
    (error) => {
      if (isPermissionDeniedError(error)) {
        onData([]);
        onRulesMissing?.(true);
        return;
      }
      console.error('Archived stores listener failed:', error);
      onError(new Error('Could not load archived store accounts.'));
    }
  );
}

export function subscribeCatalog(
  onData: (products: CatalogProduct[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = 'catalog';
  const q = query(collection(db, path), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs
        .map((d) => mapCatalogDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
      onData(rows);
    },
    (error) => {
      console.error('Catalog listener failed:', error);
      onError(new Error('Could not load product catalog.'));
    }
  );
}

export function subscribeRevokedUsers(
  onData: (revoked: Record<string, RevokedUser>) => void
): Unsubscribe {
  const q = query(collection(db, 'revokedUsers'), limit(500));
  return onSnapshot(
    q,
    (snap) => {
      const map: Record<string, RevokedUser> = {};
      for (const d of snap.docs) {
        const data = d.data() as Record<string, unknown>;
        map[d.id] = {
          uid: String(data.uid ?? d.id),
          reason:
            data.reason === 'deleted' ||
            data.reason === 'disabled' ||
            data.reason === 'suspended' ||
            data.reason === 'security_revocation'
              ? data.reason
              : 'disabled',
          revokedBy: String(data.revokedBy ?? ''),
          revokedAt: toOptionalDate(data.revokedAt),
        };
      }
      onData(map);
    },
    (error) => {
      console.warn('revokedUsers listener warning:', error);
    }
  );
}

function isMissingIndexError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code ?? '') : '';
  const msg = 'message' in err ? String((err as { message?: unknown }).message ?? '') : '';
  return code === 'failed-precondition' || /requires an index/i.test(msg);
}

async function getDocsOrderedByCreatedAt(
  root: 'stores' | 'archivedStores',
  storeId: string,
  subcollection: 'transactions' | 'payments' | 'restockOrders',
  maxDocs: number,
) {
  const ref = collection(db, root, storeId, subcollection);
  try {
    return await getDocs(
      query(ref, where('storeId', '==', storeId), orderBy('createdAt', 'desc'), limit(maxDocs)),
    );
  } catch (err) {
    if (isMissingIndexError(err)) {
      return await getDocs(query(ref, where('storeId', '==', storeId), limit(maxDocs)));
    }
    throw err;
  }
}

export async function fetchStoreSubData(store: StoreAccount): Promise<StoreSubData> {
  const sid = store.storeId;
  const root: 'stores' | 'archivedStores' = store.isArchived ? 'archivedStores' : 'stores';
  try {
    const [invSnap, txSnap, paySnap, orderSnap] = await Promise.all([
      getDocs(query(collection(db, root, sid, 'inventory'), where('storeId', '==', sid), limit(200))),
      getDocsOrderedByCreatedAt(root, sid, 'transactions', 300),
      getDocsOrderedByCreatedAt(root, sid, 'payments', 200),
      getDocsOrderedByCreatedAt(root, sid, 'restockOrders', 100),
    ]);

    const inventory: StoreInventoryItem[] = invSnap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        docId: d.id,
        productId: String(data.productId ?? d.id),
        storeId: String(data.storeId ?? sid),
        currentStock: num(data.currentStock),
        totalSupplied: num(data.totalSupplied),
        totalSold: num(data.totalSold),
        totalDamaged: num(data.totalDamaged),
        updatedAt: toOptionalDate(data.updatedAt),
      };
    });

    const transactions = txSnap.docs
      .map((d) => mapTransactionDoc(d.id, d.data() as Record<string, unknown>, store.storeName))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const payments = paySnap.docs
      .map((d) => mapPaymentDoc(d.id, d.data() as Record<string, unknown>, store.storeName))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const restockOrders = orderSnap.docs
      .map((d) => mapOrderDoc(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    return { inventory, transactions, payments, restockOrders };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `stores/${sid}`);
  }
}

export async function fetchAggregatedLedger(stores: StoreAccount[]): Promise<{
  transactions: StoreTransaction[];
  payments: StorePayment[];
  restockOrders: RestockOrder[];
  inventoriesByStore: Record<string, StoreInventoryItem[]>;
}> {
  const transactions: StoreTransaction[] = [];
  const payments: StorePayment[] = [];
  const restockOrders: RestockOrder[] = [];
  const inventoriesByStore: Record<string, StoreInventoryItem[]> = {};

  // Process all stores in bounded chunks of 15 to avoid silent truncation and rate spikes
  const CHUNK_SIZE = 15;
  for (let i = 0; i < stores.length; i += CHUNK_SIZE) {
    const chunk = stores.slice(i, i + CHUNK_SIZE);
    const results = await Promise.allSettled(chunk.map((st) => fetchStoreSubData(st)));
    results.forEach((res, idx) => {
      if (res.status === 'fulfilled') {
        const store = chunk[idx];
        inventoriesByStore[store.storeId] = res.value.inventory;
        transactions.push(...res.value.transactions);
        payments.push(...res.value.payments);
        restockOrders.push(...res.value.restockOrders);
      }
    });
  }

  transactions.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  payments.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  restockOrders.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  return { transactions, payments, restockOrders, inventoriesByStore };
}

export function subscribeStoreLedgers(
  stores: StoreAccount[],
  callbacks: {
    getStoreName: (storeId: string) => string;
    onData: (data: {
      transactions: StoreTransaction[];
      payments: StorePayment[];
      inventoriesByStore: Record<string, StoreInventoryItem[]>;
    }) => void;
    onNewTransaction?: (tx: StoreTransaction) => void;
    onError?: (error: Error) => void;
  },
): Unsubscribe {
  const txByStore = new Map<string, StoreTransaction[]>();
  const payByStore = new Map<string, StorePayment[]>();
  const invByStore = new Map<string, StoreInventoryItem[]>();
  const seenTxIdsByStore = new Map<string, Set<string>>();
  const initialTxLoaded = new Map<string, boolean>();
  const unsubscribers: Unsubscribe[] = [];
  let emitTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const scheduleEmit = () => {
    if (disposed || emitTimer !== null) return;
    emitTimer = setTimeout(() => {
      emitTimer = null;
      if (disposed) return;
      const transactions = [...txByStore.values()]
        .flat()
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      const payments = [...payByStore.values()]
        .flat()
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      const inventoriesByStore: Record<string, StoreInventoryItem[]> = {};
      invByStore.forEach((items, sid) => {
        inventoriesByStore[sid] = items;
      });
      callbacks.onData({ transactions, payments, inventoriesByStore });
    }, 40);
  };

  const listenWithCreatedAtFallback = (
    sid: string,
    sub: 'transactions' | 'payments',
    maxDocs: number,
    onSnap: (docs: QueryDocumentSnapshot[]) => void,
  ) => {
    const colRef = collection(db, 'stores', sid, sub);
    const orderedQuery = query(
      colRef,
      where('storeId', '==', sid),
      orderBy('createdAt', 'desc'),
      limit(maxDocs),
    );
    let fallbackUnsub: Unsubscribe | null = null;
    const primaryUnsub = onSnapshot(
      orderedQuery,
      (snap) => onSnap(snap.docs),
      (err) => {
        if (!disposed && isMissingIndexError(err)) {
          fallbackUnsub = onSnapshot(
            query(colRef, where('storeId', '==', sid), limit(maxDocs)),
            (snap) => onSnap(snap.docs),
            (fbErr) => callbacks.onError?.(fbErr),
          );
          return;
        }
        callbacks.onError?.(err);
      },
    );
    unsubscribers.push(() => {
      primaryUnsub();
      fallbackUnsub?.();
    });
  };

  stores
    .filter((st) => !st.isArchived)
    .forEach((store) => {
      const sid = store.storeId;
      seenTxIdsByStore.set(sid, new Set<string>());
      initialTxLoaded.set(sid, false);

      listenWithCreatedAtFallback(sid, 'transactions', 150, (docs) => {
        const storeName = callbacks.getStoreName(sid) || store.storeName;
        const mapped = docs
          .map((d) => mapTransactionDoc(d.id, d.data() as Record<string, unknown>, storeName))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

        const seen = seenTxIdsByStore.get(sid) ?? new Set<string>();
        const wasLoaded = initialTxLoaded.get(sid) === true;
        if (!wasLoaded) {
          mapped.forEach((tx) => seen.add(tx.id));
          initialTxLoaded.set(sid, true);
        } else {
          mapped.forEach((tx) => {
            if (!seen.has(tx.id)) {
              seen.add(tx.id);
              callbacks.onNewTransaction?.(tx);
            }
          });
        }
        seenTxIdsByStore.set(sid, seen);
        txByStore.set(sid, mapped);
        scheduleEmit();
      });

      listenWithCreatedAtFallback(sid, 'payments', 100, (docs) => {
        const storeName = callbacks.getStoreName(sid) || store.storeName;
        const mapped = docs
          .map((d) => mapPaymentDoc(d.id, d.data() as Record<string, unknown>, storeName))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        payByStore.set(sid, mapped);
        scheduleEmit();
      });

      const invUnsub = onSnapshot(
        query(collection(db, 'stores', sid, 'inventory'), where('storeId', '==', sid), limit(100)),
        (snap) => {
          invByStore.set(
            sid,
            snap.docs.map((d) => {
              const data = d.data() as Record<string, unknown>;
              return {
                docId: d.id,
                productId: String(data.productId ?? d.id),
                storeId: String(data.storeId ?? sid),
                currentStock: num(data.currentStock),
                totalSupplied: num(data.totalSupplied),
                totalSold: num(data.totalSold),
                totalDamaged: num(data.totalDamaged),
                updatedAt: toOptionalDate(data.updatedAt),
              };
            }),
          );
          scheduleEmit();
        },
        (err) => callbacks.onError?.(err),
      );
      unsubscribers.push(invUnsub);
    });

  return () => {
    disposed = true;
    if (emitTimer !== null) {
      clearTimeout(emitTimer);
      emitTimer = null;
    }
    unsubscribers.forEach((u) => u());
  };
}

export type DirectSaleCursor = QueryDocumentSnapshot;

export async function fetchDirectSales(options?: {
  pageSize?: number;
  cursor?: DirectSaleCursor | null;
}): Promise<{
  sales: DirectSale[];
  rulesMissing: boolean;
  hasMore: boolean;
  nextCursor: DirectSaleCursor | null;
}> {
  const pageSize = Math.max(1, Math.min(500, options?.pageSize ?? 200));
  try {
    const constraints = options?.cursor
      ? [orderBy('createdAt', 'desc'), startAfter(options.cursor), limit(pageSize + 1)]
      : [orderBy('createdAt', 'desc'), limit(pageSize + 1)];
    const snap = await getDocs(query(collection(db, 'directSales'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const sales = docs.map((d) => mapDirectSaleDoc(d.id, d.data() as Record<string, unknown>));
    const nextCursor = hasMore ? docs[docs.length - 1] ?? null : null;
    return { sales, rulesMissing: false, hasMore, nextCursor };
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      return { sales: [], rulesMissing: true, hasMore: false, nextCursor: null };
    }
    handleFirestoreError(err, OperationType.LIST, 'directSales');
  }
}

export function subscribeDirectSales(options: {
  pageSize?: number;
  onData: (result: {
    sales: DirectSale[];
    rulesMissing: boolean;
    hasMore: boolean;
    nextCursor: DirectSaleCursor | null;
  }) => void;
  onError?: (error: Error) => void;
}): Unsubscribe {
  const pageSize = Math.max(1, Math.min(500, options.pageSize ?? 200));
  return onSnapshot(
    query(collection(db, 'directSales'), orderBy('createdAt', 'desc'), limit(pageSize + 1)),
    (snap) => {
      const hasMore = snap.docs.length > pageSize;
      const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
      const sales = docs.map((d) => mapDirectSaleDoc(d.id, d.data() as Record<string, unknown>));
      const nextCursor = hasMore ? docs[docs.length - 1] ?? null : null;
      options.onData({ sales, rulesMissing: false, hasMore, nextCursor });
    },
    (err) => {
      if (isPermissionDeniedError(err)) {
        options.onData({ sales: [], rulesMissing: true, hasMore: false, nextCursor: null });
        return;
      }
      options.onError?.(err);
    },
  );
}

export async function initializeInitialCatalog(existingProducts: CatalogProduct[]): Promise<number> {
  const existingMap = new Map(existingProducts.map((p) => [p.id, p]));
  const batch = writeBatch(db);
  let count = 0;

  for (const item of INITIAL_GYPCRAFT_CATALOG) {
    const existing = existingMap.get(item.id);
    if (!existing) {
      batch.set(doc(db, 'catalog', item.id), {
        id: item.id,
        name: item.name,
        category: item.category,
        wholesalePrice: item.wholesalePrice,
        customerPrice: item.customerPrice,
        availableSupply: item.availableSupply,
        imagePath: item.imagePath,
        sortOrder: item.sortOrder,
        active: item.active,
        updatedAt: serverTimestamp(),
      });
      count += 1;
    } else if (
      existing.customerPrice === null ||
      (existing.customerPrice === existing.wholesalePrice && item.customerPrice !== item.wholesalePrice)
    ) {
      // Backfill customerPrice on existing Store Owner catalog docs without touching custom prices
      batch.update(doc(db, 'catalog', item.id), {
        customerPrice: item.customerPrice,
        updatedAt: serverTimestamp(),
      });
      count += 1;
    }
  }

  if (count === 0) return 0;

  try {
    await batch.commit();
    return count;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'catalog');
  }
}

export async function saveCatalogProduct(product: {
  id: string;
  name: string;
  category: string;
  wholesalePrice: number;
  customerPrice: number;
  availableSupply: number;
  imagePath: string;
  sortOrder: number;
  active: boolean;
}): Promise<void> {
  const path = `catalog/${product.id}`;
  const cleanImage = sanitizeImageUrl(product.imagePath);
  try {
    await setDoc(
      doc(db, 'catalog', product.id),
      {
        id: product.id,
        name: product.name.trim().slice(0, 100),
        category: product.category.trim().slice(0, 60) || 'Other',
        wholesalePrice: Math.max(0, Math.round(product.wholesalePrice)),
        customerPrice: Math.max(0, Math.round(product.customerPrice)),
        availableSupply: Math.max(0, Math.round(product.availableSupply)),
        imagePath: cleanImage,
        sortOrder: Math.max(1, Math.round(product.sortOrder)),
        active: product.active,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function removeCatalogProduct(productId: string): Promise<void> {
  const path = `catalog/${productId}`;
  try {
    await deleteDoc(doc(db, 'catalog', productId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

async function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const maxDim = 420;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Could not process image.'));
          return;
        }
        ctx.fillStyle = '#FAF7F2';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        if (dataUrl.length > 140_000) {
          reject(new Error('Compressed image is still too large. Please use a smaller photo or URL.'));
          return;
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export async function uploadProductPhoto(file: File, productId: string): Promise<{ url: string; mode: 'storage' | 'inline' }> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid PNG, JPG, or WebP image.');
  }
  if (file.size > 6 * 1024 * 1024) {
    throw new Error('Image must be smaller than 6 MB.');
  }

  // Try Firebase Storage first (if enabled in the project)
  try {
    const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const storageRef = ref(storage, `catalog/${productId}_${Date.now()}.${ext}`);
    await uploadBytes(storageRef, file, { contentType: file.type });
    const url = await getDownloadURL(storageRef);
    return { url, mode: 'storage' };
  } catch {
    // Graceful free-tier fallback: compact compressed thumbnail (< 140 KB)
    const dataUrl = await compressImageToDataUrl(file);
    return { url: dataUrl, mode: 'inline' };
  }
}

export async function setStoreAccountStatus(params: {
  adminUid: string;
  store: StoreAccount;
  status: StoreAccountStatus;
  reason?: string;
}): Promise<void> {
  const { store, status } = params;
  const note = (params.reason ?? '').trim().slice(0, 200);

  try {
    await updateDoc(doc(db, 'stores', store.storeId), {
      accountStatus: status,
      accountStatusReason: note || (status === 'active' ? '' : 'Disabled by admin'),
      disabledAt: status === 'disabled' ? serverTimestamp() : null,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${store.storeId}`);
  }
}

const STORE_ARCHIVE_SUBCOLLECTIONS = [
  'inventory',
  'transactions',
  'payments',
  'restockOrders',
  'notifications',
  'correctionRequests',
] as const;

/**
 * Immediately moves disabled stores into Archive.
 * Copies every known store subcollection, verifies document IDs/counts, then deletes
 * originals. Re-running is safe if a previous run stopped midway.
 */
export async function archiveDisabledStores(stores: StoreAccount[]): Promise<string[]> {
  const eligible = stores.filter((store) => store.accountStatus === 'disabled');
  const archived: string[] = [];

  for (const store of eligible) {
    const sourceRef = doc(db, 'stores', store.storeId);
    const revokedRef = doc(db, 'revokedUsers', store.storeId);
    const [sourceSnap, revokedAtStart] = await Promise.all([getDoc(sourceRef), getDoc(revokedRef)]);
    if (!sourceSnap.exists() || revokedAtStart.exists()) continue;
    const sourceData = sourceSnap.data() as Record<string, unknown>;
    if (sourceData.accountStatus !== 'disabled') continue;

    const sourceCollections = await Promise.all(
      STORE_ARCHIVE_SUBCOLLECTIONS.map(async (name) => ({
        name,
        snapshot: await getDocs(collection(db, 'stores', store.storeId, name)),
      }))
    );

    const archiveRef = doc(db, 'archivedStores', store.storeId);
    await setDoc(
      archiveRef,
      {
        ...sourceData,
        storeId: store.storeId,
        originalStoreId: store.storeId,
        archiveStatus: 'copying',
        archivedAt: serverTimestamp(),
      },
      { merge: true }
    );

    for (const { name, snapshot } of sourceCollections) {
      for (let offset = 0; offset < snapshot.docs.length; offset += 400) {
        const batch = writeBatch(db);
        snapshot.docs.slice(offset, offset + 400).forEach((sourceDoc) => {
          batch.set(
            doc(db, 'archivedStores', store.storeId, name, sourceDoc.id),
            sourceDoc.data()
          );
        });
        await batch.commit();
      }
    }

    // Verify every copied subcollection by document ID before deleting originals.
    // A larger archive count is valid on retry after a partial source cleanup.
    const verifiedCounts: Record<string, number> = {};
    for (const { name, snapshot } of sourceCollections) {
      const copied = await getDocs(collection(db, 'archivedStores', store.storeId, name));
      const copiedIds = new Set(copied.docs.map((item) => item.id));
      if (
        copied.size < snapshot.size ||
        snapshot.docs.some((item) => !copiedIds.has(item.id))
      ) {
        throw new Error(
          `Archive verification failed for ${store.storeName} / ${name}. Original data was kept.`
        );
      }
      verifiedCounts[name] = copied.size;
    }

    // Atomically check revocation + source status before publishing the archive.
    // A concurrent Store reset writes the revocation tombstone first; this transaction
    // then aborts the archive publication instead of recreating deleted Store data.
    const canPublishArchive = await runTransaction(db, async (tx) => {
      const [latestSource, latestRevocation] = await Promise.all([
        tx.get(sourceRef),
        tx.get(revokedRef),
      ]);
      if (
        !latestSource.exists() ||
        latestSource.data().accountStatus !== 'disabled' ||
        latestRevocation.exists()
      ) {
        return false;
      }
      tx.update(archiveRef, {
        archiveStatus: 'complete',
        archivedAt: serverTimestamp(),
        archiveDocumentCounts: verifiedCounts,
      });
      return true;
    });

    if (!canPublishArchive) {
      // Remove the partial archive copy; original Store data is not deleted here.
      for (const name of STORE_ARCHIVE_SUBCOLLECTIONS) {
        const copied = await getDocs(collection(db, 'archivedStores', store.storeId, name));
        for (let offset = 0; offset < copied.docs.length; offset += 400) {
          const batch = writeBatch(db);
          copied.docs.slice(offset, offset + 400).forEach((item) => batch.delete(item.ref));
          await batch.commit();
        }
      }
      await deleteDoc(archiveRef).catch(() => undefined);
      continue;
    }

    // Only delete source data after the full archive has been verified. The Store Owner
    // App will then load the archived disabled account from /archivedStores/{storeId}.
    for (const { name, snapshot } of sourceCollections) {
      for (let offset = 0; offset < snapshot.docs.length; offset += 400) {
        const batch = writeBatch(db);
        snapshot.docs.slice(offset, offset + 400).forEach((sourceDoc) => {
          batch.delete(doc(db, 'stores', store.storeId, name, sourceDoc.id));
        });
        await batch.commit();
      }
    }
    await deleteDoc(sourceRef);
    archived.push(store.storeId);
  }

  return archived;
}

/**
 * Permanently removes an archived store's Firestore records.
 * A revokedUsers tombstone is intentionally retained so the old Firebase Auth
 * session cannot recreate a fresh store document after deletion.
 */
export async function permanentlyDeleteArchivedStore(params: {
  storeId: string;
  adminUid: string;
}): Promise<void> {
  if (!FIRESTORE_ID_REGEX.test(params.storeId)) {
    throw new Error('Invalid store ID.');
  }

  const archiveRef = doc(db, 'archivedStores', params.storeId);
  const archiveSnap = await getDoc(archiveRef);
  if (!archiveSnap.exists() || archiveSnap.data().archiveStatus !== 'complete') {
    throw new Error('Only a fully archived store can be permanently deleted.');
  }

  try {
    // Keep a deletion marker so the Store Owner App cannot recreate this account.
    await setDoc(doc(db, 'revokedUsers', params.storeId), {
      uid: params.storeId,
      reason: 'deleted',
      revokedBy: params.adminUid,
      revokedAt: serverTimestamp(),
    });

    for (const root of ['stores', 'archivedStores'] as const) {
      for (const name of STORE_ARCHIVE_SUBCOLLECTIONS) {
        const snapshot = await getDocs(collection(db, root, params.storeId, name));
        for (let offset = 0; offset < snapshot.docs.length; offset += 400) {
          const batch = writeBatch(db);
          snapshot.docs.slice(offset, offset + 400).forEach((item) => batch.delete(item.ref));
          await batch.commit();
        }
      }
      await deleteDoc(doc(db, root, params.storeId));
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `archivedStores/${params.storeId}`);
  }
}

export async function updateStorePaymentArrangement(params: {
  adminUid: string;
  storeId: string;
  arrangement: PaymentArrangement;
  notifId: string;
}): Promise<void> {
  const path = `stores/${params.storeId}`;
  try {
    const labelMap: Record<PaymentArrangement, string> = {
      pay_after_sale: 'Pay After Sale',
      partial_advance: 'Partial Advance Payment',
      prepaid: 'Full Payment Before Receiving Products',
    };
    const batch = writeBatch(db);
    batch.update(doc(db, 'stores', params.storeId), {
      paymentArrangement: params.arrangement,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'stores', params.storeId, 'notifications', params.notifId), {
      id: params.notifId,
      storeId: params.storeId,
      category: 'announcement' as NotificationCategory,
      title: 'Payment Terms Updated',
      body: `Your GypCraft payment arrangement is now set to ${labelMap[params.arrangement]}.`,
      read: false,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    await sendStorePushNotification(params.storeId, params.notifId);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

/**
 * Atomic supply transaction matching the existing Store Owner App contract (adminContract.ts).
 */
export async function adminConfirmSupply(params: {
  adminUid: string;
  storeId: string;
  product: CatalogProduct;
  quantity: number;
  txId: string;
  note?: string;
  deductGlobalSupply?: boolean;
}): Promise<{
  duplicate: boolean;
  productId: string;
  productName: string;
  currentStock: number;
  totalSupplied: number;
}> {
  const inputCheck = validateSupplyInput({
    storeId: params.storeId,
    productId: params.product.id,
    txId: params.txId,
    quantity: params.quantity,
    note: params.note,
  });
  if (!inputCheck.ok) {
    throw new Error(inputCheck.error);
  }
  const fields = inputCheck.value;
  const legacyBlock = checkLegacySupplyBlock(fields.productId);
  if (legacyBlock.blocked) {
    throw new Error(legacyBlock.reason);
  }

  const storeRef = doc(db, 'stores', fields.storeId);
  const invRef = doc(db, 'stores', fields.storeId, 'inventory', fields.productId);
  const txRef = doc(db, 'stores', fields.storeId, 'transactions', fields.txId);
  const notifRef = doc(db, 'stores', fields.storeId, 'notifications', `notif_${fields.txId}`);
  const catalogRef = doc(db, 'catalog', fields.productId);

  try {
    const result = await runTransaction(db, async (tx) => {
      const storeSnap = await tx.get(storeRef);
      if (!storeSnap.exists()) throw new Error('Store account not found.');

      const dupSnap = await tx.get(txRef);
      const invSnap = await tx.get(invRef);
      if (dupSnap.exists()) {
        // Idempotent retry: do NOT increment stock, supply history, or notifications again
        const existingInv = invSnap.exists() ? (invSnap.data() as Record<string, unknown>) : {};
        const existingTx = dupSnap.data() as Record<string, unknown>;
        return {
          duplicate: true,
          productId: fields.productId,
          productName: String(existingTx.productName ?? params.product.name),
          currentStock: num(existingInv.currentStock),
          totalSupplied: num(existingInv.totalSupplied),
        };
      }

      const catSnap = await tx.get(catalogRef);
      if (!catSnap.exists()) {
        throw new Error('Selected product no longer exists in the catalog.');
      }

      const catData = catSnap.data() as Record<string, unknown>;
      const embeddedProductId = typeof catData.id === 'string' ? catData.id.trim() : '';
      if (embeddedProductId && embeddedProductId !== catSnap.id) {
        throw new Error(
          `Catalog product ID mismatch: document ID "${catSnap.id}" differs from id field "${embeddedProductId}". Fix this product in Catalog before supplying so Store Owner inventory matches.`
        );
      }

      const storeData = storeSnap.data() as Record<string, unknown>;
      const embeddedStoreId = typeof storeData.storeId === 'string' ? storeData.storeId.trim() : '';
      if (embeddedStoreId && embeddedStoreId !== storeSnap.id) {
        throw new Error(
          `Store ID mismatch: document ID "${storeSnap.id}" differs from storeId field "${embeddedStoreId}".`
        );
      }

      const invData = invSnap.exists() ? (invSnap.data() as Record<string, unknown>) : null;
      const nextInv = planSupplyInventoryUpdate({
        existingInv: invData,
        storeId: fields.storeId,
        productId: fields.productId,
        quantity: fields.quantity,
      });

      const authoritativeName = String(catData.name ?? params.product.name).trim().slice(0, 120) || fields.productId;
      const unitPrice = Math.max(0, Math.round(num(catData.wholesalePrice)));
      const totalAmount = Math.round(fields.quantity * unitPrice);

      // Use merge: true so existing inventory fields from the Store Owner App are preserved intact
      tx.set(
        invRef,
        {
          ...nextInv,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      tx.update(storeRef, {
        totalStock: num(storeData.totalStock) + fields.quantity,
        totalSupplied: num(storeData.totalSupplied) + fields.quantity,
        updatedAt: serverTimestamp(),
      });

      if (params.deductGlobalSupply) {
        const currentAvail = num(catData.availableSupply);
        tx.update(catalogRef, {
          availableSupply: Math.max(0, currentAvail - fields.quantity),
          updatedAt: serverTimestamp(),
        });
      }

      const arrangement: PaymentArrangement =
        storeData.paymentArrangement === 'partial_advance' || storeData.paymentArrangement === 'prepaid'
          ? storeData.paymentArrangement
          : 'pay_after_sale';

      tx.set(txRef, {
        id: fields.txId,
        storeId: fields.storeId,
        type: 'supply',
        productId: fields.productId,
        productName: authoritativeName,
        quantity: fields.quantity,
        unitPrice,
        totalAmount,
        dueDelta: 0,
        advanceUsed: 0,
        paymentArrangement: arrangement,
        note: fields.note,
        globalSupplyDeducted: params.deductGlobalSupply === true,
        createdBy: params.adminUid,
        createdAt: serverTimestamp(),
      });

      tx.set(notifRef, {
        id: `notif_${fields.txId}`,
        storeId: fields.storeId,
        category: 'supply' as NotificationCategory,
        title: 'Product Supply Confirmed',
        body: `${fields.quantity} × ${authoritativeName} added to your store inventory.`.slice(0, 500),
        read: false,
        createdAt: serverTimestamp(),
      });

      return {
        duplicate: false,
        productId: fields.productId,
        productName: authoritativeName,
        currentStock: nextInv.currentStock,
        totalSupplied: nextInv.totalSupplied,
      };
    });
    await sendStorePushNotification(fields.storeId, `notif_${fields.txId}`);
    return result;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${fields.storeId}/transactions/${fields.txId}`);
  }
}

/**
 * Atomic offline payment confirmation matching the Store Owner App contract (adminContract.ts).
 * Uses idempotency key `paymentId` inside runTransaction to prevent duplicate submissions.
 */
export async function adminConfirmPayment(params: {
  adminUid: string;
  storeId: string;
  paymentId: string;
  amount: number;
  method: string;
  reference: string;
  note?: string;
}): Promise<{ previousDue: number; remainingDue: number; excessAdvance: number }> {
  const storeRef = doc(db, 'stores', params.storeId);
  const payRef = doc(db, 'stores', params.storeId, 'payments', params.paymentId);
  const txRef = doc(db, 'stores', params.storeId, 'transactions', `paytx_${params.paymentId}`);
  const notifRef = doc(db, 'stores', params.storeId, 'notifications', `notif_${params.paymentId}`);

  try {
    const result = await runTransaction(db, async (tx) => {
      const storeSnap = await tx.get(storeRef);
      if (!storeSnap.exists()) throw new Error('Store account not found.');
      const dupSnap = await tx.get(payRef);
      if (dupSnap.exists()) {
        throw new Error('Duplicate payment prevented. This receipt was already recorded.');
      }
      const storeData = storeSnap.data() as Record<string, unknown>;
      const previousDue = num(storeData.outstandingDue);
      const roundedAmount = Math.round(params.amount);
      const calc = calculatePaymentApplication(previousDue, roundedAmount);
      if (!calc.ok) throw new Error(calc.error);

      const newAdvance = num(storeData.advanceBalance) + calc.excessAdvance;
      const arrangement: PaymentArrangement =
        storeData.paymentArrangement === 'partial_advance' || storeData.paymentArrangement === 'prepaid'
          ? storeData.paymentArrangement
          : 'pay_after_sale';

      tx.update(storeRef, {
        outstandingDue: calc.remainingDue,
        advanceBalance: newAdvance,
        totalPaymentsReceived: num(storeData.totalPaymentsReceived) + roundedAmount,
        updatedAt: serverTimestamp(),
      });

      tx.set(payRef, {
        id: params.paymentId,
        storeId: params.storeId,
        amount: roundedAmount,
        previousDue,
        remainingDue: calc.remainingDue,
        method: params.method.slice(0, 40),
        reference: params.reference.trim().slice(0, 120),
        note: (params.note ?? '').trim().slice(0, 300),
        confirmedBy: params.adminUid,
        createdAt: serverTimestamp(),
      });

      tx.set(txRef, {
        id: `paytx_${params.paymentId}`,
        storeId: params.storeId,
        type: 'payment',
        productId: '',
        productName: `Payment (${params.method})`.slice(0, 120),
        quantity: 0,
        unitPrice: 0,
        totalAmount: roundedAmount,
        dueDelta: -calc.appliedToDue,
        advanceUsed: 0,
        paymentArrangement: arrangement,
        note: (params.note?.trim() || (params.reference.trim() ? `Ref: ${params.reference.trim()}` : 'Offline payment confirmed')).slice(0, 300),
        createdBy: params.adminUid,
        createdAt: serverTimestamp(),
      });

      tx.set(notifRef, {
        id: `notif_${params.paymentId}`,
        storeId: params.storeId,
        category: 'payment' as NotificationCategory,
        title: 'Payment Received & Confirmed',
        body: `৳${roundedAmount} received via ${params.method}. Previous due: ৳${previousDue} · Remaining due: ৳${calc.remainingDue}.`.slice(0, 500),
        read: false,
        createdAt: serverTimestamp(),
      });

      return {
        previousDue,
        remainingDue: calc.remainingDue,
        excessAdvance: calc.excessAdvance,
      };
    });
    await sendStorePushNotification(params.storeId, `notif_${params.paymentId}`);
    return result;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${params.storeId}/payments/${params.paymentId}`);
  }
}

export async function adminAdjustDue(params: {
  adminUid: string;
  storeId: string;
  txId: string;
  deltaAmount: number;
  note: string;
}): Promise<{ nextDue: number; appliedDelta: number }> {
  const storeRef = doc(db, 'stores', params.storeId);
  const txRef = doc(db, 'stores', params.storeId, 'transactions', params.txId);
  const notifRef = doc(db, 'stores', params.storeId, 'notifications', `notif_${params.txId}`);
  const cleanNote = params.note.trim().slice(0, 300);
  if (cleanNote.length < 3) {
    throw new Error('Please enter a short reason for this due adjustment.');
  }

  try {
    const result = await runTransaction(db, async (tx) => {
      const storeSnap = await tx.get(storeRef);
      if (!storeSnap.exists()) throw new Error('Store account not found.');
      if ((await tx.get(txRef)).exists()) {
        throw new Error('Duplicate adjustment prevented.');
      }
      const data = storeSnap.data() as Record<string, unknown>;
      const calc = calculateDueAdjustment(num(data.outstandingDue), params.deltaAmount);
      if (!calc.ok) throw new Error(calc.error);

      const arrangement: PaymentArrangement =
        data.paymentArrangement === 'partial_advance' || data.paymentArrangement === 'prepaid'
          ? data.paymentArrangement
          : 'pay_after_sale';

      tx.update(storeRef, {
        outstandingDue: calc.nextDue,
        updatedAt: serverTimestamp(),
      });

      tx.set(txRef, {
        id: params.txId,
        storeId: params.storeId,
        type: 'due_adjustment',
        productId: '',
        productName: 'Due Adjustment',
        quantity: 0,
        unitPrice: 0,
        totalAmount: Math.abs(calc.appliedDelta),
        dueDelta: calc.appliedDelta,
        advanceUsed: 0,
        paymentArrangement: arrangement,
        note: cleanNote,
        createdBy: params.adminUid,
        createdAt: serverTimestamp(),
      });

      tx.set(notifRef, {
        id: `notif_${params.txId}`,
        storeId: params.storeId,
        category: 'due' as NotificationCategory,
        title: 'Due Balance Adjusted',
        body: `Your due balance was adjusted by ${calc.appliedDelta >= 0 ? '+' : ''}৳${calc.appliedDelta}. New due: ৳${calc.nextDue}. Note: ${cleanNote}`.slice(0, 500),
        read: false,
        createdAt: serverTimestamp(),
      });

      return { nextDue: calc.nextDue, appliedDelta: calc.appliedDelta };
    });
    await sendStorePushNotification(params.storeId, `notif_${params.txId}`);
    return result;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${params.storeId}/transactions/${params.txId}`);
  }
}

export async function updateRestockOrderStatus(params: {
  storeId: string;
  orderId: string;
  status: RestockOrderStatus;
  notifId: string;
}): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'stores', params.storeId, 'restockOrders', params.orderId), {
      status: params.status,
    });
    const labels: Record<RestockOrderStatus, string> = {
      whatsapp_draft: 'Draft',
      confirmed: 'Confirmed',
      dispatched: 'Dispatched',
      cancelled: 'Cancelled',
    };
    batch.set(doc(db, 'stores', params.storeId, 'notifications', params.notifId), {
      id: params.notifId,
      storeId: params.storeId,
      category: 'order' as NotificationCategory,
      title: `Restock Order ${labels[params.status]}`,
      body: `Your restock order status has been updated to ${labels[params.status]}.`,
      read: false,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    await sendStorePushNotification(params.storeId, params.notifId);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${params.storeId}/restockOrders/${params.orderId}`);
  }
}

export async function sendStoreNotification(params: {
  storeId: string;
  notificationId: string;
  category: NotificationCategory;
  title: string;
  body: string;
}): Promise<void> {
  const path = `stores/${params.storeId}/notifications/${params.notificationId}`;
  try {
    await setDoc(doc(db, 'stores', params.storeId, 'notifications', params.notificationId), {
      id: params.notificationId,
      storeId: params.storeId,
      category: params.category,
      title: params.title.trim().slice(0, 120),
      body: params.body.trim().slice(0, 500),
      read: false,
      createdAt: serverTimestamp(),
    });
    await sendStorePushNotification(params.storeId, params.notificationId);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export class DirectSalePermissionError extends Error {
  readonly permissionDenied = true;
  constructor(message: string) {
    super(message);
    this.name = 'DirectSalePermissionError';
  }
}

export async function recordDirectSale(params: {
  adminUid: string;
  saleId: string;
  product: CatalogProduct;
  quantity: number;
  customerName: string;
  customerPhone: string;
  paymentMethod: string;
  note: string;
  deductGlobalSupply: boolean;
}): Promise<{ sale: DirectSale; duplicate: boolean }> {
  if (!FIRESTORE_ID_REGEX.test(params.saleId)) {
    throw new Error('Invalid direct sale ID.');
  }

  const inputCheck = validateDirectSaleInput({
    productId: params.product.id,
    productName: params.product.name,
    quantity: params.quantity,
    customerName: params.customerName,
    customerPhone: params.customerPhone,
    paymentMethod: params.paymentMethod,
    note: params.note,
    allowedPaymentMethods: PAYMENT_METHODS,
  });
  if (!inputCheck.ok) {
    throw new Error(inputCheck.error);
  }
  const fields = inputCheck.value;

  const saleRef = doc(db, 'directSales', params.saleId);
  const catalogRef = doc(db, 'catalog', fields.productId);

  try {
    const txResult = await runTransaction(db, async (tx) => {
      const existingSaleSnap = await tx.get(saleRef);
      if (existingSaleSnap.exists()) {
        // Idempotent retry (e.g. after network timeout): return existing sale without double-deducting stock
        return {
          duplicate: true as const,
          existingSale: mapDirectSaleDoc(
            existingSaleSnap.id,
            existingSaleSnap.data() as Record<string, unknown>
          ),
        };
      }

      // ALWAYS read the authoritative catalog document inside the transaction
      const catSnap = await tx.get(catalogRef);
      if (!catSnap.exists()) {
        throw new Error('Selected product no longer exists in the catalog.');
      }

      const catData = catSnap.data() as Record<string, unknown>;
      // STRICT: Always use authoritative Firestore customerPrice; NEVER fall back to wholesalePrice.
      const authoritativeCustomerPrice = parseAuthoritativeCustomerPrice(catData.customerPrice);
      const priceCheck = calculateDirectSaleTotal(fields.quantity, authoritativeCustomerPrice);
      if (!priceCheck.ok) {
        throw new Error(priceCheck.error);
      }

      const authoritativeNameRaw = String(catData.name ?? '').trim();
      if (!authoritativeNameRaw) {
        throw new Error('Selected product is missing a valid name in catalog.');
      }
      const authoritativeName = authoritativeNameRaw.slice(0, 120);

      const stockPlan = planDirectSaleStockDeduction({
        catalogExists: true,
        availableSupply: num(catData.availableSupply),
        quantity: fields.quantity,
        deductGlobalSupply: params.deductGlobalSupply,
      });
      if (!stockPlan.ok) {
        throw new Error(stockPlan.error);
      }

      const payload = {
        id: params.saleId,
        productId: fields.productId,
        productName: authoritativeName,
        quantity: fields.quantity,
        unitPrice: priceCheck.unitPrice,
        totalAmount: priceCheck.totalAmount,
        customerName: fields.customerName,
        customerPhone: fields.customerPhone,
        paymentMethod: fields.paymentMethod,
        note: fields.note,
        stockDeducted: stockPlan.stockDeducted,
        stockDeductedQty: stockPlan.stockDeductedQty,
        createdBy: params.adminUid,
        createdAt: serverTimestamp(),
      };

      tx.set(saleRef, payload);

      if (stockPlan.stockDeducted) {
        tx.update(catalogRef, {
          availableSupply: stockPlan.nextAvailableSupply,
          updatedAt: serverTimestamp(),
        });
      }

      return {
        duplicate: false as const,
        fallbackSale: {
          id: params.saleId,
          productId: fields.productId,
          productName: authoritativeName,
          quantity: fields.quantity,
          unitPrice: priceCheck.unitPrice,
          totalAmount: priceCheck.totalAmount,
          customerName: fields.customerName,
          customerPhone: fields.customerPhone,
          paymentMethod: fields.paymentMethod,
          note: fields.note,
          createdBy: params.adminUid,
          createdAt: null,
          stockDeducted: stockPlan.stockDeducted,
          stockDeductedQty: stockPlan.stockDeductedQty,
        } satisfies DirectSale,
      };
    });

    if (txResult.duplicate) {
      return { sale: txResult.existingSale, duplicate: true };
    }

    // Read back committed document to obtain the authoritative server createdAt timestamp
    try {
      const committedSnap = await getDoc(saleRef);
      if (committedSnap.exists()) {
        return {
          sale: mapDirectSaleDoc(
            committedSnap.id,
            committedSnap.data() as Record<string, unknown>
          ),
          duplicate: false,
        };
      }
    } catch {
      // If read-back fails transiently after commit, fall back cleanly to the validated payload
    }

    return { sale: txResult.fallbackSale, duplicate: false };
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      console.error('Direct sale permission denied:', err);
      throw new DirectSalePermissionError(
        'Missing or insufficient permissions to save to /directSales. Verify your Firestore rules include the updated /directSales block.'
      );
    }
    handleFirestoreError(err, OperationType.CREATE, `directSales/${params.saleId}`);
  }
}

export async function deleteDirectSale(saleId: string): Promise<{
  restoredQty: number;
  productMissing: boolean;
}> {
  if (!FIRESTORE_ID_REGEX.test(saleId)) {
    throw new Error('Invalid direct sale ID.');
  }

  const saleRef = doc(db, 'directSales', saleId);

  try {
    return await runTransaction(db, async (tx) => {
      const saleSnap = await tx.get(saleRef);
      if (!saleSnap.exists()) {
        throw new Error('This direct sale entry has already been removed.');
      }

      const saleData = saleSnap.data() as Record<string, unknown>;
      const restoreQty = resolveStockRestoreQty({
        stockDeducted: saleData.stockDeducted,
        stockDeductedQty: saleData.stockDeductedQty,
      });

      const productId = String(saleData.productId ?? '').trim();
      const canRestore = restoreQty > 0 && FIRESTORE_ID_REGEX.test(productId);
      const catalogRef = canRestore ? doc(db, 'catalog', productId) : null;
      const catSnap = catalogRef ? await tx.get(catalogRef) : null;

      tx.delete(saleRef);

      if (catalogRef && catSnap && catSnap.exists()) {
        const currentAvail = num((catSnap.data() as Record<string, unknown>).availableSupply);
        tx.update(catalogRef, {
          availableSupply: Math.max(0, currentAvail) + restoreQty,
          updatedAt: serverTimestamp(),
        });
        return { restoredQty: restoreQty, productMissing: false };
      }

      return { restoredQty: 0, productMissing: canRestore };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `directSales/${saleId}`);
  }
}

export function subscribeCorrectionRequests(
  stores: StoreAccount[],
  onChange: (requests: CorrectionRequest[]) => void,
  onError: (error: Error) => void,
  getStoreName?: (storeId: string) => string,
): Unsubscribe {
  const rowsByStore = new Map<string, CorrectionRequest[]>();
  const unsubscribers: Unsubscribe[] = [];
  let disposed = false;

  const revisionByStore = new Map<string, number>();
  const mapRows = async (store: StoreAccount, docs: QueryDocumentSnapshot[]) => {
    const fallbackName = getStoreName?.(store.storeId) || store.storeName;
    const revision = (revisionByStore.get(store.storeId) ?? 0) + 1;
    revisionByStore.set(store.storeId, revision);
    const mappedRows = await Promise.all(docs.map(async (d) => {
      const data = d.data() as Record<string, unknown>;
      const status: CorrectionRequest['status'] = data.status === 'approved' ? 'approved' : data.status === 'rejected' ? 'rejected' : 'pending';
      return {
        id: d.id,
        storeId: String(data.storeId ?? store.storeId),
        storeName: String(data.storeName ?? fallbackName),
        transactionId: String(data.transactionId ?? ''),
        transactionType: data.transactionType === 'damage' ? 'damage' as const : data.transactionType === 'supply' ? 'supply' as const : data.transactionType === 'payment' ? 'payment' as const : 'sale' as const,
        productId: String(data.productId ?? ''),
        productName: String(data.productName ?? ''),
        quantity: num(data.quantity),
        totalAmount: num(data.totalAmount),
        dueDelta: num(data.dueDelta),
        advanceUsed: num(data.advanceUsed),
        reason: String(data.reason ?? ''),
        status,
        createdAt: toDate(data.createdAt),
        reviewedAt: toOptionalDate(data.reviewedAt),
        reviewedBy: String(data.reviewedBy ?? ''),
        reviewNote: String(data.reviewNote ?? ''),
        correctionTransactionId: String(data.correctionTransactionId ?? ''),
        originalGlobalSupplyDeducted: data.transactionType === 'supply'
          ? await getDoc(doc(db, 'stores', store.storeId, 'transactions', String(data.transactionId ?? ''))).then((original) => {
              const value = original.exists() ? original.data().globalSupplyDeducted : undefined;
              return typeof value === 'boolean' ? value : undefined;
            })
          : undefined,
      };
    }));
    if (revisionByStore.get(store.storeId) !== revision) return;
    rowsByStore.set(store.storeId, mappedRows);
    onChange([...rowsByStore.values()].flat().sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()));
  };

  stores.filter((s) => !s.isArchived).forEach((store) => {
    const colRef = collection(db, 'stores', store.storeId, 'correctionRequests');
    let fallbackUnsub: Unsubscribe | null = null;
    const primaryUnsub = onSnapshot(
      query(colRef, where('storeId', '==', store.storeId), orderBy('createdAt', 'desc'), limit(100)),
      (snap) => { void mapRows(store, snap.docs).catch(onError); },
      (error) => {
        if (!disposed && isMissingIndexError(error)) {
          fallbackUnsub = onSnapshot(
            query(colRef, where('storeId', '==', store.storeId), limit(100)),
            (snap) => { void mapRows(store, snap.docs).catch(onError); },
            (fbError) => onError(fbError),
          );
          return;
        }
        onError(error);
      },
    );
    unsubscribers.push(() => {
      primaryUnsub();
      fallbackUnsub?.();
    });
  });

  return () => {
    disposed = true;
    unsubscribers.forEach((unsubscribe) => unsubscribe());
  };
}

export function subscribeRestockOrders(
  stores: StoreAccount[],
  onChange: (orders: RestockOrder[]) => void,
  onError: (error: Error) => void,
  getStoreName?: (storeId: string) => string,
): Unsubscribe {
  const rowsByStore = new Map<string, RestockOrder[]>();
  const unsubscribers: Unsubscribe[] = [];
  let disposed = false;

  const mapRows = (store: StoreAccount, docs: QueryDocumentSnapshot[]) => {
    const storeName = getStoreName?.(store.storeId) || store.storeName;
    rowsByStore.set(store.storeId, docs.map((d) => ({
      ...mapOrderDoc(d.id, d.data() as Record<string, unknown>),
      storeName,
    })));
    onChange([...rowsByStore.values()].flat().sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()));
  };

  stores.filter((s) => !s.isArchived).forEach((store) => {
    const colRef = collection(db, 'stores', store.storeId, 'restockOrders');
    let fallbackUnsub: Unsubscribe | null = null;
    const primaryUnsub = onSnapshot(
      query(colRef, where('storeId', '==', store.storeId), orderBy('createdAt', 'desc'), limit(100)),
      (snap) => mapRows(store, snap.docs),
      (error) => {
        if (!disposed && isMissingIndexError(error)) {
          fallbackUnsub = onSnapshot(
            query(colRef, where('storeId', '==', store.storeId), limit(100)),
            (snap) => mapRows(store, snap.docs),
            (fbError) => onError(fbError),
          );
          return;
        }
        onError(error);
      },
    );
    unsubscribers.push(() => {
      primaryUnsub();
      fallbackUnsub?.();
    });
  });

  return () => {
    disposed = true;
    unsubscribers.forEach((unsubscribe) => unsubscribe());
  };
}

export async function fetchCorrectionRequests(stores: StoreAccount[]): Promise<CorrectionRequest[]> {
  const rows = await Promise.all(stores.map(async (store) => {
    const snap = await getDocs(collection(db, 'stores', store.storeId, 'correctionRequests'));
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const status: CorrectionRequest['status'] = data.status === 'approved' ? 'approved' : data.status === 'rejected' ? 'rejected' : 'pending';
      return {
        id: d.id,
        storeId: String(data.storeId ?? store.storeId),
        storeName: String(data.storeName ?? store.storeName),
        transactionId: String(data.transactionId ?? ''),
        transactionType: data.transactionType === 'damage' ? 'damage' as const : data.transactionType === 'supply' ? 'supply' as const : data.transactionType === 'payment' ? 'payment' as const : 'sale' as const,
        productId: String(data.productId ?? ''),
        productName: String(data.productName ?? ''),
        quantity: num(data.quantity),
        totalAmount: num(data.totalAmount),
        dueDelta: num(data.dueDelta),
        advanceUsed: num(data.advanceUsed),
        reason: String(data.reason ?? ''),
        status,
        createdAt: toDate(data.createdAt),
        reviewedAt: toOptionalDate(data.reviewedAt),
        reviewedBy: String(data.reviewedBy ?? ''),
        reviewNote: String(data.reviewNote ?? ''),
        correctionTransactionId: String(data.correctionTransactionId ?? ''),
      };
    });
  }));
  return rows.flat().sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export async function reviewCorrectionRequest(params: {
  adminUid: string;
  request: CorrectionRequest;
  decision: 'approved' | 'rejected';
  note: string;
  legacySupplyDeducted?: boolean;
}): Promise<void> {
  const { request, decision } = params;
  const note = params.note.trim().slice(0, 500);
  if (decision === 'rejected' && note.length < 3) throw new Error('Please add a short reason for rejecting this request.');
  const requestRef = doc(db, 'stores', request.storeId, 'correctionRequests', request.id);
  const notificationRef = doc(db, 'stores', request.storeId, 'notifications', `notif_correction_${request.id}`);
  if (decision === 'rejected') {
    await runTransaction(db, async (tx) => {
      const requestSnap = await tx.get(requestRef);
      if (!requestSnap.exists() || requestSnap.data().status !== 'pending') {
        throw new Error('This request is no longer pending.');
      }
      tx.update(requestRef, {
        status: 'rejected',
        reviewedAt: serverTimestamp(),
        reviewedBy: params.adminUid,
        reviewNote: note,
      });
      tx.set(notificationRef, {
        id: `notif_correction_${request.id}`,
        storeId: request.storeId,
        category: 'correction' as NotificationCategory,
        title: 'Correction Request Rejected',
        body: `Your ${request.transactionType} correction request was rejected. Note: ${note}`.slice(0, 500),
        read: false,
        createdAt: serverTimestamp(),
      });
    });
    await sendStorePushNotification(request.storeId, `notif_correction_${request.id}`);
    return;
  }

  const storeRef = doc(db, 'stores', request.storeId);
  const originalRef = doc(db, 'stores', request.storeId, 'transactions', request.transactionId);
  const correctionId = `correction_${request.id}`;
  const correctionRef = doc(db, 'stores', request.storeId, 'transactions', correctionId);
  const isPayment = request.transactionType === 'payment';
  const paymentId = isPayment && request.transactionId.startsWith('paytx_')
    ? request.transactionId.slice('paytx_'.length)
    : '';
  if (isPayment && !paymentId) throw new Error('Invalid payment transaction reference.');
  const paymentRef = isPayment ? doc(db, 'stores', request.storeId, 'payments', paymentId) : null;
  const inventoryRef = request.productId
    ? doc(db, 'stores', request.storeId, 'inventory', request.productId)
    : null;

  try {
    let financialPreflightUpdatedAt: Timestamp | null = null;
    if (request.transactionType === 'sale' || isPayment) {
      const [preflightOriginal, preflightStore] = await Promise.all([getDoc(originalRef), getDoc(storeRef)]);
      if (!preflightOriginal.exists() || !preflightStore.exists()) throw new Error('Original transaction or store record is missing.');
      const originalCreatedAt = preflightOriginal.data().createdAt;
      if (!(originalCreatedAt instanceof Timestamp)) throw new Error('Original transaction date is unavailable. Admin must reconcile this request manually.');
      const [laterTransactions, laterPayments] = await Promise.all([
        getDocs(query(collection(db, 'stores', request.storeId, 'transactions'), where('storeId', '==', request.storeId), where('createdAt', '>=', originalCreatedAt), limit(200))),
        getDocs(query(collection(db, 'stores', request.storeId, 'payments'), where('storeId', '==', request.storeId), where('createdAt', '>=', originalCreatedAt), limit(200))),
      ]);
      const hasLaterTransactions = laterTransactions.docs.some((entry) => entry.id !== request.transactionId);
      const hasOtherPayments = laterPayments.docs.some((entry) => !isPayment || entry.id !== paymentId);
      if (hasLaterTransactions || hasOtherPayments) {
        throw new Error('This transaction has later ledger activity. Admin must reconcile the balance manually before approving.');
      }
      const updatedAt = preflightStore.data().updatedAt;
      financialPreflightUpdatedAt = updatedAt instanceof Timestamp ? updatedAt : null;
      if (!financialPreflightUpdatedAt) throw new Error('Store ledger timestamp is unavailable. Please retry.');
    }

    await runTransaction(db, async (tx) => {
      const [requestSnap, originalSnap, storeSnap, correctionSnap] = await Promise.all([
        tx.get(requestRef), tx.get(originalRef), tx.get(storeRef), tx.get(correctionRef),
      ]);
      if (!requestSnap.exists() || requestSnap.data().status !== 'pending') throw new Error('This request is no longer pending.');
      if (!originalSnap.exists() || !storeSnap.exists()) throw new Error('Required original ledger data is missing.');
      if (correctionSnap.exists()) throw new Error('A correction record already exists for this request.');

      const original = originalSnap.data() as Record<string, unknown>;
      const store = storeSnap.data() as Record<string, unknown>;
      const qty = Number(original.quantity ?? 0);
      const amount = Number(original.totalAmount ?? 0);
      if (
        original.storeId !== request.storeId ||
        original.type !== request.transactionType ||
        String(original.productId ?? '') !== request.productId ||
        qty !== request.quantity ||
        amount !== request.totalAmount
      ) {
        throw new Error('Request details do not match the original transaction.');
      }

      let storeUpdate: Record<string, unknown>;
      let inventoryUpdate: Record<string, unknown> | null = null;
      let correctionDueDelta = 0;
      let correctionAmount = 0;
      let restoreGlobalSupply = false;
      let globalSupplyRestoreAmount = 0;
      let correctionProductName = String(original.productName ?? request.productName);
      let arrangement: PaymentArrangement =
        original.paymentArrangement === 'partial_advance' || original.paymentArrangement === 'prepaid'
          ? original.paymentArrangement
          : 'pay_after_sale';

      if (request.transactionType === 'sale' || isPayment) {
        const currentUpdatedAt = store.updatedAt;
        if (!(currentUpdatedAt instanceof Timestamp) || !financialPreflightUpdatedAt || currentUpdatedAt.toMillis() !== financialPreflightUpdatedAt.toMillis()) {
          throw new Error('Store ledger changed while this request was being checked. Refresh and review again.');
        }
      }

      if (request.transactionType === 'payment') {
        if (!paymentRef) throw new Error('Payment record reference is missing.');
        const paymentSnap = await tx.get(paymentRef);
        if (!paymentSnap.exists()) throw new Error('Original payment record is missing.');
        const payment = paymentSnap.data() as Record<string, unknown>;
        const paymentAmount = num(payment.amount);
        const previousDue = num(payment.previousDue);
        const remainingDue = num(payment.remainingDue);
        const appliedToDue = Math.max(0, previousDue - remainingDue);
        const excessAdvance = Math.max(0, paymentAmount - appliedToDue);
        if (paymentAmount !== amount || num(store.outstandingDue) !== remainingDue) {
          throw new Error('Payment balance has changed. Admin must reconcile this payment manually.');
        }
        if (num(store.totalPaymentsReceived) < paymentAmount || num(store.advanceBalance) < excessAdvance) {
          throw new Error('Current payment totals do not support this reversal.');
        }
        storeUpdate = {
          outstandingDue: previousDue,
          advanceBalance: num(store.advanceBalance) - excessAdvance,
          totalPaymentsReceived: num(store.totalPaymentsReceived) - paymentAmount,
          updatedAt: serverTimestamp(),
        };
        correctionDueDelta = appliedToDue;
        correctionAmount = paymentAmount;
        correctionProductName = 'Payment Reversal';
      } else {
        if (!inventoryRef) throw new Error('Product inventory reference is missing.');
        const inventorySnap = await tx.get(inventoryRef);
        if (!inventorySnap.exists()) throw new Error('Product inventory record is missing.');
        const inventory = inventorySnap.data() as Record<string, unknown>;
        const currentStock = num(inventory.currentStock);
        if (!Number.isInteger(qty) || qty <= 0) throw new Error('Invalid transaction quantity.');

        if (request.transactionType === 'sale') {
          const dueDelta = num(original.dueDelta);
          const advanceUsed = num(original.advanceUsed);
          if (num(inventory.totalSold) < qty || num(store.totalSold) < qty || num(store.totalSalesAmount) < amount) {
            throw new Error('Current totals no longer support reversing this sale.');
          }
          if (num(store.outstandingDue) < dueDelta) {
            throw new Error('Sale due has already been settled. Admin must reconcile the balance manually.');
          }
          storeUpdate = {
            totalStock: num(store.totalStock) + qty,
            totalSold: num(store.totalSold) - qty,
            totalSalesAmount: num(store.totalSalesAmount) - amount,
            outstandingDue: num(store.outstandingDue) - dueDelta,
            advanceBalance: num(store.advanceBalance) + advanceUsed,
            updatedAt: serverTimestamp(),
          };
          inventoryUpdate = { currentStock: currentStock + qty, totalSold: num(inventory.totalSold) - qty, updatedAt: serverTimestamp() };
          correctionDueDelta = -dueDelta;
          correctionAmount = amount;
          correctionProductName = `Sale Reversal · ${request.productName}`;
        } else if (request.transactionType === 'damage') {
          if (num(inventory.totalDamaged) < qty || num(store.totalDamaged) < qty) {
            throw new Error('Current damage totals no longer support this correction.');
          }
          storeUpdate = {
            totalStock: num(store.totalStock) + qty,
            totalDamaged: num(store.totalDamaged) - qty,
            updatedAt: serverTimestamp(),
          };
          inventoryUpdate = { currentStock: currentStock + qty, totalDamaged: num(inventory.totalDamaged) - qty, updatedAt: serverTimestamp() };
          correctionProductName = `Damage Reversal · ${request.productName}`;
        } else {
          if (currentStock < qty || num(inventory.totalSupplied) < qty || num(store.totalSupplied) < qty || num(store.totalStock) < qty) {
            throw new Error('Supplied units are no longer fully available. Admin must reconcile stock manually.');
          }
          const effectiveGlobalSupplyDeducted = typeof original.globalSupplyDeducted === 'boolean'
            ? original.globalSupplyDeducted
            : params.legacySupplyDeducted;
          if (typeof effectiveGlobalSupplyDeducted !== 'boolean') {
            throw new Error('Select whether central stock was deducted before approving this older supply record.');
          }
          if (typeof original.globalSupplyDeducted !== 'boolean' && note.length < 3) {
            throw new Error('Add a reconciliation note explaining the evidence for this older supply record.');
          }
          if (effectiveGlobalSupplyDeducted) {
            const catalogSnap = await tx.get(doc(db, 'catalog', request.productId));
            if (!catalogSnap.exists()) throw new Error('Central catalog product is missing; manual stock reconciliation is required.');
            const catalogData = catalogSnap.data() as Record<string, unknown>;
            globalSupplyRestoreAmount = num(catalogData.availableSupply);
            restoreGlobalSupply = true;
          }
          storeUpdate = {
            totalStock: num(store.totalStock) - qty,
            totalSupplied: num(store.totalSupplied) - qty,
            updatedAt: serverTimestamp(),
          };
          inventoryUpdate = { currentStock: currentStock - qty, totalSupplied: num(inventory.totalSupplied) - qty, updatedAt: serverTimestamp() };
          correctionProductName = `Supply Reversal · ${request.productName}`;
        }
      }

      tx.update(storeRef, storeUpdate);
      if (inventoryUpdate && inventoryRef) tx.update(inventoryRef, inventoryUpdate);
      if (restoreGlobalSupply) tx.update(doc(db, 'catalog', request.productId), { availableSupply: globalSupplyRestoreAmount + qty, updatedAt: serverTimestamp() });
      const legacySupplyAudit = request.transactionType === 'supply' && typeof original.globalSupplyDeducted !== 'boolean'
        ? ` Central stock previously deducted: ${params.legacySupplyDeducted ? 'Yes' : 'No'}. Admin reconciliation: ${note}`
        : '';
      tx.set(correctionRef, {
        id: correctionId, storeId: request.storeId, type: 'correction',
        productId: request.productId, productName: correctionProductName.slice(0, 120),
        quantity: qty, unitPrice: num(original.unitPrice), totalAmount: correctionAmount,
        dueDelta: correctionDueDelta, advanceUsed: 0, paymentArrangement: arrangement,
        note: `Approved correction for ${request.transactionType} ${request.transactionId}. Reason: ${request.reason}.${legacySupplyAudit}`.slice(0, 300),
        createdBy: params.adminUid, createdAt: serverTimestamp(),
      });
      tx.update(requestRef, {
        status: 'approved', reviewedAt: serverTimestamp(), reviewedBy: params.adminUid,
        reviewNote: (request.transactionType === 'supply' && typeof original.globalSupplyDeducted !== 'boolean'
          ? `Central stock previously deducted: ${params.legacySupplyDeducted ? 'Yes' : 'No'}. ${note}`
          : note).slice(0, 500), correctionTransactionId: correctionId,
      });
      tx.set(notificationRef, {
        id: `notif_correction_${request.id}`,
        storeId: request.storeId,
        category: 'correction' as NotificationCategory,
        title: 'Correction Request Approved',
        body: `Your ${request.transactionType} correction request was approved. The correction has been recorded in your ledger.`.slice(0, 500),
        read: false,
        createdAt: serverTimestamp(),
      });
    });
    await sendStorePushNotification(request.storeId, `notif_correction_${request.id}`);
  } catch (err) {
    if (err instanceof Error && /no longer pending|missing|already exists|do not match|Invalid transaction|totals|settled|later ledger activity|date is unavailable|ledger changed|timestamp is unavailable|fully available|balance has changed|payment record|payment transaction reference|Select whether central stock was deducted|reconciliation note/.test(err.message)) throw err;
    handleFirestoreError(err, OperationType.WRITE, `stores/${request.storeId}/correctionRequests/${request.id}`);
  }
}
