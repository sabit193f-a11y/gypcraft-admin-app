import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  Banknote,
  ClipboardCheck,
  BarChart3,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Package,
  ShoppingBag,
  Settings,
  Store,
  Truck,
  X,
} from 'lucide-react';
import { AdminAuthScreen } from './components/AdminAuthScreen';
import { AdminPinGate } from './components/AdminPinGate';
import { BrandLogo } from './components/BrandLogo';
import { DirectSalesView } from './components/DirectSalesView';
import { CorrectionApprovalsView } from './components/CorrectionApprovalsView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OverviewView } from './components/OverviewView';
import { OfflineBanner } from './components/OfflineBanner';
import { PaymentsView } from './components/PaymentsView';
import { ProductsView } from './components/ProductsView';
import { ReportsView } from './components/ReportsView';
import { StoresView } from './components/StoresView';
import { SupplyView } from './components/SupplyView';
import { SettingsView } from './components/SettingsView';
import { ToastStack } from './components/Toast';
import {
  archiveDisabledStores,
  subscribeCorrectionRequests,
  subscribeDirectSales,
  subscribeRestockOrders,
  subscribeStoreLedgers,
  fetchAggregatedLedger,
  fetchDirectSales,
  subscribeArchivedStores,
  subscribeCatalog,
  subscribeStores,
  verifyAdminAccess,
  reviewCorrectionRequest,
  type DirectSaleCursor,
} from './services/adminService';
import { showLocalAdminNotification, subscribeForegroundAdminMessages } from './services/messaging';
import { auth, testConnection } from './services/firebase';
import type {
  AdminMember,
  AdminTab,
  CatalogProduct,
  CorrectionRequest,
  DirectSale,
  RestockOrder,
  StoreAccount,
  StoreInventoryItem,
  StorePayment,
  StoreTransaction,
  ToastMessage,
} from './types/models';
import { generateIdempotencyKey } from './utils/adminLedger';

const NAV_ITEMS: { id: AdminTab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'stores', label: 'Stores', icon: Store },
  { id: 'products', label: 'Products', icon: Package },
  { id: 'supply', label: 'Supply', icon: Truck },
  { id: 'payments', label: 'Payments', icon: Banknote },
  { id: 'corrections', label: 'Correction Requests', icon: ClipboardCheck },
  { id: 'direct-sales', label: 'Direct Sales', icon: ShoppingBag },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [adminMember, setAdminMember] = useState<AdminMember | null>(null);
  const [revokedSelf, setRevokedSelf] = useState(false);
  const [verifyingAdmin, setVerifyingAdmin] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return window.localStorage.getItem('gypcraft-admin-theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem('gypcraft-admin-theme', theme);
    } catch {
      // Theme still applies for the current session if storage is unavailable.
    }
  }, [theme]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [preselectedStoreId, setPreselectedStoreId] = useState<string | undefined>(undefined);

  // Live Firestore state
  const [stores, setStores] = useState<StoreAccount[]>([]);
  const [archivedStores, setArchivedStores] = useState<StoreAccount[]>([]);
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [transactions, setTransactions] = useState<StoreTransaction[]>([]);
  const [payments, setPayments] = useState<StorePayment[]>([]);
  const [restockOrders, setRestockOrders] = useState<RestockOrder[]>([]);
  const [correctionRequests, setCorrectionRequests] = useState<CorrectionRequest[]>([]);
  const [correctionLoading, setCorrectionLoading] = useState(false);
  const [inventoriesByStore, setInventoriesByStore] = useState<Record<string, StoreInventoryItem[]>>({});
  const [directSales, setDirectSales] = useState<DirectSale[]>([]);
  const [directRulesMissing, setDirectRulesMissing] = useState(false);
  const [directSalesLoading, setDirectSalesLoading] = useState(false);
  const [directSalesHasMore, setDirectSalesHasMore] = useState(false);
  const [directSalesLoadingMore, setDirectSalesLoadingMore] = useState(false);
  const [directSalesCursor, setDirectSalesCursor] = useState<DirectSaleCursor | null>(null);
  const directSalesLoadedOlderRef = useRef(false);
  const archiveInFlightRef = useRef<Set<string>>(new Set());
  const storesRef = useRef<StoreAccount[]>([]);
  const storeNameByIdRef = useRef<Map<string, string>>(new Map());
  const notifiedAdminEventsRef = useRef<Set<string>>(new Set());
  const [ledgerLoading, setLedgerLoading] = useState(false);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const showToast = useCallback((kind: ToastMessage['kind'], text: string) => {
    const id = generateIdempotencyKey('toast');
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Validate Firestore connectivity once on startup
  useEffect(() => {
    void testConnection();
  }, []);

  // Auth listener + read-only /admins/{uid} authorization check
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAdminMember(null);
      setRevokedSelf(false);
      if (!nextUser) {
        setAuthReady(true);
        return;
      }
      setVerifyingAdmin(true);
      try {
        const check = await verifyAdminAccess(nextUser.uid);
        setRevokedSelf(check.revoked);
        setAdminMember(check.allowed ? check.member : null);
      } catch (err) {
        console.error('Admin verification failed:', err);
        showToast('error', 'Could not verify admin permissions.');
        setAdminMember(null);
      } finally {
        setVerifyingAdmin(false);
        setAuthReady(true);
      }
    });
    return unsub;
  }, [showToast]);

  // Attach real-time listeners only after admin authorization is confirmed
  useEffect(() => {
    if (!adminMember) {
      setStores([]);
      setArchivedStores([]);
      setProducts([]);
      setTransactions([]);
      setPayments([]);
      setRestockOrders([]);
      setCorrectionRequests([]);
      setInventoriesByStore({});
      setDirectSales([]);
      setDirectSalesHasMore(false);
      setDirectSalesCursor(null);
      setDirectRulesMissing(false);
      directSalesLoadedOlderRef.current = false;
      notifiedAdminEventsRef.current.clear();
      return;
    }

    let storesInitialLoaded = false;
    const unsubStores = subscribeStores(
      (rows) => {
        storesRef.current = rows;
        const nameMap = new Map<string, string>();
        rows.forEach((st) => nameMap.set(st.storeId, st.storeName));
        storeNameByIdRef.current = nameMap;
        setStores(rows);

        if (!storesInitialLoaded) {
          rows.forEach((store) => notifiedAdminEventsRef.current.add(`store:${store.storeId}`));
          storesInitialLoaded = true;
        } else {
          for (const store of rows) {
            const eventKey = `store:${store.storeId}`;
            if (!notifiedAdminEventsRef.current.has(eventKey)) {
              notifiedAdminEventsRef.current.add(eventKey);
              const title = 'New Store Registration';
              const body = `New store registered: ${store.storeName}.`;
              showToast('info', body);
              showLocalAdminNotification(title, body, eventKey);
            }
          }
        }
      },
      (err) => showToast('error', err.message)
    );
    const unsubArchivedStores = subscribeArchivedStores(
      (rows) => setArchivedStores(rows),
      (err) => showToast('error', err.message)
    );
    const unsubCatalog = subscribeCatalog(
      (rows) => setProducts(rows),
      (err) => showToast('error', err.message)
    );

    let unsubForeground: (() => void) | null = null;
    void subscribeForegroundAdminMessages(({ title, body, tag }) => {
      const eventKey = tag ? `fcm:${tag}` : `fcm:${title}:${body}`;
      if (notifiedAdminEventsRef.current.has(eventKey)) return;
      notifiedAdminEventsRef.current.add(eventKey);
      showToast('info', `${title}: ${body}`);
    }).then((unsub) => {
      unsubForeground = unsub;
    });

    return () => {
      unsubStores();
      unsubArchivedStores();
      unsubCatalog();
      unsubForeground?.();
    };
  }, [adminMember, showToast]);

  const activeStoresKey = stores
    .filter((s) => !s.isArchived)
    .map((s) => s.storeId)
    .sort()
    .join(',');

  useEffect(() => {
    if (!adminMember || !activeStoresKey) {
      setCorrectionRequests([]);
      setCorrectionLoading(false);
      return;
    }
    setCorrectionLoading(true);
    let receivedInitialSnapshot = false;
    const unsubscribe = subscribeCorrectionRequests(
      storesRef.current,
      (rows) => {
        setCorrectionRequests(rows);
        if (!receivedInitialSnapshot) {
          rows.forEach((request) =>
            notifiedAdminEventsRef.current.add(`correction:${request.storeId}:${request.id}`)
          );
          receivedInitialSnapshot = true;
          setCorrectionLoading(false);
          return;
        }
        for (const request of rows) {
          const eventKey = `correction:${request.storeId}:${request.id}`;
          if (!notifiedAdminEventsRef.current.has(eventKey)) {
            notifiedAdminEventsRef.current.add(eventKey);
            if (request.status === 'pending') {
              const title = 'New Correction Request';
              const body = `New correction request from ${request.storeName}.`;
              showToast('info', body);
              showLocalAdminNotification(title, body, eventKey);
            }
          }
        }
      },
      (err) => {
        setCorrectionLoading(false);
        showToast('error', err.message || 'Could not load correction requests.');
      },
      (storeId) => storeNameByIdRef.current.get(storeId) ?? '',
    );
    return unsubscribe;
  }, [adminMember?.uid, activeStoresKey, showToast]);

  useEffect(() => {
    if (!adminMember || !activeStoresKey) {
      setRestockOrders([]);
      return;
    }
    let receivedInitialSnapshot = false;
    const unsubscribe = subscribeRestockOrders(
      storesRef.current,
      (rows) => {
        setRestockOrders(rows);
        if (!receivedInitialSnapshot) {
          rows.forEach((order) =>
            notifiedAdminEventsRef.current.add(`restock:${order.storeId}:${order.id}`)
          );
          receivedInitialSnapshot = true;
          return;
        }
        for (const order of rows) {
          const eventKey = `restock:${order.storeId}:${order.id}`;
          if (!notifiedAdminEventsRef.current.has(eventKey)) {
            notifiedAdminEventsRef.current.add(eventKey);
            const title = 'New Restock Order';
            const body = `New restock order from ${order.storeName}.`;
            showToast('info', body);
            showLocalAdminNotification(title, body, eventKey);
          }
        }
      },
      (err) => showToast('error', err.message || 'Could not load restock orders.'),
      (storeId) => storeNameByIdRef.current.get(storeId) ?? '',
    );
    return unsubscribe;
  }, [adminMember?.uid, activeStoresKey, showToast]);

  useEffect(() => {
    if (!adminMember || !activeStoresKey) {
      setTransactions([]);
      setPayments([]);
      setInventoriesByStore({});
      setLedgerLoading(false);
      return;
    }
    setLedgerLoading(true);
    const unsubscribe = subscribeStoreLedgers(storesRef.current, {
      getStoreName: (storeId) => storeNameByIdRef.current.get(storeId) ?? '',
      onData: (data) => {
        setTransactions(data.transactions);
        setPayments(data.payments);
        setInventoriesByStore(data.inventoriesByStore);
        setLedgerLoading(false);
      },
      onNewTransaction: (tx) => {
        if (tx.type === 'sale') {
          const eventKey = `sale:${tx.storeId}:${tx.id}`;
          if (!notifiedAdminEventsRef.current.has(eventKey)) {
            notifiedAdminEventsRef.current.add(eventKey);
            const title = 'New Store Sale';
            const body = `${tx.storeName || tx.storeId} · ${tx.productName || 'Product'} x${tx.quantity}`;
            showToast('info', body);
            showLocalAdminNotification(title, body, eventKey);
          }
        }
      },
      onError: (err) => {
        setLedgerLoading(false);
        showToast('error', err.message || 'Failed to sync store ledgers.');
      },
    });
    return unsubscribe;
  }, [adminMember?.uid, activeStoresKey, showToast]);

  // Move disabled stores into Archive as soon as their status update reaches the live listener.
  useEffect(() => {
    if (!adminMember || stores.length === 0) return;

    const runArchiveCheck = () => {
      const candidates = stores.filter(
        (store) =>
          store.accountStatus === 'disabled' &&
          !archiveInFlightRef.current.has(store.storeId)
      );
      if (candidates.length === 0) return;

      candidates.forEach((store) => archiveInFlightRef.current.add(store.storeId));
      void archiveDisabledStores(candidates)
        .then((ids) => {
          if (ids.length > 0) {
            showToast('info', `${ids.length} disabled store(s) moved to Archive.`);
          }
        })
        .catch((err) => {
          showToast('error', err instanceof Error ? err.message : 'Store archive failed. Original data was kept.');
        })
        .finally(() => {
          candidates.forEach((store) => archiveInFlightRef.current.delete(store.storeId));
        });
    };

    runArchiveCheck();
    const retryInterval = window.setInterval(runArchiveCheck, 60 * 60 * 1000);
    return () => window.clearInterval(retryInterval);
  }, [adminMember, stores, showToast]);

  const loadDirectSales = useCallback(async () => {
    if (!adminMember) return;
    setDirectSalesLoading(true);
    try {
      const res = await fetchDirectSales({ pageSize: 200 });
      setDirectSales(res.sales);
      setDirectRulesMissing(res.rulesMissing);
      setDirectSalesHasMore(res.hasMore);
      setDirectSalesCursor(res.nextCursor);
      directSalesLoadedOlderRef.current = false;
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to load direct sales.');
    } finally {
      setDirectSalesLoading(false);
    }
  }, [adminMember, showToast]);

  const loadMoreDirectSales = useCallback(async () => {
    if (!adminMember || !directSalesCursor || directSalesLoadingMore) return;
    setDirectSalesLoadingMore(true);
    try {
      const res = await fetchDirectSales({ pageSize: 200, cursor: directSalesCursor });
      directSalesLoadedOlderRef.current = true;
      setDirectSales((prev) => {
        const seen = new Set(prev.map((s) => s.id));
        const extra = res.sales.filter((s) => !seen.has(s.id));
        return [...prev, ...extra];
      });
      setDirectSalesHasMore(res.hasMore);
      setDirectSalesCursor(res.nextCursor);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to load older direct sales.');
    } finally {
      setDirectSalesLoadingMore(false);
    }
  }, [adminMember, directSalesCursor, directSalesLoadingMore, showToast]);

  const refreshLedger = useCallback(async () => {
    if (!adminMember) return;
    setLedgerLoading(true);
    try {
      const [agg] = await Promise.all([
        fetchAggregatedLedger(stores),
        loadDirectSales(),
      ]);
      setTransactions(agg.transactions);
      setPayments(agg.payments);
      setInventoriesByStore(agg.inventoriesByStore);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to sync store ledgers.');
    } finally {
      setLedgerLoading(false);
    }
  }, [adminMember, stores, loadDirectSales, showToast]);

  // Live subscribe to directSales (latest page) while preserving manually loaded older pages
  useEffect(() => {
    if (!adminMember) return;
    setDirectSalesLoading(true);
    const unsubscribe = subscribeDirectSales({
      pageSize: 200,
      onData: (res) => {
        setDirectRulesMissing(res.rulesMissing);
        if (!directSalesLoadedOlderRef.current) {
          setDirectSales(res.sales);
          setDirectSalesHasMore(res.hasMore);
          setDirectSalesCursor(res.nextCursor);
        } else {
          setDirectSales((prev) => {
            const incomingIds = new Set(res.sales.map((s) => s.id));
            const older = prev.filter((s) => !incomingIds.has(s.id));
            return [...res.sales, ...older];
          });
        }
        setDirectSalesLoading(false);
      },
      onError: (err) => {
        setDirectSalesLoading(false);
        showToast('error', err.message || 'Failed to load direct sales.');
      },
    });
    return unsubscribe;
  }, [adminMember?.uid, showToast]);

  const pendingCorrectionsCount = correctionRequests.filter((r) => r.status === 'pending').length;

  const navigateTab = (tab: AdminTab, storeId?: string) => {
    setPreselectedStoreId(storeId);
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      setAdminMember(null);
      setActiveTab('overview');
    } catch {
      showToast('error', 'Failed to sign out.');
    }
  };

  if (!authReady || verifyingAdmin) {
    return (
      <div className="min-h-dvh bg-[#FAF7F2] flex flex-col items-center justify-center gap-3 p-6">
        <BrandLogo size="lg" />
        <div className="flex items-center gap-2 text-sm text-[#5A665F]">
          <Loader2 className="w-4 h-4 animate-spin text-[#1B4332]" />
          <span>Verifying GypCraft Admin access…</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <ErrorBoundary>
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
        <AdminAuthScreen />
      </ErrorBoundary>
    );
  }

  if (!adminMember) {
    return (
      <ErrorBoundary>
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
        <AdminAuthScreen
          unauthorizedUser={{ uid: user.uid, email: user.email, revoked: revokedSelf }}
          onSignOut={handleLogout}
        />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <AdminPinGate uid={user.uid} onSignOut={() => void handleLogout()}>
      <div className="min-h-dvh bg-[#FAF7F2] text-[#1A241E] flex">
        <ToastStack toasts={toasts} onDismiss={dismissToast} />

        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex fixed inset-y-0 left-0 w-64 bg-white border-r border-[#E5DDD0] flex-col p-5 z-30">
          <div className="flex items-center gap-3 px-1 pb-6 border-b border-[#EFEAE0]">
            <BrandLogo size="sm" />
            <div className="min-w-0">
              <p className="font-display text-lg font-semibold text-[#1B4332] leading-tight truncate">
                GypCraft
              </p>
              <p className="text-[11px] text-[#5A665F] leading-tight">Admin Console</p>
            </div>
          </div>

          <nav aria-label="Admin navigation" className="flex-1 py-5 space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTab(item.id)}
                  className={`w-full min-h-[42px] px-3.5 rounded-xl flex items-center gap-3 text-sm transition-colors ${
                    active
                      ? 'bg-[#E8F0EC] text-[#1B4332] font-semibold'
                      : 'text-[#5A665F] hover:bg-[#FAF7F2] hover:text-[#1A241E] font-medium'
                  }`}
                >
                  <Icon className="w-[18px] h-[18px] shrink-0" strokeWidth={active ? 2.2 : 1.8} />
                  <span className="truncate whitespace-nowrap flex-1 text-left">{item.label}</span>
                  {item.id === 'corrections' && pendingCorrectionsCount > 0 && (
                    <span
                      aria-label={`${pendingCorrectionsCount} pending`}
                      className="min-w-[20px] h-5 px-1.5 rounded-full bg-amber-500 text-white text-[11px] font-bold inline-flex items-center justify-center tabular-nums shrink-0"
                    >
                      {pendingCorrectionsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="pt-4 border-t border-[#EFEAE0] space-y-3">
            <div className="px-2">
              <p className="text-xs font-semibold text-[#1A241E] truncate">
                {user.email || adminMember.email || 'Administrator'}
              </p>
              <p className="text-[11px] text-[#5A665F] capitalize">
                {adminMember.role.replace('_', ' ')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="w-full min-h-[40px] px-3 rounded-xl border border-[#E5DDD0] text-sm font-medium text-[#5A665F] hover:text-[#B42318] hover:border-[#F2C9C5] hover:bg-[#FEF4F3] transition-colors flex items-center justify-center gap-2"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </aside>

        {/* Mobile Slide-Out Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden fixed inset-0 z-50 flex">
            <div
              className="fixed inset-0 bg-black/40"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <div className="relative w-72 max-w-[82vw] bg-white h-full flex flex-col p-5 z-10 border-r border-[#E5DDD0]">
              <div className="flex items-center justify-between pb-4 border-b border-[#EFEAE0]">
                <div className="flex items-center gap-2.5">
                  <BrandLogo size="sm" />
                  <span className="font-display text-lg font-semibold text-[#1B4332]">GypCraft</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className="w-9 h-9 rounded-xl flex items-center justify-center text-[#5A665F] hover:bg-[#F2ECE1]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav aria-label="Mobile navigation" className="flex-1 py-4 space-y-1">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigateTab(item.id)}
                      className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm ${
                        active
                          ? 'bg-[#E8F0EC] text-[#1B4332] font-semibold'
                          : 'text-[#5A665F] font-medium'
                      }`}
                    >
                      <Icon className="w-[18px] h-[18px] shrink-0" />
                      <span className="flex-1 text-left">{item.label}</span>
                      {item.id === 'corrections' && pendingCorrectionsCount > 0 && (
                        <span
                          aria-label={`${pendingCorrectionsCount} pending`}
                          className="min-w-[20px] h-5 px-1.5 rounded-full bg-amber-500 text-white text-[11px] font-bold inline-flex items-center justify-center tabular-nums shrink-0"
                        >
                          {pendingCorrectionsCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="w-full min-h-[42px] rounded-xl border border-[#E5DDD0] text-sm font-medium text-[#5A665F] flex items-center justify-center gap-2"
              >
                <LogOut className="w-4 h-4" />
                Sign Out
              </button>
            </div>
          </div>
        )}

        {/* Main Content Area */}
        <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
          <OfflineBanner />
          {/* Mobile Sticky Top Bar */}
          <header className="lg:hidden sticky top-0 z-20 h-14 px-4 bg-[#FAF7F2]/95 backdrop-blur-md border-b border-[#E5DDD0] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="w-9 h-9 rounded-xl flex items-center justify-center text-[#1B4332] hover:bg-[#F2ECE1]"
              >
                <Menu className="w-5 h-5" />
              </button>
              <span className="font-display text-lg font-semibold text-[#1B4332] whitespace-nowrap">
                GypCraft Admin
              </span>
            </div>
            <BrandLogo size="sm" />
          </header>

          <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto gc-page-in" key={activeTab}>
            {activeTab === 'overview' && (
              <OverviewView
                stores={stores}
                products={products}
                transactions={transactions}
                payments={payments}
                directSales={directSales}
                directSalesHasMore={directSalesHasMore}
                pendingCorrectionsCount={pendingCorrectionsCount}
                ledgerLoading={ledgerLoading}
                onRefreshLedger={() => void refreshLedger()}
                onNavigate={(tab) => navigateTab(tab)}
              />
            )}

            {activeTab === 'stores' && (
              <StoresView
                adminUid={user.uid}
                stores={stores}
                archivedStores={archivedStores}
                products={products}
                      onToast={showToast}
                onRefreshLedger={() => void refreshLedger()}
                onQuickSupply={(sid) => navigateTab('supply', sid)}
                onQuickPayment={(sid) => navigateTab('payments', sid)}
              />
            )}

            {activeTab === 'products' && (
              <ProductsView products={products} onToast={showToast} />
            )}

            {activeTab === 'supply' && (
              <SupplyView
                adminUid={user.uid}
                stores={stores}
                products={products}
                transactions={transactions}
                inventoriesByStore={inventoriesByStore}
                restockOrders={restockOrders}
                preselectedStoreId={preselectedStoreId}
                onToast={showToast}
                onRefreshLedger={() => void refreshLedger()}
              />
            )}

            {activeTab === 'payments' && (
              <PaymentsView
                adminUid={user.uid}
                stores={stores}
                payments={payments}
                preselectedStoreId={preselectedStoreId}
                onToast={showToast}
                onRefreshLedger={() => void refreshLedger()}
              />
            )}

            {activeTab === 'corrections' && (
              <CorrectionApprovalsView
                requests={correctionRequests}
                loading={correctionLoading}
                onReview={async (request, decision, note, legacySupplyDeducted) => {
                  await reviewCorrectionRequest({ adminUid: user.uid, request, decision, note, legacySupplyDeducted });
                  await refreshLedger();
                  showToast('success', decision === 'approved' ? 'Correction approved and ledger updated.' : 'Correction request rejected.');
                }}
              />
            )}

            {activeTab === 'direct-sales' && (
              <DirectSalesView
                adminUid={user.uid}
                products={products}
                sales={directSales}
                rulesMissing={directRulesMissing}
                loading={directSalesLoading}
                hasMore={directSalesHasMore}
                loadingMore={directSalesLoadingMore}
                onSalesChange={setDirectSales}
                onReload={() => void loadDirectSales()}
                onLoadMore={() => void loadMoreDirectSales()}
                onRulesMissing={() => setDirectRulesMissing(true)}
                onToast={showToast}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsView
                theme={theme}
                onThemeChange={setTheme}
                email={user.email || adminMember.email || 'Administrator'}
                role={adminMember.role}
                uid={user.uid}
                stores={stores}
                archivedStores={archivedStores}
              />
            )}

            {activeTab === 'reports' && (
              <ReportsView
                stores={stores}
                products={products}
                transactions={transactions}
                payments={payments}
                directSales={directSales}
                onToast={showToast}
              />
            )}
          </main>
        </div>
      </div>
      </AdminPinGate>
    </ErrorBoundary>
  );
}
