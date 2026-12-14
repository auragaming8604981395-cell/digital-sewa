export type PrintMode = 'bw' | 'color';
export type PaperSize = 'A4' | 'A3' | 'A5' | 'Legal' | 'Letter';
export type PageRangeType = 'all' | 'custom';
export type Orientation = 'Portrait' | 'Landscape';
export type OrderStatus =
  | 'Pending'
  | 'Picked'
  | 'Printing'
  | 'Printed'
  | 'Completed'
  | 'Cancelled';

export const PAPER_SIZES: readonly PaperSize[] = ['A4', 'A3', 'A5', 'Legal', 'Letter'];

export const ORDER_STATUSES: readonly OrderStatus[] = [
  'Pending',
  'Picked',
  'Printing',
  'Printed',
  'Completed',
  'Cancelled',
];

export const ACTIVE_STATUS_STEPS: readonly OrderStatus[] = [
  'Pending',
  'Picked',
  'Printing',
  'Printed',
  'Completed',
];

export const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_FILES_PER_ORDER = 15;
export const ALLOWED_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png'] as const;

export interface PrintingRates {
  bwRate: number;
  colorRate: number;
}

export interface OrderFileRecord {
  id: number;
  orderId: string;
  originalName: string;
  mimeType: string;
  fileSize: number;
  pageCount: number;
}

export interface PrintOrderRecord {
  orderId: string;
  printMode: PrintMode;
  copies: number;
  paperSize: PaperSize;
  pageRangeType: PageRangeType;
  customPages: string;
  orientation: Orientation;
  duplex: boolean;
  mobileNumber: string;
  totalFiles: number;
  totalDocumentPages: number;
  billablePages: number;
  ratePerPage: number;
  totalPrice: number;
  paymentMethod: string;
  paymentStatus: string;
  status: OrderStatus;
  createdAt: string;
  updatedAt: string;
  files: OrderFileRecord[];
}

export interface PageRangeParseResult {
  valid: boolean;
  pageCount: number;
  pages: number[];
  error?: string;
}

/**
 * Parses a custom page selection string like "1-3, 5, 7-9" against total available pages.
 */
export function parseCustomPageSelection(
  input: string,
  maxPages: number,
): PageRangeParseResult {
  const trimmed = input.trim();
  if (!trimmed) {
    return {
      valid: false,
      pageCount: 0,
      pages: [],
      error: 'Enter page numbers or ranges (e.g., 1-3, 5, 7-9).',
    };
  }

  if (maxPages <= 0) {
    return {
      valid: false,
      pageCount: 0,
      pages: [],
      error: 'Upload at least one document first.',
    };
  }

  const tokens = trimmed.split(',').map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) {
    return {
      valid: false,
      pageCount: 0,
      pages: [],
      error: 'Enter valid page numbers (e.g., 1-3, 5).',
    };
  }

  const selected = new Set<number>();

  for (const token of tokens) {
    if (/^\d+$/.test(token)) {
      const page = Number.parseInt(token, 10);
      if (page < 1 || page > maxPages) {
        return {
          valid: false,
          pageCount: 0,
          pages: [],
          error: `Page ${page} is out of range (1–${maxPages}).`,
        };
      }
      selected.add(page);
    } else if (/^\d+\s*-\s*\d+$/.test(token)) {
      const [startRaw, endRaw] = token.split('-').map((n) => Number.parseInt(n.trim(), 10));
      if (startRaw < 1 || endRaw < 1 || startRaw > maxPages || endRaw > maxPages) {
        return {
          valid: false,
          pageCount: 0,
          pages: [],
          error: `Range ${startRaw}-${endRaw} must be within 1–${maxPages}.`,
        };
      }
      if (startRaw > endRaw) {
        return {
          valid: false,
          pageCount: 0,
          pages: [],
          error: `Range ${startRaw}-${endRaw} is reversed. Use ${endRaw}-${startRaw}.`,
        };
      }
      for (let p = startRaw; p <= endRaw; p++) {
        selected.add(p);
      }
    } else {
      return {
        valid: false,
        pageCount: 0,
        pages: [],
        error: `Invalid page syntax "${token}". Use format like 1-3, 5, 7-9.`,
      };
    }
  }

  const pages = Array.from(selected).sort((a, b) => a - b);
  return {
    valid: pages.length > 0,
    pageCount: pages.length,
    pages,
  };
}

/**
 * Formula: Total Price = Number of Pages × Number of Copies × Printing Rate
 */
export function calculatePrintTotal(
  billablePages: number,
  copies: number,
  ratePerPage: number,
): number {
  const safePages = Math.max(0, Math.floor(billablePages));
  const safeCopies = Math.max(1, Math.floor(copies));
  const safeRate = Math.max(0, ratePerPage);
  return Math.round(safePages * safeCopies * safeRate * 100) / 100;
}

export function formatINR(amount: number): string {
  return `₹${amount.toFixed(2)}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
