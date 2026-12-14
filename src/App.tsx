import { useCallback, useEffect, useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { Navbar, type AppView } from './components/Navbar.tsx';
import { OrderStatusTracker } from './components/OrderStatusTracker.tsx';
import { PrintOrderWorkspace } from './components/PrintOrderWorkspace.tsx';
import { fetchRates } from './lib/api.ts';
import type { PrintOrderRecord, PrintingRates } from './shared/printUtils.ts';

const RECENT_ORDERS_KEY = 'digital_sewa_recent_orders';

function loadRecentOrderIds(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_ORDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string').slice(0, 6);
  } catch {
    return [];
  }
}

function saveRecentOrderId(orderId: string): string[] {
  const existing = loadRecentOrderIds().filter((id) => id !== orderId);
  const next = [orderId, ...existing].slice(0, 6);
  try {
    localStorage.setItem(RECENT_ORDERS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

// The admin portal has no link in the public UI. Open it at /admin (or set VITE_ADMIN_PATH at build time).
const ADMIN_PATH = (import.meta.env.VITE_ADMIN_PATH as string | undefined)?.trim() || '/admin';

function isAdminRoute(): boolean {
  return window.location.pathname.replace(/\/+$/, '') === ADMIN_PATH;
}

export default function App() {
  const adminRoute = isAdminRoute();
  const [activeView, setActiveView] = useState<AppView>(adminRoute ? 'admin' : 'print');
  const [rates, setRates] = useState<PrintingRates>({ bwRate: 3, colorRate: 8 });
  const [ratesLoading, setRatesLoading] = useState(true);
  const [latestOrder, setLatestOrder] = useState<PrintOrderRecord | null>(null);
  const [recentOrderIds, setRecentOrderIds] = useState<string[]>(() => loadRecentOrderIds());
  // Admin Bearer token is kept strictly in React memory (never persisted to localStorage)
  const [adminToken, setAdminToken] = useState<string | null>(null);

  const refreshRates = useCallback(() => {
    setRatesLoading(true);
    fetchRates()
      .then((loaded) => setRates(loaded))
      .catch(() => {
        // Retain default ₹3 / ₹8 fallback if transient network issue occurs
      })
      .finally(() => setRatesLoading(false));
  }, []);

  useEffect(() => {
    refreshRates();
  }, [refreshRates]);

  const handleOrderCreated = (order: PrintOrderRecord) => {
    setLatestOrder(order);
    setRecentOrderIds(saveRecentOrderId(order.orderId));
    setActiveView('track');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleStartNewOrder = () => {
    setLatestOrder(null);
    setActiveView('print');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <Navbar activeView={activeView} onNavigate={setActiveView} showAdmin={adminRoute} />

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-24 md:pb-12">
        {activeView === 'print' && (
          <PrintOrderWorkspace
            rates={rates}
            ratesLoading={ratesLoading}
            onOrderCreated={handleOrderCreated}
          />
        )}

        {activeView === 'track' && (
          <OrderStatusTracker
            initialOrder={latestOrder}
            recentOrderIds={recentOrderIds}
            onStartNewOrder={handleStartNewOrder}
          />
        )}

        {adminRoute && activeView === 'admin' && (
          <AdminDashboard
            token={adminToken}
            onTokenChange={setAdminToken}
            rates={rates}
            onRatesUpdated={setRates}
          />
        )}
      </main>

      <footer className="hidden md:block border-t border-slate-200 bg-white">
        <div className="max-w-7xl mx-auto px-6 lg:px-8 py-5 flex items-center justify-between text-xs text-slate-500">
          <span>DIGITAL SEWA · Online Document Printing Service</span>
          <span>Payment accepted via Cash at Counter</span>
        </div>
      </footer>
    </div>
  );
}
