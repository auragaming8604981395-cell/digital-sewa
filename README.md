# DIGITAL SEWA: Online Document Printing

Customers upload PDF/JPG/PNG, pick print options and get an Order ID. They pay **cash at the counter** on pickup. Orders are saved in SQLite, files on disk, and managed from a hidden admin dashboard.

## Run locally
```bash
npm install
npm run setup     # creates .env with random SESSION_SECRET + ADMIN_PASSWORD
npm run dev       # http://localhost:3000
```
Admin portal: `http://localhost:3000/admin` (no link is shown to customers).

## Deploy (any Node host / VPS)
Build `npm install && npm run build`, start `npm start`. Set env vars from `.env.example`:
`NODE_ENV=production`, `ADMIN_PASSWORD`, `SESSION_SECRET`. Keep `DATA_DIR` and `UPLOADS_DIR` on storage that survives restarts, or orders and files are lost.
