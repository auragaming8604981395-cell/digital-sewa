import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Download,
  FileImage,
  FileText,
  IndianRupee,
  Lock,
  LogOut,
  Phone,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  deleteAdminOrder,
  downloadAdminFile,
  fetchAdminOrders,
  fetchAdminStatus,
  loginAdmin,
  logoutAdmin,
  patchAdminOrderStatus,
  setupAdminPassword,
  updateAdminRates,
  type AdminStatusResponse,
  type AdminSummary,
} from '../lib/api.ts';
import {
  ORDER_STATUSES,
  formatFileSize,
  formatINR,
  type OrderStatus,
  type PrintOrderRecord,
  type PrintingRates,
} from '../shared/printUtils.ts';

interface AdminDashboardProps {
  token: string | null;
  onTokenChange: (token: string | null) => void;
  rates: PrintingRates;
  onRatesUpdated: (rates: PrintingRates) => void;
}

const STATUS_SELECT_STYLES: Record<OrderStatus, string> = {
  Pending: 'border-amber-300 bg-amber-50 text-amber-900',
  Picked: 'border-indigo-300 bg-indigo-50 text-indigo-900',
  Printing: 'border-violet-300 bg-violet-50 text-violet-900',
  Printed: 'border-blue-300 bg-blue-50 text-blue-900',
  Completed: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  Cancelled: 'border-red-300 bg-red-50 text-red-900',
};

export function AdminDashboard({
  token,
  onTokenChange,
  rates,
  onRatesUpdated,
}: AdminDashboardProps) {
  const [authStatus, setAuthStatus] = useState<AdminStatusResponse | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Dashboard data state
  const [orders, setOrders] = useState<PrintOrderRecord[]>([]);
  const [summary, setSummary] = useState<AdminSummary>({
    totalEarnings: 0,
    completedEarnings: 0,
    totalOrders: 0,
    activeOrders: 0,
    completedOrders: 0,
    cancelledOrders: 0,
  });
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('All');

  // Row action states
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingOrderId, setDeletingOrderId] = useState<string | null>(null);
  const [downloadingFileId, setDownloadingFileId] = useState<number | null>(null);

  // Pricing management state
  const [bwRateInput, setBwRateInput] = useState(rates.bwRate.toFixed(2));
  const [colorRateInput, setColorRateInput] = useState(rates.colorRate.toFixed(2));
  const [savingRates, setSavingRates] = useState(false);
  const [ratesFeedback, setRatesFeedback] = useState<string | null>(null);

  useEffect(() => {
    setBwRateInput(rates.bwRate.toFixed(2));
    setColorRateInput(rates.colorRate.toFixed(2));
  }, [rates]);

  // Verify admin configuration and existing in-memory session
  useEffect(() => {
    let active = true;
    setAuthLoading(true);
    fetchAdminStatus(token)
      .then((status) => {
        if (!active) return;
        setAuthStatus(status);
        if (token && !status.authenticated) {
          onTokenChange(null);
        }
      })
      .catch(() => {
        if (active) {
          setAuthError('Unable to reach server. Please refresh and try again.');
        }
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, onTokenChange]);

  const loadOrders = useCallback(
    async (activeToken: string, query: string, status: string) => {
      setOrdersLoading(true);
      setDashboardError(null);
      try {
        const result = await fetchAdminOrders(activeToken, query, status);
        setOrders(result.orders);
        setSummary(result.summary);
        onRatesUpdated(result.rates);
      } catch (err) {
        if (err instanceof Error && err.message === 'SESSION_EXPIRED') {
          onTokenChange(null);
          setAuthError('Your admin session expired. Please sign in again.');
        } else {
          setDashboardError(err instanceof Error ? err.message : 'Failed to load print orders.');
        }
      } finally {
        setOrdersLoading(false);
      }
    },
    [onTokenChange, onRatesUpdated],
  );

  // Fetch orders when authenticated or when search/filter changes
  useEffect(() => {
    if (!token || !authStatus?.authenticated) return;
    const handle = setTimeout(() => {
      void loadOrders(token, searchQuery, statusFilter);
    }, 180);
    return () => clearTimeout(handle);
  }, [token, authStatus?.authenticated, searchQuery, statusFilter, loadOrders]);

  const handleFirstRunSetup = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (passwordInput.length < 6) {
      setAuthError('Admin password must be at least 6 characters long.');
      return;
    }
    if (passwordInput !== confirmPasswordInput) {
      setAuthError('Passwords do not match.');
      return;
    }
    setAuthSubmitting(true);
    try {
      const issuedToken = await setupAdminPassword(passwordInput);
      setPasswordInput('');
      setConfirmPasswordInput('');
      onTokenChange(issuedToken);
      setAuthStatus({ configured: true, envManaged: false, authenticated: true });
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to create admin password.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!passwordInput) {
      setAuthError('Enter your admin password.');
      return;
    }
    setAuthSubmitting(true);
    try {
      const issuedToken = await loginAdmin(passwordInput);
      setPasswordInput('');
      onTokenChange(issuedToken);
      setAuthStatus((prev) => ({
        configured: true,
        envManaged: prev?.envManaged ?? false,
        authenticated: true,
      }));
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Incorrect password.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    if (token) {
      try {
        await logoutAdmin(token);
      } catch {
        // Proceed with client clear regardless
      }
    }
    onTokenChange(null);
    setOrders([]);
  };

  const handleStatusChange = async (orderId: string, nextStatus: OrderStatus) => {
    if (!token) return;
    setUpdatingOrderId(orderId);
    setDashboardError(null);
    try {
      const { order: updatedOrder, summary: updatedSummary } = await patchAdminOrderStatus(
        token,
        orderId,
        nextStatus,
      );
      setOrders((prev) => {
        const replaced = prev.map((o) => (o.orderId === orderId ? updatedOrder : o));
        return statusFilter === 'All'
          ? replaced
          : replaced.filter((o) => o.status === statusFilter);
      });
      setSummary(updatedSummary);
    } catch (err) {
      if (err instanceof Error && err.message === 'SESSION_EXPIRED') {
        onTokenChange(null);
      } else {
        setDashboardError(err instanceof Error ? err.message : 'Failed to update status.');
      }
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleDeleteOrder = async (orderId: string) => {
    if (!token) return;
    setDeletingOrderId(orderId);
    setDashboardError(null);
    try {
      const { summary: updatedSummary } = await deleteAdminOrder(token, orderId);
      setOrders((prev) => prev.filter((o) => o.orderId !== orderId));
      setSummary(updatedSummary);
      setConfirmDeleteId(null);
    } catch (err) {
      if (err instanceof Error && err.message === 'SESSION_EXPIRED') {
        onTokenChange(null);
      } else {
        setDashboardError(err instanceof Error ? err.message : 'Failed to delete order.');
      }
    } finally {
      setDeletingOrderId(null);
    }
  };

  const handleDownloadFile = async (fileId: number, originalName: string) => {
    if (!token) return;
    setDownloadingFileId(fileId);
    setDashboardError(null);
    try {
      await downloadAdminFile(token, fileId, originalName);
    } catch (err) {
      if (err instanceof Error && err.message === 'SESSION_EXPIRED') {
        onTokenChange(null);
      } else {
        setDashboardError(err instanceof Error ? err.message : 'Failed to download file.');
      }
    } finally {
      setDownloadingFileId(null);
    }
  };

  const handleSaveRates = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setRatesFeedback(null);
    setDashboardError(null);

    const bw = Number.parseFloat(bwRateInput);
    const color = Number.parseFloat(colorRateInput);
    if (!Number.isFinite(bw) || !Number.isFinite(color) || bw <= 0 || color <= 0) {
      setDashboardError('Enter valid positive INR rates for both Black & White and Color printing.');
      return;
    }

    setSavingRates(true);
    try {
      const updated = await updateAdminRates(token, bw, color);
      onRatesUpdated(updated);
      setRatesFeedback('Printing rates updated.');
      setTimeout(() => setRatesFeedback(null), 3000);
    } catch (err) {
      if (err instanceof Error && err.message === 'SESSION_EXPIRED') {
        onTokenChange(null);
      } else {
        setDashboardError(err instanceof Error ? err.message : 'Failed to save rates.');
      }
    } finally {
      setSavingRates(false);
    }
  };

  if (authLoading) {
    return (
      <div className="max-w-md mx-auto bg-white rounded-2xl border border-slate-200 p-8 text-center">
        <RefreshCw className="w-6 h-6 text-blue-600 animate-spin mx-auto" />
        <p className="mt-3 text-sm text-slate-600">Checking admin access…</p>
      </div>
    );
  }

  // Authentication / First-Run Setup Gate
  if (!token || !authStatus?.authenticated) {
    const needsSetup = authStatus && !authStatus.configured;

    return (
      <div className="max-w-md mx-auto bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-xs">
        <div className="w-11 h-11 rounded-xl bg-violet-50 text-violet-700 flex items-center justify-center">
          <Lock className="w-5 h-5" />
        </div>

        <h1 className="mt-4 font-display text-2xl font-bold text-slate-900">
          {needsSetup ? 'Set Up Shop Admin Password' : 'Admin Dashboard Sign In'}
        </h1>
        <p className="mt-1.5 text-sm text-slate-600">
          {needsSetup
            ? 'Claim admin access for DIGITAL SEWA by creating a secure shop owner password. Once saved, it protects all orders, downloads, and pricing controls.'
            : 'Sign in with your shop owner password to manage print orders, download documents, and update rates.'}
        </p>

        <form
          onSubmit={needsSetup ? handleFirstRunSetup : handleLogin}
          className="mt-6 space-y-4"
        >
          <div>
            <label htmlFor="admin-password" className="block text-sm font-semibold text-slate-800 mb-1.5">
              {needsSetup ? 'Create Admin Password' : 'Admin Password'}
            </label>
            <input
              id="admin-password"
              type="password"
              autoComplete={needsSetup ? 'new-password' : 'current-password'}
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              placeholder={needsSetup ? 'Minimum 6 characters' : 'Enter password'}
              className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-600"
            />
          </div>

          {needsSetup && (
            <div>
              <label
                htmlFor="admin-confirm-password"
                className="block text-sm font-semibold text-slate-800 mb-1.5"
              >
                Confirm Password
              </label>
              <input
                id="admin-confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirmPasswordInput}
                onChange={(e) => setConfirmPasswordInput(e.target.value)}
                placeholder="Re-enter password"
                className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-600"
              />
            </div>
          )}

          {authError && (
            <div
              role="alert"
              className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800"
            >
              <AlertCircle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={authSubmitting}
            className="w-full h-11 rounded-xl bg-violet-700 hover:bg-violet-800 disabled:opacity-60 text-white font-semibold text-sm transition-colors"
          >
            {authSubmitting
              ? needsSetup
                ? 'Saving Password…'
                : 'Signing In…'
              : needsSetup
                ? 'Save Password & Open Dashboard'
                : 'Sign In to Dashboard'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Admin Control Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            Shop Admin Dashboard
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Manage incoming print orders, download customer documents, track earnings, and update page rates.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void loadOrders(token, searchQuery, statusFilter)}
            disabled={ordersLoading}
            className="h-10 px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${ordersLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="h-10 px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-red-50 hover:text-red-700 hover:border-red-200 text-slate-700 text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap transition-colors"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </div>

      {dashboardError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-600" />
          <span>{dashboardError}</span>
        </div>
      )}

      {/* 4-Column KPI Earnings & Queue Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 bg-white rounded-2xl border border-slate-200 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 overflow-hidden shadow-xs">
        <div className="p-5 border-r border-slate-200 lg:border-r-0">
          <div className="text-xs font-medium text-slate-500">Total Earnings (Excl. Cancelled)</div>
          <div className="mt-1.5 font-mono text-2xl sm:text-3xl font-bold text-slate-900 tabular-nums">
            {formatINR(summary.totalEarnings)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {summary.totalOrders} total {summary.totalOrders === 1 ? 'order' : 'orders'}
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Completed Revenue</div>
          <div className="mt-1.5 font-mono text-2xl sm:text-3xl font-bold text-emerald-700 tabular-nums">
            {formatINR(summary.completedEarnings)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {summary.completedOrders} completed
          </div>
        </div>

        <div className="p-5 border-r border-slate-200 lg:border-r-0">
          <div className="text-xs font-medium text-slate-500">Active Print Queue</div>
          <div className="mt-1.5 font-mono text-2xl sm:text-3xl font-bold text-blue-700 tabular-nums">
            {summary.activeOrders}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Pending, picked, printing, printed
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Cancelled Orders</div>
          <div className="mt-1.5 font-mono text-2xl sm:text-3xl font-bold text-slate-700 tabular-nums">
            {summary.cancelledOrders}
          </div>
          <div className="mt-1 text-xs text-slate-500">Excluded from earnings</div>
        </div>
      </section>

      {/* Printing Rate Management Bar */}
      <section className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
              <IndianRupee className="w-4 h-4 text-violet-700" />
              Manage Printing Rates
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Changes apply immediately to new customer orders on the DIGITAL SEWA storefront.
            </p>
          </div>

          <form
            onSubmit={handleSaveRates}
            className="flex flex-wrap items-end gap-3"
          >
            <div>
              <label htmlFor="bw-rate-input" className="block text-xs font-semibold text-slate-700 mb-1">
                Black &amp; White (₹/page)
              </label>
              <input
                id="bw-rate-input"
                type="number"
                step="0.50"
                min="0.50"
                max="500"
                value={bwRateInput}
                onChange={(e) => setBwRateInput(e.target.value)}
                className="w-32 h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label htmlFor="color-rate-input" className="block text-xs font-semibold text-slate-700 mb-1">
                Color (₹/page)
              </label>
              <input
                id="color-rate-input"
                type="number"
                step="0.50"
                min="0.50"
                max="500"
                value={colorRateInput}
                onChange={(e) => setColorRateInput(e.target.value)}
                className="w-32 h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-violet-600"
              />
            </div>

            <button
              type="submit"
              disabled={savingRates}
              className="h-10 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold transition-colors whitespace-nowrap"
            >
              {savingRates ? 'Saving…' : 'Update Prices'}
            </button>

            {ratesFeedback && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 h-10">
                <Check className="w-4 h-4" />
                {ratesFeedback}
              </span>
            )}
          </form>
        </div>
      </section>

      {/* Search & Status Filter Bar + Orders List */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-slate-200 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <h2 className="font-display text-lg font-bold text-slate-900">
              Print Orders ({orders.length})
            </h2>
            <div className="relative w-full md:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by Order ID or mobile…"
                aria-label="Search orders by Order ID or mobile number"
                className="w-full h-10 pl-9 pr-3.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          {/* Interactive Filter Tabs */}
          <div className="flex flex-wrap gap-1.5">
            {(['All', ...ORDER_STATUSES] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  statusFilter === status
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                }`}
              >
                {status}
              </button>
            ))}
          </div>
        </div>

        {/* Orders List / Responsive Cards */}
        {ordersLoading && orders.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">Loading print orders…</div>
        ) : orders.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-base font-semibold text-slate-800">No print orders match your filter</p>
            <p className="mt-1 text-sm text-slate-500">
              {searchQuery || statusFilter !== 'All'
                ? 'Try clearing the search box or switching to All statuses.'
                : 'New customer orders submitted on DIGITAL SEWA will appear here immediately.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {orders.map((order) => (
              <article
                key={order.orderId}
                className="p-5 sm:p-6 hover:bg-slate-50/50 transition-colors space-y-4"
              >
                {/* Row Top: Order ID, Metadata, Status Selector, Price, Delete */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-mono text-base font-bold text-slate-900 tabular-nums">
                        {order.orderId}
                      </span>
                      <span className="text-xs text-slate-500 tabular-nums">
                        {new Date(order.createdAt + 'Z').toLocaleString('en-IN', {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-mono text-slate-700 tabular-nums">
                        <Phone className="w-3.5 h-3.5 text-slate-400" />
                        {order.mobileNumber || 'No mobile provided'}
                      </span>
                    </div>

                    {/* Print Settings Summary (Clean Unboxed Metadata) */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 tabular-nums">
                      <span
                        className={`font-semibold ${
                          order.printMode === 'color' ? 'text-violet-700' : 'text-blue-700'
                        }`}
                      >
                        {order.printMode === 'color' ? 'Color' : 'Black & White'} (
                        {formatINR(order.ratePerPage)}/pg)
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {order.copies} {order.copies === 1 ? 'copy' : 'copies'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{order.paperSize}</span>
                      <span aria-hidden="true">·</span>
                      <span>{order.orientation}</span>
                      <span aria-hidden="true">·</span>
                      <span>{order.duplex ? 'Double-sided' : 'Single-sided'}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {order.pageRangeType === 'custom'
                          ? `Pages: ${order.customPages} (${order.billablePages} pg)`
                          : `All pages (${order.billablePages} pg)`}
                      </span>
                    </div>
                  </div>

                  {/* Right Actions: Total INR, Status Dropdown, Delete */}
                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    <div className="text-left lg:text-right mr-1">
                      <div className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                        {formatINR(order.totalPrice)}
                      </div>
                      <div className="text-[11px] text-slate-500">{order.paymentMethod}</div>
                    </div>

                    <select
                      aria-label={`Order status for ${order.orderId}`}
                      value={order.status}
                      disabled={updatingOrderId === order.orderId}
                      onChange={(e) =>
                        void handleStatusChange(order.orderId, e.target.value as OrderStatus)
                      }
                      className={`h-10 px-3 rounded-xl border text-xs font-semibold cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-600 ${STATUS_SELECT_STYLES[order.status]}`}
                    >
                      {ORDER_STATUSES.map((statusOption) => (
                        <option key={statusOption} value={statusOption}>
                          {statusOption}
                        </option>
                      ))}
                    </select>

                    {/* Delete button (explicitly highlighted for Completed / Cancelled orders, available with confirmation) */}
                    {(order.status === 'Completed' || order.status === 'Cancelled') && (
                      confirmDeleteId === order.orderId ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={deletingOrderId === order.orderId}
                            onClick={() => void handleDeleteOrder(order.orderId)}
                            className="h-10 px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold whitespace-nowrap transition-colors"
                          >
                            {deletingOrderId === order.orderId ? 'Deleting…' : 'Confirm Delete'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="h-10 px-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-medium"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(order.orderId)}
                          aria-label={`Delete order ${order.orderId}`}
                          className="h-10 px-3 rounded-xl border border-slate-200 hover:border-red-300 hover:bg-red-50 text-slate-600 hover:text-red-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      )
                    )}
                  </div>
                </div>

                {/* Uploaded Files Download Bar */}
                <div className="pt-3 border-t border-slate-100">
                  <div className="flex flex-wrap gap-2">
                    {order.files.map((file) => {
                      const isPdf = file.mimeType === 'application/pdf';
                      return (
                        <button
                          key={file.id}
                          type="button"
                          disabled={downloadingFileId === file.id}
                          onClick={() => void handleDownloadFile(file.id, file.originalName)}
                          className="inline-flex items-center gap-2 px-3 py-2 min-h-[40px] rounded-xl border border-slate-200 bg-white hover:border-blue-400 hover:bg-blue-50/50 text-left transition-colors max-w-full"
                        >
                          {isPdf ? (
                            <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                          ) : (
                            <FileImage className="w-4 h-4 text-violet-600 shrink-0" />
                          )}
                          <span className="text-xs font-medium text-slate-800 truncate max-w-[200px]">
                            {file.originalName}
                          </span>
                          <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                            {file.pageCount}p · {formatFileSize(file.fileSize)}
                          </span>
                          <Download className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
