import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import type {
  OrderFileRecord,
  OrderStatus,
  Orientation,
  PageRangeType,
  PaperSize,
  PrintMode,
  PrintOrderRecord,
  PrintingRates,
} from '../shared/printUtils.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'digital-sewa.db');

fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Initialize schema
db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS orders (
    order_id TEXT PRIMARY KEY,
    print_mode TEXT NOT NULL CHECK (print_mode IN ('bw', 'color')),
    copies INTEGER NOT NULL CHECK (copies >= 1),
    paper_size TEXT NOT NULL,
    page_range_type TEXT NOT NULL CHECK (page_range_type IN ('all', 'custom')),
    custom_pages TEXT NOT NULL DEFAULT '',
    orientation TEXT NOT NULL CHECK (orientation IN ('Portrait', 'Landscape')),
    duplex INTEGER NOT NULL DEFAULT 0,
    mobile_number TEXT NOT NULL DEFAULT '',
    total_files INTEGER NOT NULL,
    total_document_pages INTEGER NOT NULL,
    billable_pages INTEGER NOT NULL,
    rate_per_page REAL NOT NULL,
    total_price REAL NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'Cash at Counter',
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Picked', 'Printing', 'Printed', 'Completed', 'Cancelled')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS order_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id TEXT NOT NULL REFERENCES orders(order_id) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    page_count INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
  CREATE INDEX IF NOT EXISTS idx_orders_mobile ON orders(mobile_number);
  CREATE INDEX IF NOT EXISTS idx_order_files_order_id ON order_files(order_id);
`);

// Seed default rates if not present (prepared statements)
const seedSettingStmt = db.prepare(
  `INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)`,
);
seedSettingStmt.run('bw_rate', '3.00');
seedSettingStmt.run('color_rate', '8.00');

// Prepared statements for settings
const getSettingStmt = db.prepare<[string], { value: string }>(
  `SELECT value FROM settings WHERE key = ?`,
);
const upsertSettingStmt = db.prepare<[string, string]>(
  `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
   ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
);
const insertSettingIfMissingStmt = db.prepare<[string, string]>(
  `INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))`,
);

export function getRates(): PrintingRates {
  const bwRow = getSettingStmt.get('bw_rate');
  const colorRow = getSettingStmt.get('color_rate');
  const bwRate = bwRow ? Number.parseFloat(bwRow.value) : 3;
  const colorRate = colorRow ? Number.parseFloat(colorRow.value) : 8;
  return {
    bwRate: Number.isFinite(bwRate) && bwRate > 0 ? bwRate : 3,
    colorRate: Number.isFinite(colorRate) && colorRate > 0 ? colorRate : 8,
  };
}

export function updateRates(bwRate: number, colorRate: number): PrintingRates {
  const tx = db.transaction((bw: number, color: number) => {
    upsertSettingStmt.run('bw_rate', bw.toFixed(2));
    upsertSettingStmt.run('color_rate', color.toFixed(2));
  });
  tx(bwRate, colorRate);
  return getRates();
}

export function getStoredAdminPasswordHash(): string | null {
  const row = getSettingStmt.get('admin_password_hash');
  return row ? row.value : null;
}

/**
 * Atomically claims the initial admin password hash only if none exists yet.
 */
export function claimAdminPasswordHash(hash: string): boolean {
  const info = insertSettingIfMissingStmt.run('admin_password_hash', hash);
  return info.changes === 1;
}

interface RawOrderRow {
  order_id: string;
  print_mode: PrintMode;
  copies: number;
  paper_size: PaperSize;
  page_range_type: PageRangeType;
  custom_pages: string;
  orientation: Orientation;
  duplex: number;
  mobile_number: string;
  total_files: number;
  total_document_pages: number;
  billable_pages: number;
  rate_per_page: number;
  total_price: number;
  payment_method: string;
  status: OrderStatus;
  created_at: string;
  updated_at: string;
}

export interface RawOrderFileRow {
  id: number;
  order_id: string;
  original_name: string;
  stored_name: string;
  mime_type: string;
  file_size: number;
  page_count: number;
}

function mapFileRow(row: RawOrderFileRow): OrderFileRecord {
  return {
    id: row.id,
    orderId: row.order_id,
    originalName: row.original_name,
    mimeType: row.mime_type,
    fileSize: row.file_size,
    pageCount: row.page_count,
  };
}

function mapOrderRow(row: RawOrderRow, files: OrderFileRecord[]): PrintOrderRecord {
  return {
    orderId: row.order_id,
    printMode: row.print_mode,
    copies: row.copies,
    paperSize: row.paper_size,
    pageRangeType: row.page_range_type,
    customPages: row.custom_pages,
    orientation: row.orientation,
    duplex: row.duplex === 1,
    mobileNumber: row.mobile_number,
    totalFiles: row.total_files,
    totalDocumentPages: row.total_document_pages,
    billablePages: row.billable_pages,
    ratePerPage: row.rate_per_page,
    totalPrice: row.total_price,
    paymentMethod: row.payment_method,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    files,
  };
}

const insertOrderStmt = db.prepare(`
  INSERT INTO orders (
    order_id, print_mode, copies, paper_size, page_range_type, custom_pages,
    orientation, duplex, mobile_number, total_files, total_document_pages,
    billable_pages, rate_per_page, total_price, payment_method, status
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending')
`);

const insertFileStmt = db.prepare(`
  INSERT INTO order_files (
    order_id, original_name, stored_name, mime_type, file_size, page_count
  ) VALUES (?, ?, ?, ?, ?, ?)
`);

const getOrderByIdStmt = db.prepare<[string], RawOrderRow>(
  `SELECT * FROM orders WHERE UPPER(order_id) = UPPER(?)`,
);

const getFilesByOrderIdStmt = db.prepare<[string], RawOrderFileRow>(
  `SELECT id, order_id, original_name, stored_name, mime_type, file_size, page_count
   FROM order_files WHERE order_id = ? ORDER BY id ASC`,
);

const getFileByIdStmt = db.prepare<[number], RawOrderFileRow>(
  `SELECT id, order_id, original_name, stored_name, mime_type, file_size, page_count
   FROM order_files WHERE id = ?`,
);

const updateOrderStatusStmt = db.prepare<[OrderStatus, string]>(
  `UPDATE orders SET status = ?, updated_at = datetime('now') WHERE order_id = ?`,
);

const deleteOrderStmt = db.prepare<[string]>(
  `DELETE FROM orders WHERE order_id = ?`,
);

export interface CreateOrderInput {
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
  files: Array<{
    originalName: string;
    storedName: string;
    mimeType: string;
    fileSize: number;
    pageCount: number;
  }>;
}

export function createOrder(input: CreateOrderInput): PrintOrderRecord {
  const tx = db.transaction((data: CreateOrderInput) => {
    insertOrderStmt.run(
      data.orderId,
      data.printMode,
      data.copies,
      data.paperSize,
      data.pageRangeType,
      data.customPages,
      data.orientation,
      data.duplex ? 1 : 0,
      data.mobileNumber,
      data.totalFiles,
      data.totalDocumentPages,
      data.billablePages,
      data.ratePerPage,
      data.totalPrice,
      'Cash at Counter',
    );
    for (const file of data.files) {
      insertFileStmt.run(
        data.orderId,
        file.originalName,
        file.storedName,
        file.mimeType,
        file.fileSize,
        file.pageCount,
      );
    }
  });
  tx(input);

  const created = getOrderById(input.orderId);
  if (!created) {
    throw new Error('Failed to load newly created order.');
  }
  return created;
}

export function getOrderById(orderId: string): PrintOrderRecord | null {
  const row = getOrderByIdStmt.get(orderId.trim());
  if (!row) return null;
  const files = getFilesByOrderIdStmt.all(row.order_id).map(mapFileRow);
  return mapOrderRow(row, files);
}

export function getStoredFileById(fileId: number): RawOrderFileRow | null {
  return getFileByIdStmt.get(fileId) ?? null;
}

export function listOrders(search = '', statusFilter = 'All'): PrintOrderRecord[] {
  const trimmedSearch = search.trim();
  const hasSearch = trimmedSearch.length > 0;
  const hasStatus = statusFilter !== 'All' && statusFilter.trim().length > 0;

  let rows: RawOrderRow[];
  if (hasSearch && hasStatus) {
    const pattern = `%${trimmedSearch}%`;
    rows = db
      .prepare<[string, string, string], RawOrderRow>(
        `SELECT * FROM orders
         WHERE status = ? AND (UPPER(order_id) LIKE UPPER(?) OR mobile_number LIKE ?)
         ORDER BY created_at DESC`,
      )
      .all(statusFilter, pattern, pattern);
  } else if (hasSearch) {
    const pattern = `%${trimmedSearch}%`;
    rows = db
      .prepare<[string, string], RawOrderRow>(
        `SELECT * FROM orders
         WHERE UPPER(order_id) LIKE UPPER(?) OR mobile_number LIKE ?
         ORDER BY created_at DESC`,
      )
      .all(pattern, pattern);
  } else if (hasStatus) {
    rows = db
      .prepare<[string], RawOrderRow>(
        `SELECT * FROM orders WHERE status = ? ORDER BY created_at DESC`,
      )
      .all(statusFilter);
  } else {
    rows = db
      .prepare<[], RawOrderRow>(`SELECT * FROM orders ORDER BY created_at DESC`)
      .all();
  }

  return rows.map((row) => {
    const files = getFilesByOrderIdStmt.all(row.order_id).map(mapFileRow);
    return mapOrderRow(row, files);
  });
}

export interface AdminEarningsSummary {
  totalEarnings: number;
  completedEarnings: number;
  totalOrders: number;
  activeOrders: number;
  completedOrders: number;
  cancelledOrders: number;
}

export function getAdminSummary(): AdminEarningsSummary {
  const row = db
    .prepare<
      [],
      {
        total_earnings: number | null;
        completed_earnings: number | null;
        total_orders: number;
        active_orders: number;
        completed_orders: number;
        cancelled_orders: number;
      }
    >(
      `SELECT
        COALESCE(SUM(CASE WHEN status != 'Cancelled' THEN total_price ELSE 0 END), 0) AS total_earnings,
        COALESCE(SUM(CASE WHEN status = 'Completed' THEN total_price ELSE 0 END), 0) AS completed_earnings,
        COUNT(*) AS total_orders,
        SUM(CASE WHEN status IN ('Pending', 'Picked', 'Printing', 'Printed') THEN 1 ELSE 0 END) AS active_orders,
        SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) AS completed_orders,
        SUM(CASE WHEN status = 'Cancelled' THEN 1 ELSE 0 END) AS cancelled_orders
       FROM orders`,
    )
    .get();

  return {
    totalEarnings: Number(row?.total_earnings ?? 0),
    completedEarnings: Number(row?.completed_earnings ?? 0),
    totalOrders: Number(row?.total_orders ?? 0),
    activeOrders: Number(row?.active_orders ?? 0),
    completedOrders: Number(row?.completed_orders ?? 0),
    cancelledOrders: Number(row?.cancelled_orders ?? 0),
  };
}

export function updateOrderStatus(orderId: string, status: OrderStatus): PrintOrderRecord | null {
  const info = updateOrderStatusStmt.run(status, orderId);
  if (info.changes === 0) return null;
  return getOrderById(orderId);
}

/**
 * Deletes an order and returns its stored file names so the server can safely remove them from disk.
 */
export function deleteOrderAndReturnStoredFiles(orderId: string): {
  deleted: boolean;
  storedNames: string[];
} {
  const existing = getOrderByIdStmt.get(orderId);
  if (!existing) {
    return { deleted: false, storedNames: [] };
  }
  const files = getFilesByOrderIdStmt.all(existing.order_id);
  const storedNames = files.map((f) => f.stored_name);
  const info = deleteOrderStmt.run(existing.order_id);
  return { deleted: info.changes > 0, storedNames };
}
