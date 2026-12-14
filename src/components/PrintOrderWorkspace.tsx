import { useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileImage,
  FileText,
  Minus,
  Plus,
  Printer,
  Trash2,
  Upload,
} from 'lucide-react';
import { submitPrintOrder } from '../lib/api.ts';
import { inspectDocumentFile } from '../lib/clientPdf.ts';
import {
  ALLOWED_EXTENSIONS,
  MAX_FILES_PER_ORDER,
  MAX_FILE_SIZE_BYTES,
  PAPER_SIZES,
  calculatePrintTotal,
  formatFileSize,
  formatINR,
  parseCustomPageSelection,
  type Orientation,
  type PageRangeType,
  type PaperSize,
  type PrintMode,
  type PrintOrderRecord,
  type PrintingRates,
} from '../shared/printUtils.ts';

interface LocalUploadItem {
  id: string;
  file: File;
  name: string;
  size: number;
  pageCount: number;
  kind: 'pdf' | 'image';
  progress: number;
  analyzing: boolean;
}

interface PrintOrderWorkspaceProps {
  rates: PrintingRates;
  ratesLoading: boolean;
  onOrderCreated: (order: PrintOrderRecord) => void;
}

export function PrintOrderWorkspace({
  rates,
  ratesLoading,
  onOrderCreated,
}: PrintOrderWorkspaceProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [files, setFiles] = useState<LocalUploadItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  // Printing settings state
  const [printMode, setPrintMode] = useState<PrintMode>('bw');
  const [copies, setCopies] = useState<number>(1);
  const [paperSize, setPaperSize] = useState<PaperSize>('A4');
  const [pageRangeType, setPageRangeType] = useState<PageRangeType>('all');
  const [customPages, setCustomPages] = useState<string>('');
  const [orientation, setOrientation] = useState<Orientation>('Portrait');
  const [duplex, setDuplex] = useState<boolean>(false);
  const [mobileNumber, setMobileNumber] = useState<string>('');

  // Submission state
  const [submitting, setSubmitting] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const handleIncomingFiles = async (incomingList: FileList | File[]) => {
    setFileError(null);
    setSubmitError(null);
    const incoming = Array.from(incomingList);
    if (incoming.length === 0) return;

    if (files.length + incoming.length > MAX_FILES_PER_ORDER) {
      setFileError(`You can upload up to ${MAX_FILES_PER_ORDER} files per print order.`);
      return;
    }

    const errors: string[] = [];
    const accepted: File[] = [];

    for (const file of incoming) {
      const lower = file.name.toLowerCase();
      const hasAllowedExt = ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext));
      if (!hasAllowedExt) {
        errors.push(`"${file.name}" is not supported. Use PDF, JPG, JPEG, or PNG.`);
        continue;
      }
      if (file.size > MAX_FILE_SIZE_BYTES) {
        errors.push(`"${file.name}" exceeds the 25 MB maximum file size.`);
        continue;
      }
      if (file.size === 0) {
        errors.push(`"${file.name}" is empty.`);
        continue;
      }
      accepted.push(file);
    }

    if (errors.length > 0) {
      setFileError(errors.join(' '));
    }

    if (accepted.length === 0) return;

    const stagedItems: LocalUploadItem[] = accepted.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      file,
      name: file.name,
      size: file.size,
      pageCount: 1,
      kind: file.name.toLowerCase().endsWith('.pdf') ? 'pdf' : 'image',
      progress: 10,
      analyzing: true,
    }));

    setFiles((prev) => [...prev, ...stagedItems]);

    for (const item of stagedItems) {
      const inspected = await inspectDocumentFile(item.file, (pct) => {
        setFiles((prev) =>
          prev.map((entry) =>
            entry.id === item.id ? { ...entry, progress: pct } : entry,
          ),
        );
      });
      setFiles((prev) =>
        prev.map((entry) =>
          entry.id === item.id
            ? {
                ...entry,
                pageCount: inspected.pageCount,
                kind: inspected.kind,
                progress: 100,
                analyzing: false,
              }
            : entry,
        ),
      );
    }
  };

  const onFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      void handleIncomingFiles(e.target.files);
      e.target.value = '';
    }
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files) {
      void handleIncomingFiles(e.dataTransfer.files);
    }
  };

  const removeFile = (id: string) => {
    setFiles((prev) => prev.filter((item) => item.id !== id));
    setSubmitError(null);
  };

  const totalDocumentPages = useMemo(
    () => files.reduce((sum, item) => sum + item.pageCount, 0),
    [files],
  );

  const customParseResult = useMemo(() => {
    if (pageRangeType !== 'custom') return null;
    return parseCustomPageSelection(customPages, totalDocumentPages);
  }, [pageRangeType, customPages, totalDocumentPages]);

  const billablePages = useMemo(() => {
    if (files.length === 0) return 0;
    if (pageRangeType === 'custom') {
      return customParseResult?.valid ? customParseResult.pageCount : 0;
    }
    return totalDocumentPages;
  }, [files.length, pageRangeType, customParseResult, totalDocumentPages]);

  const activeRate = printMode === 'color' ? rates.colorRate : rates.bwRate;
  const totalPrice = useMemo(
    () => calculatePrintTotal(billablePages, copies, activeRate),
    [billablePages, copies, activeRate],
  );

  const isAnalyzingAny = files.some((f) => f.analyzing);

  const canSubmit =
    files.length > 0 &&
    !isAnalyzingAny &&
    !submitting &&
    (pageRangeType === 'all' || Boolean(customParseResult?.valid));

  const handleSubmitOrder = async () => {
    setSubmitError(null);

    if (files.length === 0) {
      setSubmitError('Please upload at least one document before submitting.');
      return;
    }
    if (pageRangeType === 'custom' && !customParseResult?.valid) {
      setSubmitError(customParseResult?.error ?? 'Please enter a valid custom page selection.');
      return;
    }
    const trimmedMobile = mobileNumber.trim();
    if (trimmedMobile.length > 0 && !/^[0-9+\-\s]{7,16}$/.test(trimmedMobile)) {
      setSubmitError('Please enter a valid mobile number (7–15 digits) or leave it blank.');
      return;
    }

    setSubmitting(true);
    setUploadPercent(5);
    try {
      const created = await submitPrintOrder(
        {
          files: files.map((f) => f.file),
          printMode,
          copies,
          paperSize,
          pageRangeType,
          customPages: pageRangeType === 'custom' ? customPages.trim() : '',
          orientation,
          duplex,
          mobileNumber: trimmedMobile,
        },
        (pct) => setUploadPercent(pct),
      );
      onOrderCreated(created);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to send print request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Service Header & Live Printing Rates Strip */}
      <section className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="max-w-2xl">
            <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 [text-wrap:balance]">
              DIGITAL SEWA
            </h1>
            <p className="mt-2 text-base sm:text-lg text-slate-600">
              Online Document Printing Service — upload PDF or image files, choose your print settings, and pay cash at the counter upon pickup.
            </p>
          </div>

          {/* Live Printing Rates */}
          <div className="grid grid-cols-2 divide-x divide-slate-200 border border-slate-200 rounded-xl bg-slate-50/70 shrink-0">
            <div className="px-4 sm:px-5 py-3.5">
              <div className="text-xs font-medium text-slate-500">Black &amp; White</div>
              <div className="mt-1 flex items-baseline gap-1">
                <span className="font-mono text-xl sm:text-2xl font-bold text-blue-700 tabular-nums">
                  {ratesLoading ? '—' : formatINR(rates.bwRate)}
                </span>
                <span className="text-xs text-slate-500">/ A4 page</span>
              </div>
            </div>
            <div className="px-4 sm:px-5 py-3.5">
              <div className="text-xs font-medium text-slate-500">Color Print</div>
              <div className="mt-1 flex items-baseline gap-1">
                <span className="font-mono text-xl sm:text-2xl font-bold text-violet-700 tabular-nums">
                  {ratesLoading ? '—' : formatINR(rates.colorRate)}
                </span>
                <span className="text-xs text-slate-500">/ A4 page</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Main 2-Column Responsive Print Builder */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
        {/* Left 8 Columns: Upload + Printing Settings */}
        <div className="lg:col-span-8 space-y-6">
          {/* Step 1: Upload Documents */}
          <section className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-7 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 mb-5">
              <div>
                <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900">
                  1. Upload Documents
                </h2>
                <p className="text-sm text-slate-500 mt-0.5">
                  PDF, JPG, JPEG, or PNG · Maximum 25 MB per file · Up to {MAX_FILES_PER_ORDER} files
                </p>
              </div>
              {files.length > 0 && (
                <span className="text-xs font-medium text-slate-600 tabular-nums">
                  {files.length} {files.length === 1 ? 'file' : 'files'} · {totalDocumentPages}{' '}
                  {totalDocumentPages === 1 ? 'page' : 'pages'} detected
                </span>
              )}
            </div>

            {/* Drop Zone */}
            <div
              role="button"
              tabIndex={0}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={onDrop}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`rounded-xl border-2 border-dashed p-7 sm:p-9 text-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                isDragging
                  ? 'border-blue-600 bg-blue-50/70'
                  : 'border-slate-300 hover:border-blue-500 hover:bg-slate-50/80'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                onChange={onFileInputChange}
                className="sr-only"
              />
              <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-600 mx-auto flex items-center justify-center">
                <Upload className="w-6 h-6" />
              </div>
              <p className="mt-3.5 text-base font-semibold text-slate-900">
                Tap to choose files or drag and drop here
              </p>
              <p className="mt-1 text-sm text-slate-500">
                Supports multi-page PDF documents and high-resolution JPG or PNG images
              </p>
            </div>

            {fileError && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-600" />
                <span>{fileError}</span>
              </div>
            )}

            {/* Uploaded Files List */}
            {files.length > 0 && (
              <ul className="mt-5 divide-y divide-slate-100 border-t border-slate-200">
                {files.map((item) => (
                  <li key={item.id} className="py-3.5 flex items-center justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div
                        className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                          item.kind === 'pdf'
                            ? 'bg-blue-50 text-blue-700'
                            : 'bg-violet-50 text-violet-700'
                        }`}
                      >
                        {item.kind === 'pdf' ? (
                          <FileText className="w-5 h-5" />
                        ) : (
                          <FileImage className="w-5 h-5" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-slate-900 truncate">{item.name}</p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 tabular-nums">
                          <span>{formatFileSize(item.size)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-slate-700">
                            {item.analyzing
                              ? 'Counting pages…'
                              : `${item.pageCount} ${item.pageCount === 1 ? 'page' : 'pages'}`}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-700 font-medium">
                            {item.analyzing ? `${item.progress}%` : 'Ready'}
                          </span>
                        </div>
                        {/* Progress bar */}
                        <div className="mt-2 h-1.5 w-full max-w-xs bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-200 ${
                              item.analyzing ? 'bg-blue-500' : 'bg-emerald-500'
                            }`}
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => removeFile(item.id)}
                      aria-label={`Remove ${item.name}`}
                      className="min-w-[44px] min-h-[44px] rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 flex items-center justify-center transition-colors shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Step 2: Printing Settings */}
          <section className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-7 shadow-xs space-y-7">
            <div>
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900">
                2. Printing Settings
              </h2>
              <p className="text-sm text-slate-500 mt-0.5">
                Customize color mode, copies, paper size, page range, and layout options.
              </p>
            </div>

            {/* Print Mode */}
            <div>
              <label className="block text-sm font-semibold text-slate-800 mb-2.5">
                Print Mode
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setPrintMode('bw')}
                  className={`p-4 rounded-xl border text-left transition-all min-h-[76px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    printMode === 'bw'
                      ? 'border-blue-600 bg-blue-50/50 ring-1 ring-blue-600'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 text-sm">Black &amp; White</span>
                    <span className="font-mono text-sm font-bold text-blue-700 tabular-nums">
                      {formatINR(rates.bwRate)}/page
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Crisp grayscale laser print for forms, resumes, and notes.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setPrintMode('color')}
                  className={`p-4 rounded-xl border text-left transition-all min-h-[76px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600 ${
                    printMode === 'color'
                      ? 'border-violet-600 bg-violet-50/50 ring-1 ring-violet-600'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 text-sm">Color</span>
                    <span className="font-mono text-sm font-bold text-violet-700 tabular-nums">
                      {formatINR(rates.colorRate)}/page
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Full vibrant color for ID copies, certificates, charts, and photos.
                  </p>
                </button>
              </div>
            </div>

            {/* Copies & Orientation Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-2 border-t border-slate-100">
              {/* Copies */}
              <div>
                <label htmlFor="copies-input" className="block text-sm font-semibold text-slate-800 mb-2.5">
                  Number of Copies
                </label>
                <div className="inline-flex items-center border border-slate-300 rounded-xl overflow-hidden bg-white">
                  <button
                    type="button"
                    onClick={() => setCopies((c) => Math.max(1, c - 1))}
                    disabled={copies <= 1}
                    aria-label="Decrease copies"
                    className="w-12 h-11 flex items-center justify-center text-slate-700 hover:bg-slate-100 disabled:opacity-40 transition-colors"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <input
                    id="copies-input"
                    type="number"
                    min={1}
                    max={500}
                    value={copies}
                    onChange={(e) => {
                      const val = Number.parseInt(e.target.value, 10);
                      if (Number.isNaN(val)) {
                        setCopies(1);
                      } else {
                        setCopies(Math.min(500, Math.max(1, val)));
                      }
                    }}
                    className="w-16 h-11 text-center font-mono font-bold text-slate-900 border-x border-slate-200 focus:outline-none tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => setCopies((c) => Math.min(500, c + 1))}
                    aria-label="Increase copies"
                    className="w-12 h-11 flex items-center justify-center text-slate-700 hover:bg-slate-100 transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Orientation */}
              <div>
                <span className="block text-sm font-semibold text-slate-800 mb-2.5">
                  Orientation
                </span>
                <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
                  {(['Portrait', 'Landscape'] as const).map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => setOrientation(dir)}
                      className={`h-10 rounded-lg text-sm font-semibold transition-all whitespace-nowrap ${
                        orientation === dir
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {dir}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Paper Size */}
            <div className="pt-2 border-t border-slate-100">
              <span className="block text-sm font-semibold text-slate-800 mb-2.5">
                Paper Size
              </span>
              <div className="flex flex-wrap gap-2">
                {PAPER_SIZES.map((size) => (
                  <button
                    key={size}
                    type="button"
                    onClick={() => setPaperSize(size)}
                    className={`min-w-[68px] h-11 px-4 rounded-xl text-sm font-semibold border transition-colors whitespace-nowrap ${
                      paperSize === size
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-slate-700 border-slate-300 hover:border-slate-400'
                    }`}
                  >
                    {size}
                  </button>
                ))}
              </div>
            </div>

            {/* Pages Selection */}
            <div className="pt-2 border-t border-slate-100">
              <span className="block text-sm font-semibold text-slate-800 mb-2.5">
                Pages to Print
              </span>
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl max-w-sm">
                <button
                  type="button"
                  onClick={() => setPageRangeType('all')}
                  className={`h-10 rounded-lg text-sm font-semibold transition-all whitespace-nowrap ${
                    pageRangeType === 'all'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All Pages
                </button>
                <button
                  type="button"
                  onClick={() => setPageRangeType('custom')}
                  className={`h-10 rounded-lg text-sm font-semibold transition-all whitespace-nowrap ${
                    pageRangeType === 'custom'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Custom Pages
                </button>
              </div>

              {pageRangeType === 'custom' && (
                <div className="mt-3 max-w-md">
                  <input
                    type="text"
                    value={customPages}
                    onChange={(e) => setCustomPages(e.target.value)}
                    placeholder="Example: 1-3, 5, 7-9"
                    aria-label="Custom page range"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-300 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  {files.length > 0 && customParseResult && (
                    <p
                      className={`mt-1.5 text-xs ${
                        customParseResult.valid ? 'text-emerald-700 font-medium' : 'text-red-600'
                      }`}
                    >
                      {customParseResult.valid
                        ? `${customParseResult.pageCount} of ${totalDocumentPages} pages selected for printing.`
                        : customParseResult.error}
                    </p>
                  )}
                  {files.length === 0 && (
                    <p className="mt-1.5 text-xs text-slate-500">
                      Upload documents first to validate custom page ranges.
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Additional Options: Duplex & Optional Mobile Number */}
            <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-6 items-start">
              {/* Double-sided printing */}
              <div className="flex items-center justify-between gap-4 p-4 rounded-xl border border-slate-200 bg-slate-50/50">
                <div>
                  <span className="block text-sm font-semibold text-slate-900">
                    Double-Sided (Duplex)
                  </span>
                  <span className="block text-xs text-slate-500 mt-0.5">
                    Print on both front and back of each sheet
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={duplex}
                  aria-label="Toggle double-sided printing"
                  onClick={() => setDuplex((d) => !d)}
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    duplex ? 'bg-blue-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-xs transition-transform ${
                      duplex ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Optional Mobile Number */}
              <div>
                <label
                  htmlFor="mobile-number-input"
                  className="block text-sm font-semibold text-slate-800 mb-1.5"
                >
                  Mobile Number <span className="font-normal text-slate-500">(Optional)</span>
                </label>
                <input
                  id="mobile-number-input"
                  type="tel"
                  inputMode="tel"
                  value={mobileNumber}
                  onChange={(e) => setMobileNumber(e.target.value)}
                  placeholder="e.g., 9876543210"
                  maxLength={16}
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-300 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <p className="mt-1 text-xs text-slate-500">
                  Helps the shop contact you or locate your prints quickly at the counter.
                </p>
              </div>
            </div>
          </section>
        </div>

        {/* Right 4 Columns: Live Price Calculator & Order Submission */}
        <aside className="lg:col-span-4 lg:sticky lg:top-24">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Order Summary
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Instant price calculation in INR
                </p>
              </div>
              <Printer className="w-5 h-5 text-blue-600" />
            </div>

            <dl className="space-y-3 text-sm">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">Total Uploaded Files</dt>
                <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                  {files.length}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">Total Pages to Print</dt>
                <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                  {billablePages}
                  {pageRangeType === 'custom' && totalDocumentPages > 0 && (
                    <span className="text-slate-400 font-normal"> / {totalDocumentPages}</span>
                  )}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">Printing Mode</dt>
                <dd className="font-semibold text-slate-900">
                  {printMode === 'color' ? 'Color' : 'Black & White'} ({formatINR(activeRate)})
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">Copies</dt>
                <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                  {copies}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">Paper &amp; Layout</dt>
                <dd className="font-medium text-slate-800 text-right">
                  {paperSize} · {orientation}
                  {duplex ? ' · Duplex' : ''}
                </dd>
              </div>
            </dl>

            {/* Formula & Total Price */}
            <div className="pt-4 border-t border-slate-200 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500 font-mono tabular-nums">
                <span>Formula</span>
                <span>
                  {billablePages} × {copies} × {formatINR(activeRate)}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm font-bold text-slate-900">Estimated Total</span>
                <span className="font-mono text-3xl font-extrabold text-blue-700 tabular-nums">
                  {formatINR(totalPrice)}
                </span>
              </div>
            </div>

            {/* Payment Method Notice */}
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-slate-900">Payment: Cash at Counter</span>
                <p className="text-slate-500 mt-0.5">
                  No online prepayment required. Show your Order ID and pay at pickup.
                </p>
              </div>
            </div>

            {/* Submission Upload Progress */}
            {submitting && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-medium text-blue-700 tabular-nums">
                  <span>Uploading documents securely…</span>
                  <span>{uploadPercent}%</span>
                </div>
                <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 rounded-full transition-all duration-150"
                    style={{ width: `${uploadPercent}%` }}
                  />
                </div>
              </div>
            )}

            {submitError && (
              <div
                role="alert"
                className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                <span>{submitError}</span>
              </div>
            )}

            {/* Primary CTA Button */}
            <button
              type="button"
              onClick={() => void handleSubmitOrder()}
              disabled={!canSubmit}
              className="w-full h-13 rounded-xl bg-gradient-to-r from-blue-600 to-violet-700 hover:from-blue-700 hover:to-violet-800 disabled:from-slate-300 disabled:to-slate-300 disabled:cursor-not-allowed text-white font-display font-bold text-sm tracking-wide shadow-sm transition-all active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
            >
              {submitting ? 'SENDING PRINT REQUEST…' : 'SEND PRINT REQUEST'}
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
