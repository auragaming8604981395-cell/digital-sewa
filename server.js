require('dotenv').config();
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const multer = require('multer');
const mammoth = require('mammoth');
const Razorpay = require('razorpay');
const sanitizeHtml = require('sanitize-html');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
// Prefer Node's built-in SQLite (no native add-on to download, so Windows Smart App Control has nothing to block).
let Database;
try { Database = require('node:sqlite').DatabaseSync; } catch (e) { Database = require('better-sqlite3'); }
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');
const { PDFDocument } = require('pdf-lib');

const env = process.env.example.example;
for (const k of ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET', 'ADMIN_PATH', 'ADMIN_PASSWORD', 'SESSION_SECRET']) {
  if (!env[k]) { console.error('Missing ' + k + ' in .env'); process.exit(1); }
}
const ADMIN = env.ADMIN_PATH.startsWith('/') ? env.ADMIN_PATH : '/' + env.ADMIN_PATH;
if (ADMIN.length < 12) { console.error('ADMIN_PATH must be at least 11 characters'); process.exit(1); }
const PROD = env.NODE_ENV === 'production';
const RATE = Number(env.PRICE_PER_PAGE) || 2, FEE = Number(env.EDIT_FEE) || 20, WPP = 300;
const SHOP = env.SHOP_NAME || 'Print Desk';
const UP = path.join(__dirname, 'uploads');
fs.mkdirSync(UP, { recursive: true });
const MAX_PAGES = 300;
// Types: "edit" types open in the editor; "as-is" types are printed exactly as uploaded.
const EDIT_NATIVE = ['docx', 'txt', 'md', 'html', 'htm'];
const EDIT_LO = ['doc', 'odt', 'rtf'];
const ASIS_IMG = ['jpg', 'jpeg', 'png', 'gif', 'webp'];
const ASIS_LO = ['ppt', 'pptx', 'odp', 'xls', 'xlsx', 'ods', 'csv'];
const SOFFICE = env.SOFFICE_PATH || 'soffice';
let HAS_LO = false;
execFile(SOFFICE, ['--version'], { timeout: 30000 }, err => {
  HAS_LO = !err;
  console.log(HAS_LO ? 'LibreOffice found: all file types enabled.' : 'LibreOffice NOT found: only PDF, images, .docx, text and HTML are enabled.');
});
const allowed = () => [...EDIT_NATIVE, 'pdf', ...ASIS_IMG, ...(HAS_LO ? [...EDIT_LO, ...ASIS_LO] : [])];
const MIME = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

let queue = Promise.resolve();
function lo(buf, ext, fmt) {
  const run = () => new Promise((resolve, reject) => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-'));
    const input = path.join(base, 'in.' + ext), out = path.join(base, 'out'), prof = path.join(base, 'prof');
    fs.mkdirSync(out); fs.writeFileSync(input, buf);
    const done = (err, val) => { fs.rmSync(base, { recursive: true, force: true }); err ? reject(err) : resolve(val); };
    const url = 'file://' + (prof.startsWith('/') ? '' : '/') + prof.replace(/\\/g, '/');
    execFile(SOFFICE, ['-env:UserInstallation=' + url, '--headless', '--norestore', '--convert-to', fmt, '--outdir', out, input],
      { timeout: 90000 }, e => {
        try { const f = fs.readdirSync(out)[0]; if (e || !f) return done(new Error('convert failed')); done(null, fs.readFileSync(path.join(out, f))); }
        catch (x) { done(x); }
      });
  });
  const p = queue.then(run); queue = p.catch(() => {}); return p;
}
const isPdf = b => b.slice(0, 5).toString() === '%PDF-';
const imgType = b => (b[0] === 0x89 && b[1] === 0x50) ? 'png' : (b[0] === 0xFF && b[1] === 0xD8) ? 'jpg'
  : b.slice(0, 4).toString() === 'GIF8' ? 'gif' : (b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP') ? 'webp' : null;
async function countPages(data, kind) {
  if (kind === 'image') return 1;
  const n = (await PDFDocument.load(data, { ignoreEncryption: true, updateMetadata: false })).getPageCount();
  if (n > MAX_PAGES) throw new Error('too long');
  return n;
}
const findUpload = id => (TOKEN.test(id || '') ? fs.readdirSync(UP).find(n => n.startsWith(id + '.')) : null) || null;

const rzp = new Razorpay({ key_id: env.RAZORPAY_KEY_ID, key_secret: env.RAZORPAY_KEY_SECRET });
const db = new Database(env.DB_FILE || path.join(__dirname, 'orders.db'));
db.exec('PRAGMA journal_mode = WAL');
db.exec(`CREATE TABLE IF NOT EXISTS orders(
  id INTEGER PRIMARY KEY, token TEXT UNIQUE NOT NULL, name TEXT, phone TEXT, html TEXT,
  pages INTEGER, amount INTEGER, rzp_order TEXT UNIQUE, rzp_payment TEXT,
  status TEXT NOT NULL DEFAULT 'created', created INTEGER, paid_at INTEGER, printed_at INTEGER)`);
for (const c of ["kind TEXT DEFAULT 'edit'", 'file TEXT']) { try { db.exec('ALTER TABLE orders ADD COLUMN ' + c); } catch (e) {} }
// every hour: delete unpaid orders and uploaded files older than 2 days that no order uses
setInterval(() => {
  const old = Date.now() - 172800000;
  db.prepare("DELETE FROM orders WHERE status='created' AND created < ?").run(old);
  const used = new Set(db.prepare('SELECT file FROM orders WHERE file IS NOT NULL').all().map(r => r.file));
  for (const f of fs.readdirSync(UP)) {
    const p = path.join(UP, f);
    if (!used.has(f) && fs.statSync(p).mtimeMs < old) fs.rmSync(p, { force: true });
  }
}, 3600000).unref();

const TOKEN = /^[a-f0-9]{32}$/;
const clean = h => sanitizeHtml(String(h || ''), {
  allowedTags: ['p', 'br', 'b', 'strong', 'i', 'em', 'u', 'mark', 'span', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'img'],
  allowedAttributes: { span: ['style'], img: ['src', 'alt'] },
  allowedSchemesByTag: { img: ['data'] },
  allowedStyles: { span: { 'background-color': [/^#[0-9a-f]{3,8}$/i, /^rgba?\([\d\s,.]+\)$/i] } }
});
const wordCount = h => (sanitizeHtml(h, { allowedTags: [], allowedAttributes: {} }).match(/\S+/g) || []).length;
const safeEq = (a, b) => { const A = Buffer.from(String(a)), B = Buffer.from(String(b)); return A.length === B.length && crypto.timingSafeEqual(A, B); };
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest('hex');


function markPaid(rzpOrder, paymentId) {
  return db.prepare("UPDATE orders SET status='paid', rzp_payment=?, paid_at=? WHERE rzp_order=? AND status='created'")
    .run(paymentId, Date.now(), rzpOrder).changes;
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://checkout.razorpay.com'],
      frameSrc: ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com'],
      connectSrc: ["'self'", 'https://lumberjack.razorpay.com', 'https://api.razorpay.com'],
      imgSrc: ["'self'", 'data:', 'https://*.razorpay.com'],
      styleSrc: ["'self'", "'unsafe-inline'"],
      formAction: ["'self'", 'https://api.razorpay.com'],
      ...(PROD ? {} : { upgradeInsecureRequests: null })
    }
  }
}));

// Razorpay webhook: needs the raw body, so it is registered before express.json()
app.post('/api/webhook', express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
  const sig = req.get('X-Razorpay-Signature') || '';
  if (!safeEq(sig, hmac(env.RAZORPAY_WEBHOOK_SECRET, req.body))) return res.status(400).end();
  try {
    const ev = JSON.parse(req.body.toString('utf8'));
    if (ev.event === 'order.paid' || ev.event === 'payment.captured') {
      const pay = ev.payload.payment.entity;
      const o = db.prepare('SELECT amount FROM orders WHERE rzp_order=?').get(pay.order_id);
      if (o && pay.amount === o.amount && pay.status === 'captured') markPaid(pay.order_id, pay.id);
    }
  } catch (e) { console.error('webhook', e.message); }
  res.json({ ok: true });
});

app.use(express.json({ limit: '8mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/config', (req, res) => res.json({ shop: SHOP, rate: RATE, fee: FEE, wpp: WPP, lo: HAS_LO, accept: allowed().map(e => '.' + e).join(',') }));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
const textToHtml = t => t.split(/\n{2,}/).map(p => '<p>' + sanitizeHtml(p, { allowedTags: [], allowedAttributes: {} }).replace(/\n/g, '<br>') + '</p>').join('');
app.post('/api/convert', rateLimit({ windowMs: 600000, limit: 30 }), upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file received.' });
    const buf = req.file.buffer, ext = path.extname(req.file.originalname).slice(1).toLowerCase();
    if (!allowed().includes(ext)) return res.status(400).json({ error: 'This file type is not supported here.' });
    let html;
    if (ext === 'docx') html = (await mammoth.convertToHtml({ buffer: buf })).value;
    else if (ext === 'txt' || ext === 'md') html = textToHtml(buf.toString('utf8'));
    else if (ext === 'html' || ext === 'htm') html = buf.toString('utf8');
    else if (EDIT_LO.includes(ext)) html = (await mammoth.convertToHtml({ buffer: await lo(buf, ext, 'docx') })).value;
    else {
      let data, kind, fext;
      if (ext === 'pdf') { if (!isPdf(buf)) throw new Error('bad pdf'); data = buf; kind = 'pdf'; fext = 'pdf'; }
      else if (ASIS_IMG.includes(ext)) { fext = imgType(buf); if (!fext) throw new Error('bad image'); data = buf; kind = 'image'; }
      else { data = await lo(buf, ext, 'pdf'); kind = 'pdf'; fext = 'pdf'; }
      const pages = await countPages(data, kind);
      const upId = crypto.randomBytes(16).toString('hex');
      fs.writeFileSync(path.join(UP, upId + '.' + fext), data);
      return res.json({ mode: 'file', upId, kind, pages, name: req.file.originalname.slice(0, 80) });
    }
    res.json({ mode: 'edit', html: clean(html) });
  } catch (e) {
    res.status(400).json({ error: e.message === 'too long' ? 'This file has more than ' + MAX_PAGES + ' pages. Please contact the shop.' : 'Could not read this file. It may be damaged or password-protected.' });
  }
});

app.get('/api/preview/:id', (req, res) => {
  const f = findUpload(req.params.id);
  if (!f) return res.status(404).end();
  res.sendFile(path.join(UP, f), { headers: { 'Content-Type': MIME[f.split('.').pop()], 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store' } });
});

// Create the order. The price is always calculated here, never trusted from the browser.
app.post('/api/orders', rateLimit({ windowMs: 600000, limit: 20 }), async (req, res) => {
  try {
    const name = String(req.body.name || '').trim(), phone = String(req.body.phone || '').replace(/\D/g, '').slice(-10);
    if (name.length < 2 || name.length > 80 || phone.length !== 10) return res.status(400).json({ error: 'Enter your name and a 10-digit phone number.' });
    let kind = 'edit', html = '', file = null, pages, amount;
    if (req.body.upId) {
      file = findUpload(req.body.upId);
      if (!file) return res.status(400).json({ error: 'Your file expired. Please upload it again.' });
      kind = file.endsWith('.pdf') ? 'pdf' : 'image';
      pages = await countPages(fs.readFileSync(path.join(UP, file)), kind);
      amount = pages * RATE * 100;
    } else {
      html = clean(req.body.html);
      const words = wordCount(html);
      if (!words) return res.status(400).json({ error: 'The document is empty.' });
      pages = Math.max(1, Math.ceil(words / WPP));
      amount = (pages * RATE + FEE) * 100;
    }
    const token = crypto.randomBytes(16).toString('hex');
    const o = await rzp.orders.create({ amount, currency: 'INR', receipt: token, notes: { name, phone } });
    db.prepare('INSERT INTO orders(token,name,phone,html,pages,amount,rzp_order,created,kind,file) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(token, name, phone, html, pages, amount, o.id, Date.now(), kind, file);
    res.json({ token, key: env.RAZORPAY_KEY_ID, rzpOrder: o.id, amount, pages });
  } catch (e) { console.error('order', e); res.status(500).json({ error: 'Could not start payment. Try again.' }); }
});

app.post('/api/verify', rateLimit({ windowMs: 600000, limit: 40 }), (req, res) => {
  const { token, razorpay_order_id: oid, razorpay_payment_id: pid, razorpay_signature: sig } = req.body || {};
  if (!TOKEN.test(token || '') || !oid || !pid || !sig) return res.status(400).json({ error: 'Bad request' });
  const o = db.prepare('SELECT rzp_order FROM orders WHERE token=?').get(token);
  if (!o || o.rzp_order !== oid) return res.status(404).json({ error: 'Order not found' });
  if (!safeEq(sig, hmac(env.RAZORPAY_KEY_SECRET, oid + '|' + pid))) return res.status(400).json({ error: 'Payment could not be verified' });
  markPaid(oid, pid);
  res.json({ ok: true });
});

app.get('/api/orders/:token', (req, res) => {
  if (!TOKEN.test(req.params.token)) return res.status(404).end();
  const o = db.prepare('SELECT status,pages,amount FROM orders WHERE token=?').get(req.params.token);
  if (!o) return res.status(404).end();
  res.json({ status: o.status, pages: o.pages, amount: o.amount });
});
app.get('/api/orders/:token/document', (req, res) => {
  if (!TOKEN.test(req.params.token)) return res.status(404).end();
  const o = db.prepare("SELECT kind,html FROM orders WHERE token=? AND status='paid'").get(req.params.token);
  if (!o) return res.status(402).json({ error: 'Payment not completed.' });
  o.kind === 'edit' ? res.json({ kind: 'edit', html: o.html }) : res.json({ kind: o.kind, url: '/api/orders/' + req.params.token + '/file' });
});
const sendOrderFile = (o, res) => res.sendFile(path.join(UP, o.file), { headers: { 'Content-Type': MIME[o.file.split('.').pop()], 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store' } });
app.get('/api/orders/:token/file', (req, res) => {
  if (!TOKEN.test(req.params.token)) return res.status(404).end();
  const o = db.prepare("SELECT file FROM orders WHERE token=? AND status='paid' AND file IS NOT NULL").get(req.params.token);
  o ? sendOrderFile(o, res) : res.status(402).end();
});

// ---------- Hidden admin portal: no link anywhere, secret path, password, signed cookie ----------
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim()).filter(Boolean)
  .map(c => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
const isAdmin = req => {
  const [exp, sig] = String(cookies(req).adm || '').split('.');
  return !!exp && !!sig && Number(exp) > Date.now() && safeEq(sig, hmac(env.SESSION_SECRET, 'adm:' + exp));
};
const needAdmin = (req, res, next) => isAdmin(req) ? next() : res.status(401).json({ error: 'Login required' });
const noIndex = (req, res, next) => { res.set('X-Robots-Tag', 'noindex, nofollow'); res.set('Cache-Control', 'no-store'); next(); };

const admin = express.Router();
admin.use(noIndex);
admin.get('/', (req, res, next) => {
  // the page loads admin.js by a relative link, so the address must end in a slash
  if (!req.originalUrl.split('?')[0].endsWith('/')) return res.redirect(ADMIN + '/');
  next();
});
admin.get('/', (req, res) => res.sendFile(path.join(__dirname, 'private', 'admin.html')));
admin.get('/admin.js', (req, res) => res.sendFile(path.join(__dirname, 'private', 'admin.js')));
admin.get('/api/me', (req, res) => res.json({ in: isAdmin(req) }));
admin.post('/login', rateLimit({ windowMs: 900000, limit: 5, standardHeaders: true }), (req, res) => {
  const ok = safeEq(hmac('pw', String(req.body.password || '')), hmac('pw', env.ADMIN_PASSWORD));
  if (!ok) return res.status(401).json({ error: 'Wrong password' });
  const exp = Date.now() + 8 * 3600000;
  res.set('Set-Cookie', `adm=${exp}.${hmac(env.SESSION_SECRET, 'adm:' + exp)}; HttpOnly; SameSite=Strict; Path=${ADMIN}; Max-Age=28800${PROD ? '; Secure' : ''}`);
  res.json({ ok: true });
});
admin.post('/logout', (req, res) => { res.set('Set-Cookie', `adm=; HttpOnly; SameSite=Strict; Path=${ADMIN}; Max-Age=0`); res.json({ ok: true }); });
admin.get('/api/orders', needAdmin, (req, res) => res.json(db.prepare(
  'SELECT id,name,phone,pages,amount,status,kind,created,paid_at,printed_at FROM orders ORDER BY id DESC LIMIT 200').all()));
admin.get('/api/orders/:id', needAdmin, (req, res) => {
  const o = db.prepare("SELECT id,name,phone,pages,amount,kind,html,printed_at FROM orders WHERE id=? AND status='paid'").get(Number(req.params.id));
  o ? res.json(o) : res.status(404).json({ error: 'Not found or not paid' });
});
admin.get('/api/orders/:id/file', needAdmin, (req, res) => {
  const o = db.prepare("SELECT file FROM orders WHERE id=? AND status='paid' AND file IS NOT NULL").get(Number(req.params.id));
  o ? sendOrderFile(o, res) : res.status(404).end();
});
admin.post('/api/orders/:id/printed', needAdmin, (req, res) => {
  db.prepare("UPDATE orders SET printed_at=? WHERE id=? AND status='paid'").run(Date.now(), Number(req.params.id));
  res.json({ ok: true });
});
app.use(ADMIN, admin);

app.listen(Number(env.PORT) || 3000, () => console.log('Print Desk running on port ' + (env.PORT || 3000)));
