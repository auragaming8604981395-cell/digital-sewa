import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { PDFDocument } from 'pdf-lib';
import {
  claimInitialAdminPassword,
  extractBearerToken,
  isAdminConfigured,
  isEnvPasswordActive,
  issueAdminToken,
  requireAdminAuth,
  revokeAdminToken,
  verifyAdminPassword,
  verifyAdminToken,
} from './src/server/auth.ts';
import {
  createOrder,
  deleteOrderAndReturnStoredFiles,
  getAdminSummary,
  getOrderById,
  getRates,
  getStoredFileById,
  listOrders,
  updateOrderStatus,
  updateRates,
} from './src/server/db.ts';
import {
  ALLOWED_EXTENSIONS,
  MAX_FILES_PER_ORDER,
  MAX_FILE_SIZE_BYTES,
  ORDER_STATUSES,
  PAPER_SIZES,
  calculatePrintTotal,
  parseCustomPageSelection,
  type OrderStatus,
  type Orientation,
  type PageRangeType,
  type PaperSize,
  type PrintMode,
} from './src/shared/printUtils.ts';

// Load .env.local first (developer overrides), then .env. Real env vars always win.
dotenv.config({ path: '.env.local' });
dotenv.config();

const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const PORT = Number.parseInt(process.env.PORT ?? '3000', 10) || 3000;
const UPLOADS_DIR = path.resolve(process.env.UPLOADS_DIR?.trim() || path.join(process.cwd(), 'uploads'));
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// In production the admin portal must never be claimable by the first visitor.
if (IS_PRODUCTION) {
  const missing: string[] = [];
  if (!process.env.ADMIN_PASSWORD?.trim()) missing.push('ADMIN_PASSWORD');
  if ((process.env.SESSION_SECRET?.trim().length ?? 0) < 16) missing.push('SESSION_SECRET (16+ chars)');
  if (missing.length > 0) {
    console.error(`Refusing to start in production. Set these environment variables: ${missing.join(', ')}`);
    process.exit(1);
  }
}

// Tiny in-memory login throttle (per IP): 8 attempts / 15 min.
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
function loginThrottled(ip: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || entry.resetAt < now) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return false;
  }
  entry.count += 1;
  return entry.count > 8;
}

// Secure path confinement helper
function resolveConfinedUploadPath(storedFilename: string): string | null {
  if (!storedFilename || storedFilename.includes('/') || storedFilename.includes('\\')) {
    return null;
  }
  const resolved = path.resolve(UPLOADS_DIR, storedFilename);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function safeUnlink(filePath: string | null | undefined): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (err) {
    console.error('Failed to remove file:', err);
  }
}

// Validate uploaded file magic bytes against declared format
function detectFileSignature(filePath: string): 'pdf' | 'jpeg' | 'png' | null {
  const fd = fs.openSync(filePath, 'r');
  try {
    const header = Buffer.alloc(8);
    const bytesRead = fs.readSync(fd, header, 0, 8, 0);
    if (bytesRead < 4) return null;

    // PDF: %PDF-
    if (
      header[0] === 0x25 &&
      header[1] === 0x50 &&
      header[2] === 0x44 &&
      header[3] === 0x46
    ) {
      return 'pdf';
    }
    // JPEG: FF D8 FF
    if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
      return 'jpeg';
    }
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytesRead >= 8 &&
      header[0] === 0x89 &&
      header[1] === 0x50 &&
      header[2] === 0x4e &&
      header[3] === 0x47 &&
      header[4] === 0x0d &&
      header[5] === 0x0a &&
      header[6] === 0x1a &&
      header[7] === 0x0a
    ) {
      return 'png';
    }
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

async function countPdfPages(filePath: string): Promise<number> {
  try {
    const bytes = await fs.promises.readFile(filePath);
    const pdfDoc = await PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    return Math.max(1, pdfDoc.getPageCount());
  } catch {
    // Fallback lightweight regex scan for /Type /Page markers if a non-standard PDF fails strict parse
    try {
      const content = await fs.promises.readFile(filePath, 'latin1');
      const matches = content.match(/\/Type\s*\/Page\b(?!s)/g);
      return matches && matches.length > 0 ? matches.length : 1;
    } catch {
      return 1;
    }
  }
}

function generateUniqueOrderId(): string {
  const year = new Date().getFullYear();
  for (let attempt = 0; attempt < 10; attempt++) {
    const rand = crypto.randomInt(100000, 999999);
    const candidate = `DS-${year}-${rand}`;
    if (!getOrderById(candidate)) {
      return candidate;
    }
  }
  return `DS-${year}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function sanitizeDownloadName(name: string): string {
  const cleaned = path
    .basename(name)
    .replace(/[^\w.\- ()]/g, '_')
    .slice(0, 120);
  return cleaned || 'document';
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_EXTENSIONS.includes(ext as (typeof ALLOWED_EXTENSIONS)[number])
      ? ext
      : '.bin';
    const randomName = `${crypto.randomBytes(16).toString('hex')}${safeExt}`;
    cb(null, randomName);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: MAX_FILES_PER_ORDER,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const allowedMimes = new Set(['application/pdf', 'image/jpeg', 'image/jpg', 'image/png']);
    if (
      !ALLOWED_EXTENSIONS.includes(ext as (typeof ALLOWED_EXTENSIONS)[number]) ||
      !allowedMimes.has(file.mimetype.toLowerCase())
    ) {
      cb(new Error(`Unsupported file format "${file.originalname}". Only PDF, JPG, JPEG, and PNG are allowed.`));
      return;
    }
    cb(null, true);
  },
});

async function startServer(): Promise<void> {
  const app = express();
  // Behind a reverse proxy (nginx, Cloudflare): use the real client IP for throttling.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // Public: Current printing rates
  app.get('/api/rates', (_req, res) => {
    try {
      res.json(getRates());
    } catch (error) {
      console.error('Failed to load rates:', error);
      res.status(500).json({ error: 'Unable to load printing rates.' });
    }
  });

  // Public: Submit a print order with multipart documents
  app.post(
    '/api/orders',
    (req: Request, res: Response, next: NextFunction) => {
      upload.array('files', MAX_FILES_PER_ORDER)(req, res, (err: unknown) => {
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(400).json({ error: 'File exceeds the maximum allowed size of 25 MB.' });
            return;
          }
          if (err.code === 'LIMIT_FILE_COUNT') {
            res.status(400).json({ error: `Maximum ${MAX_FILES_PER_ORDER} files allowed per order.` });
            return;
          }
          res.status(400).json({ error: err.message });
          return;
        }
        if (err instanceof Error) {
          res.status(400).json({ error: err.message });
          return;
        }
        next();
      });
    },
    async (req: Request, res: Response) => {
      const uploadedFiles = (req.files as Express.Multer.File[] | undefined) ?? [];

      const cleanupUploaded = () => {
        for (const f of uploadedFiles) {
          safeUnlink(f.path);
        }
      };

      try {
        if (uploadedFiles.length === 0) {
          res.status(400).json({ error: 'Please upload at least one PDF, JPG, JPEG, or PNG document.' });
          return;
        }

        // Validate print settings
        const body = req.body as Record<string, string | undefined>;
        const printMode: PrintMode = body.printMode === 'color' ? 'color' : 'bw';
        const copies = Number.parseInt(body.copies ?? '1', 10);
        if (!Number.isInteger(copies) || copies < 1 || copies > 500) {
          cleanupUploaded();
          res.status(400).json({ error: 'Number of copies must be between 1 and 500.' });
          return;
        }

        const paperSize = (body.paperSize ?? 'A4') as PaperSize;
        if (!PAPER_SIZES.includes(paperSize)) {
          cleanupUploaded();
          res.status(400).json({ error: 'Invalid paper size selected.' });
          return;
        }

        const pageRangeType: PageRangeType = body.pageRangeType === 'custom' ? 'custom' : 'all';
        const customPages = (body.customPages ?? '').trim().slice(0, 120);
        const orientation: Orientation =
          body.orientation === 'Landscape' ? 'Landscape' : 'Portrait';
        const duplex = body.duplex === 'true' || body.duplex === '1';

        const mobileRaw = (body.mobileNumber ?? '').trim();
        if (mobileRaw.length > 0 && !/^[0-9+\-\s]{7,16}$/.test(mobileRaw)) {
          cleanupUploaded();
          res.status(400).json({ error: 'Please enter a valid mobile number (7–15 digits) or leave it blank.' });
          return;
        }

        // Verify magic bytes and count pages server-side
        const processedFiles: Array<{
          originalName: string;
          storedName: string;
          mimeType: string;
          fileSize: number;
          pageCount: number;
        }> = [];

        let totalDocumentPages = 0;

        for (const file of uploadedFiles) {
          const confined = resolveConfinedUploadPath(file.filename);
          if (!confined) {
            cleanupUploaded();
            res.status(400).json({ error: 'Invalid file upload path.' });
            return;
          }

          const signature = detectFileSignature(confined);
          if (!signature) {
            cleanupUploaded();
            res.status(400).json({
              error: `File "${file.originalname}" failed content validation. Please upload a valid PDF, JPG, or PNG file.`,
            });
            return;
          }

          const pageCount = signature === 'pdf' ? await countPdfPages(confined) : 1;
          totalDocumentPages += pageCount;

          const canonicalMime =
            signature === 'pdf'
              ? 'application/pdf'
              : signature === 'png'
                ? 'image/png'
                : 'image/jpeg';

          processedFiles.push({
            originalName: path.basename(file.originalname).slice(0, 180),
            storedName: file.filename,
            mimeType: canonicalMime,
            fileSize: file.size,
            pageCount,
          });
        }

        let billablePages = totalDocumentPages;
        if (pageRangeType === 'custom') {
          const parsed = parseCustomPageSelection(customPages, totalDocumentPages);
          if (!parsed.valid) {
            cleanupUploaded();
            res.status(400).json({ error: parsed.error ?? 'Invalid custom page range.' });
            return;
          }
          billablePages = parsed.pageCount;
        }

        const rates = getRates();
        const ratePerPage = printMode === 'color' ? rates.colorRate : rates.bwRate;
        const totalPrice = calculatePrintTotal(billablePages, copies, ratePerPage);
        const orderId = generateUniqueOrderId();

        const order = createOrder({
          orderId,
          printMode,
          copies,
          paperSize,
          pageRangeType,
          customPages: pageRangeType === 'custom' ? customPages : '',
          orientation,
          duplex,
          mobileNumber: mobileRaw,
          totalFiles: processedFiles.length,
          totalDocumentPages,
          billablePages,
          ratePerPage,
          totalPrice,
          paymentMethod: 'Cash at Counter',
          paymentStatus: 'Pay at Counter',
          files: processedFiles,
        });

        res.status(201).json({ order });
      } catch (error) {
        cleanupUploaded();
        console.error('Order submission failed:', error);
        res.status(500).json({ error: 'Failed to submit print request. Please try again.' });
      }
    },
  );

  // Public: Order Tracking by Order ID
  app.get('/api/orders/track/:orderId', (req, res) => {
    try {
      const orderId = String(req.params.orderId ?? '').trim();
      if (!orderId || orderId.length > 40) {
        res.status(400).json({ error: 'Please enter a valid Order ID.' });
        return;
      }
      const order = getOrderById(orderId);
      if (!order) {
        res.status(404).json({ error: `No print order found for "${orderId}".` });
        return;
      }
      // Mask mobile number slightly on public lookup for customer privacy
      const maskedMobile =
        order.mobileNumber.length >= 4
          ? `${'•'.repeat(Math.max(0, order.mobileNumber.length - 4))}${order.mobileNumber.slice(-4)}`
          : '';
      res.json({
        order: {
          ...order,
          mobileNumber: maskedMobile,
        },
      });
    } catch (error) {
      console.error('Order lookup failed:', error);
      res.status(500).json({ error: 'Unable to track order right now.' });
    }
  });

  // Admin Auth Status
  app.get('/api/admin/status', (req, res) => {
    const token = extractBearerToken(req);
    res.json({
      configured: isAdminConfigured(),
      envManaged: isEnvPasswordActive(),
      authenticated: token ? verifyAdminToken(token) : false,
    });
  });

  // Admin First-Run Setup / Claim (locks once claimed or when ADMIN_PASSWORD env var is set)
  app.post('/api/admin/setup', (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const result = claimInitialAdminPassword(password);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    const token = issueAdminToken();
    res.status(201).json({ token });
  });

  // Admin Login
  app.post('/api/admin/login', (req, res) => {
    if (!isAdminConfigured()) {
      res.status(400).json({ error: 'Admin password has not been set up yet.' });
      return;
    }
    if (loginThrottled(req.ip ?? 'unknown')) {
      res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!verifyAdminPassword(password)) {
      res.status(401).json({ error: 'Incorrect admin password.' });
      return;
    }
    const token = issueAdminToken();
    res.json({ token });
  });

  // Admin Logout
  app.post('/api/admin/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) {
      revokeAdminToken(token);
    }
    res.json({ ok: true });
  });

  // Admin: List Orders + Earnings Summary
  app.get('/api/admin/orders', requireAdminAuth, (req, res) => {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search : '';
      const status = typeof req.query.status === 'string' ? req.query.status : 'All';
      const orders = listOrders(search, status);
      const summary = getAdminSummary();
      const rates = getRates();
      res.json({ orders, summary, rates });
    } catch (error) {
      console.error('Admin orders fetch failed:', error);
      res.status(500).json({ error: 'Failed to load orders.' });
    }
  });

  // Admin: Update Order Status
  app.patch('/api/admin/orders/:orderId/status', requireAdminAuth, (req, res) => {
    try {
      const orderId = String(req.params.orderId ?? '').trim();
      const status = req.body?.status as OrderStatus;
      if (!ORDER_STATUSES.includes(status)) {
        res.status(400).json({ error: 'Invalid order status.' });
        return;
      }
      const updated = updateOrderStatus(orderId, status);
      if (!updated) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      res.json({ order: updated, summary: getAdminSummary() });
    } catch (error) {
      console.error('Order status update failed:', error);
      res.status(500).json({ error: 'Failed to update order status.' });
    }
  });

  // Admin: Delete Order (and remove associated stored files)
  app.delete('/api/admin/orders/:orderId', requireAdminAuth, (req, res) => {
    try {
      const orderId = String(req.params.orderId ?? '').trim();
      const existing = getOrderById(orderId);
      if (!existing) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      const { deleted, storedNames } = deleteOrderAndReturnStoredFiles(existing.orderId);
      if (!deleted) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      for (const storedName of storedNames) {
        const confined = resolveConfinedUploadPath(storedName);
        safeUnlink(confined);
      }
      res.json({ deleted: true, orderId: existing.orderId, summary: getAdminSummary() });
    } catch (error) {
      console.error('Order deletion failed:', error);
      res.status(500).json({ error: 'Failed to delete order.' });
    }
  });

  // Admin: Secure File Download
  app.get('/api/admin/files/:fileId/download', requireAdminAuth, (req, res) => {
    try {
      const fileId = Number.parseInt(String(req.params.fileId ?? ''), 10);
      if (!Number.isInteger(fileId) || fileId <= 0) {
        res.status(400).json({ error: 'Invalid file ID.' });
        return;
      }
      const record = getStoredFileById(fileId);
      if (!record) {
        res.status(404).json({ error: 'File not found.' });
        return;
      }
      const confined = resolveConfinedUploadPath(record.stored_name);
      if (!confined || !fs.existsSync(confined)) {
        res.status(404).json({ error: 'Stored file is no longer available on disk.' });
        return;
      }

      const safeFilename = sanitizeDownloadName(record.original_name);
      res.setHeader('Content-Type', record.mime_type || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(confined);
    } catch (error) {
      console.error('File download failed:', error);
      res.status(500).json({ error: 'Failed to download file.' });
    }
  });

  // Admin: Update Printing Prices
  app.put('/api/admin/rates', requireAdminAuth, (req, res) => {
    try {
      const bwRate = Number(req.body?.bwRate);
      const colorRate = Number(req.body?.colorRate);
      if (
        !Number.isFinite(bwRate) ||
        !Number.isFinite(colorRate) ||
        bwRate <= 0 ||
        colorRate <= 0 ||
        bwRate > 500 ||
        colorRate > 500
      ) {
        res.status(400).json({ error: 'Printing rates must be positive numbers up to ₹500.' });
        return;
      }
      const updated = updateRates(bwRate, colorRate);
      res.json(updated);
    } catch (error) {
      console.error('Rate update failed:', error);
      res.status(500).json({ error: 'Failed to update printing rates.' });
    }
  });

  // Serve frontend (Vite middleware in dev, built dist/ in production)
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DIGITAL SEWA server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
