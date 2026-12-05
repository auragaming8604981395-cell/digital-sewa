# Print Desk

Customers upload a document, edit it in the browser, pay with Razorpay (UPI, cards, net banking) and print it.
Prices are calculated on the server. Payments are confirmed by checking Razorpay's signature, and again by a webhook.
The shop owner uses a hidden admin page to see paid orders and print them.

## File types
| Type | What happens |
|---|---|
| Word (.docx), text (.txt, .md), web (.html) | Opens in the editor. Price = pages × rate + editing fee |
| Word (.doc), OpenDocument (.odt), RTF | Converted by LibreOffice, then opens in the editor |
| PDF, images (JPG, PNG, GIF, WebP) | Printed exactly as sent. Price = pages × rate (no editing fee) |
| PowerPoint (.ppt, .pptx, .odp), Excel (.xls, .xlsx, .ods), CSV | Converted to PDF by LibreOffice, printed as is |

Notes: PDFs and slides are not editable in the browser, so they are printed as sent. A password-protected file is rejected.
Files over 300 pages are rejected. Without LibreOffice only PDF, images, .docx, text and HTML are accepted.

## Set up (about 15 minutes)
1. Install Node.js 18 or newer, then run `npm install` in this folder.
   To accept all file types, also install LibreOffice on the server (Ubuntu: `sudo apt install libreoffice-writer libreoffice-calc libreoffice-impress`).
   If `soffice` is not on the PATH, set `SOFFICE_PATH` in `.env`. LibreOffice conversion works best on Linux.
2. Create a Razorpay account. In **Test mode**, copy your Key ID and Key Secret (Account & Settings > API Keys).
3. Copy `.env.example` to `.env` and fill it in. Choose a long random `ADMIN_PATH` and a strong `ADMIN_PASSWORD`.
4. Run `npm start` and open http://localhost:3000.
5. Test a payment. In Razorpay test mode, pay with the UPI ID `success@razorpay`. Test card numbers are in Razorpay's docs.

## Windows: "Smart App Control has blocked part of this app"
Use Node.js 22.13 or newer. The app then uses Node's built-in SQLite and needs no unsigned add-on, which is what Smart App Control blocks.
If it still blocks something, run the app inside WSL (Ubuntu) or on a Linux server, where Smart App Control does not apply.

## Go live
1. Host it on a server with HTTPS (a small VPS, Render, Railway or similar) and set `NODE_ENV=production`.
   Keep `orders.db` and the `uploads/` folder on a disk that is not wiped on each deploy.
2. Complete Razorpay KYC, then put your **Live** keys in `.env`.
3. In Razorpay Dashboard > Webhooks, add `https://YOUR-DOMAIN/api/webhook`, choose the events `order.paid` and `payment.captured`,
   and set the secret to the same value as `RAZORPAY_WEBHOOK_SECRET`.
4. Your admin page is at `https://YOUR-DOMAIN` + the `ADMIN_PATH` you chose. It is not linked from the customer site.
   Do not share that address. To change it, edit `.env` and restart.

## How the admin portal stays hidden
- It lives at a secret path, is not linked anywhere, and is not in any list that search engines read.
- It needs a password, allows 5 tries per 15 minutes, and its login cookie only works on that path.
- The customer site never contains the admin code. The admin page files are not in the public folder.

## Files
- `server.js` backend: file conversion, orders, Razorpay, webhook, admin routes
- `public/` customer site
- `private/` admin page (served only at the secret path)
