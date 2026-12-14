# DIGITAL SEWA: Online Document Printing

Customers upload PDF/JPG/PNG, pick print options and get an Order ID. They pay **cash at the counter** on pickup. Orders are saved in SQLite, files on disk, and managed from a hidden admin dashboard.

## Run locally
```bash
npm install
npm run setup     # creates .env with random SESSION_SECRET + ADMIN_PASSWORD
npm run dev       # http://localhost:3000
```
Admin portal: `http://localhost:3000/admin` (no link is shown to customers).

## Deploy on Render
Use `render.yaml` or create a Web Service manually: build `npm install && npm run build`, start `npm start`.
Attach a **persistent disk** at `/var/data` (paid plan) and set env vars from `.env.example`:
`NODE_ENV=production`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `DATA_DIR=/var/data/data`, `UPLOADS_DIR=/var/data/uploads`.
Without a disk, orders and files are lost on every restart.
