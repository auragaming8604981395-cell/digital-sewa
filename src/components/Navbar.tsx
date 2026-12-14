import { Printer, Search, ShieldCheck } from 'lucide-react';

export type AppView = 'print' | 'track' | 'admin';

interface NavbarProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  showAdmin?: boolean;
}

export function Navbar({ activeView, onNavigate, showAdmin = false }: NavbarProps) {
  return (
    <>
      {/* Desktop & Mobile Top Navigation Bar (Strict 3-Zone Contract) */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => onNavigate('print')}
            className="font-display text-lg sm:text-xl font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
          >
            DIGITAL SEWA
          </button>

          {/* Zone 2: Clean Single-Line Text Nav Links */}
          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-8 text-sm font-medium"
          >
            <button
              type="button"
              onClick={() => onNavigate('print')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeView === 'print'
                  ? 'text-blue-700 border-blue-600'
                  : 'text-slate-600 border-transparent hover:text-slate-900'
              }`}
            >
              Print Documents
            </button>
            <button
              type="button"
              onClick={() => onNavigate('track')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeView === 'track'
                  ? 'text-blue-700 border-blue-600'
                  : 'text-slate-600 border-transparent hover:text-slate-900'
              }`}
            >
              Track Order
            </button>
            {showAdmin && (
            <button
              type="button"
              onClick={() => onNavigate('admin')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeView === 'admin'
                  ? 'text-violet-700 border-violet-600'
                  : 'text-slate-600 border-transparent hover:text-slate-900'
              }`}
            >
              Admin Dashboard
            </button>
            )}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center shrink-0">
            {activeView === 'print' ? (
              <button
                type="button"
                onClick={() => onNavigate('track')}
                className="px-4 py-2 min-h-[40px] text-sm font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                Track Order
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('print')}
                className="px-4 py-2 min-h-[40px] text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                New Print Order
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Bottom Tab Bar (Thumb Zone, Compact to Stay Within 15% Sticky Cap) */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200"
      >
        <div className={`grid ${showAdmin ? 'grid-cols-3' : 'grid-cols-2'} h-14`}>
          <button
            type="button"
            onClick={() => onNavigate('print')}
            className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[11px] font-medium transition-colors ${
              activeView === 'print' ? 'text-blue-600' : 'text-slate-500'
            }`}
          >
            <Printer className="w-5 h-5" strokeWidth={activeView === 'print' ? 2.25 : 1.75} />
            <span>Print</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('track')}
            className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[11px] font-medium transition-colors ${
              activeView === 'track' ? 'text-blue-600' : 'text-slate-500'
            }`}
          >
            <Search className="w-5 h-5" strokeWidth={activeView === 'track' ? 2.25 : 1.75} />
            <span>Track</span>
          </button>
          {showAdmin && (
          <button
            type="button"
            onClick={() => onNavigate('admin')}
            className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[11px] font-medium transition-colors ${
              activeView === 'admin' ? 'text-violet-700' : 'text-slate-500'
            }`}
          >
            <ShieldCheck className="w-5 h-5" strokeWidth={activeView === 'admin' ? 2.25 : 1.75} />
            <span>Admin</span>
          </button>
          )}
        </div>
      </nav>
    </>
  );
}
