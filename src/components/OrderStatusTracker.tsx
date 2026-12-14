import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileText,
  Printer,
  RefreshCw,
  Search,
  XCircle,
} from 'lucide-react';
import { trackOrderById } from '../lib/api.ts';
import {
  ACTIVE_STATUS_STEPS,
  formatFileSize,
  formatINR,
  type OrderStatus,
  type PrintOrderRecord,
} from '../shared/printUtils.ts';

interface OrderStatusTrackerProps {
  initialOrder: PrintOrderRecord | null;
  recentOrderIds: string[];
  onStartNewOrder: () => void;
}

const STATUS_DESCRIPTIONS: Record<OrderStatus, string> = {
  Pending: 'Order received and waiting in the shop queue.',
  Picked: 'Shop operator has picked up your documents for printing.',
  Printing: 'Your documents are currently being printed.',
  Printed: 'Printing is finished and ready for pickup at the counter.',
  Completed: 'Order collected and payment settled at the counter.',
  Cancelled: 'This print request has been cancelled.',
};

function getStatusAccent(status: OrderStatus): { text: string; bg: string; border: string } {
  switch (status) {
    case 'Completed':
      return { text: 'text-emerald-700', bg: 'bg-emerald-50', border: 'border-emerald-200' };
    case 'Printed':
      return { text: 'text-blue-700', bg: 'bg-blue-50', border: 'border-blue-200' };
    case 'Printing':
      return { text: 'text-violet-700', bg: 'bg-violet-50', border: 'border-violet-200' };
    case 'Picked':
      return { text: 'text-indigo-700', bg: 'bg-indigo-50', border: 'border-indigo-200' };
    case 'Cancelled':
      return { text: 'text-red-700', bg: 'bg-red-50', border: 'border-red-200' };
    case 'Pending':
    default:
      return { text: 'text-amber-700', bg: 'bg-amber-50', border: 'border-amber-200' };
  }
}

export function OrderStatusTracker({
  initialOrder,
  recentOrderIds,
  onStartNewOrder,
}: OrderStatusTrackerProps) {
  const [searchInput, setSearchInput] = useState(initialOrder?.orderId ?? '');
  const [order, setOrder] = useState<PrintOrderRecord | null>(initialOrder);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const performLookup = async (idToLookup: string) => {
    const trimmed = idToLookup.trim();
    if (!trimmed) {
      setError('Please enter your Order ID to check status.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const found = await trackOrderById(trimmed);
      setOrder(found);
      setSearchInput(found.orderId);
    } catch (err) {
      setOrder(null);
      setError(err instanceof Error ? err.message : 'Unable to find that order.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void performLookup(searchInput);
  };

  const handleCopyId = async (orderId: string) => {
    try {
      await navigator.clipboard.writeText(orderId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API fallback ignored silently
    }
  };

  const currentStepIndex = order
    ? ACTIVE_STATUS_STEPS.indexOf(order.status)
    : -1;

  return (
    <section className="max-w-4xl mx-auto space-y-6">
      {/* Page Header & Search Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-xs">
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
          Track Your Print Order
        </h1>
        <p className="mt-1.5 text-sm sm:text-base text-slate-600">
          Enter your unique DIGITAL SEWA Order ID to view real-time printing progress and counter pickup readiness.
        </p>

        <form onSubmit={handleSubmit} className="mt-5 flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Enter Order ID (e.g., DS-2026-482910)"
              aria-label="Order ID"
              className="w-full h-12 pl-10 pr-4 rounded-xl border border-slate-300 text-slate-900 font-mono text-sm placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="h-12 px-6 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-semibold text-sm transition-colors whitespace-nowrap shrink-0 flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            {loading ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                Checking…
              </>
            ) : (
              'Check Status'
            )}
          </button>
        </form>

        {recentOrderIds.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>Recent orders on this device:</span>
            {recentOrderIds.map((recentId) => (
              <button
                key={recentId}
                type="button"
                onClick={() => void performLookup(recentId)}
                className="font-mono text-blue-700 hover:text-blue-900 hover:underline px-1.5 py-1 min-h-[32px] whitespace-nowrap"
              >
                {recentId}
              </button>
            ))}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-600" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Active Order Receipt & Status Stepper */}
      {order ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          {/* Top Receipt Header */}
          <div className="p-6 sm:p-8 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-slate-500">Order Reference</p>
              <div className="mt-1 flex items-center gap-2.5 flex-wrap">
                <span className="font-mono text-2xl sm:text-3xl font-bold text-slate-900 tabular-nums">
                  {order.orderId}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyId(order.orderId)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy ID'}
                </button>
              </div>
              <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
                Submitted {new Date(order.createdAt + 'Z').toLocaleString('en-IN', {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </p>
            </div>

            <div className="flex items-center gap-3 self-start sm:self-center">
              <div
                className={`px-3.5 py-2 rounded-xl border ${getStatusAccent(order.status).bg} ${getStatusAccent(order.status).border} ${getStatusAccent(order.status).text}`}
              >
                <div className="text-xs font-medium opacity-80">Current Status</div>
                <div className="text-base font-bold flex items-center gap-1.5 mt-0.5">
                  {order.status === 'Cancelled' ? (
                    <XCircle className="w-4 h-4" />
                  ) : order.status === 'Completed' ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : order.status === 'Printing' || order.status === 'Printed' ? (
                    <Printer className="w-4 h-4" />
                  ) : (
                    <Clock className="w-4 h-4" />
                  )}
                  <span>{order.status}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void performLookup(order.orderId)}
                disabled={loading}
                aria-label="Refresh status"
                className="min-w-[44px] min-h-[44px] rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 flex items-center justify-center transition-colors"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* Progress Stepper */}
          <div className="p-6 sm:p-8 border-b border-slate-200 bg-slate-50/60">
            {order.status === 'Cancelled' ? (
              <div className="flex items-start gap-3 text-red-800">
                <XCircle className="w-5 h-5 shrink-0 text-red-600 mt-0.5" />
                <div>
                  <p className="font-semibold text-sm">Order Cancelled</p>
                  <p className="text-sm text-red-700 mt-0.5">{STATUS_DESCRIPTIONS.Cancelled}</p>
                </div>
              </div>
            ) : (
              <div>
                <p className="text-sm font-medium text-slate-700 mb-5">
                  {STATUS_DESCRIPTIONS[order.status]}
                </p>
                <ol className="grid grid-cols-1 sm:grid-cols-5 gap-3 sm:gap-2">
                  {ACTIVE_STATUS_STEPS.map((step, index) => {
                    const isCompleted = currentStepIndex > index;
                    const isCurrent = currentStepIndex === index;
                    return (
                      <li
                        key={step}
                        className="flex sm:flex-col items-center sm:items-start gap-3 sm:gap-2"
                      >
                        <div className="flex items-center w-auto sm:w-full gap-2">
                          <span
                            className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-mono font-semibold shrink-0 transition-colors ${
                              isCompleted
                                ? 'bg-blue-600 text-white'
                                : isCurrent
                                  ? 'bg-violet-700 text-white ring-4 ring-violet-100'
                                  : 'bg-white border border-slate-300 text-slate-400'
                            }`}
                          >
                            {isCompleted ? <Check className="w-3.5 h-3.5" /> : index + 1}
                          </span>
                          {index < ACTIVE_STATUS_STEPS.length - 1 && (
                            <span
                              className={`hidden sm:block h-0.5 flex-1 ${
                                isCompleted ? 'bg-blue-600' : 'bg-slate-200'
                              }`}
                            />
                          )}
                        </div>
                        <span
                          className={`text-sm font-medium ${
                            isCurrent
                              ? 'text-violet-800 font-semibold'
                              : isCompleted
                                ? 'text-slate-900'
                                : 'text-slate-400'
                          }`}
                        >
                          {step}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}
          </div>

          {/* Complete Order Summary & Uploaded Files */}
          <div className="p-6 sm:p-8 grid grid-cols-1 md:grid-cols-2 gap-8">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 mb-3">
                Print Specifications
              </h2>
              <dl className="divide-y divide-slate-100 text-sm">
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500">Print Mode</dt>
                  <dd className="font-medium text-slate-900">
                    {order.printMode === 'color' ? 'Color' : 'Black & White'} ({formatINR(order.ratePerPage)}/page)
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500">Copies</dt>
                  <dd className="font-mono font-medium text-slate-900 tabular-nums">{order.copies}</dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500">Paper & Orientation</dt>
                  <dd className="font-medium text-slate-900">
                    {order.paperSize} · {order.orientation}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500">Page Selection</dt>
                  <dd className="font-medium text-slate-900 tabular-nums">
                    {order.pageRangeType === 'custom'
                      ? `Custom (${order.customPages}) — ${order.billablePages} pages`
                      : `All pages (${order.billablePages} pages)`}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500">Double-Sided (Duplex)</dt>
                  <dd className="font-medium text-slate-900">{order.duplex ? 'Yes' : 'No (Single-sided)'}</dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500">Payment Method</dt>
                  <dd className="font-medium text-slate-900">{order.paymentMethod}</dd>
                </div>
                <div className="pt-3.5 flex justify-between items-baseline gap-4">
                  <dt className="font-semibold text-slate-900">Total Payable at Counter</dt>
                  <dd className="font-mono text-xl font-bold text-blue-700 tabular-nums">
                    {formatINR(order.totalPrice)}
                  </dd>
                </div>
              </dl>
            </div>

            <div>
              <h2 className="font-display text-base font-bold text-slate-900 mb-3">
                Uploaded Documents ({order.files.length})
              </h2>
              <ul className="divide-y divide-slate-100 border-t border-slate-100">
                {order.files.map((file) => (
                  <li key={file.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate">
                          {file.originalName}
                        </p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          {formatFileSize(file.fileSize)} · {file.pageCount}{' '}
                          {file.pageCount === 1 ? 'page' : 'pages'}
                        </p>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="mt-6 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={onStartNewOrder}
                  className="w-full h-11 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-semibold transition-colors"
                >
                  Submit Another Print Order
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        !loading && (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
            <p className="text-base font-semibold text-slate-800">
              No order selected yet
            </p>
            <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">
              Enter your DIGITAL SEWA Order ID above to view live printing progress, or place a new print order to generate an instant receipt.
            </p>
            <button
              type="button"
              onClick={onStartNewOrder}
              className="mt-5 px-5 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors"
            >
              Upload Documents to Print
            </button>
          </div>
        )
      )}
    </section>
  );
}
