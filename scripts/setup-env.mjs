// Creates .env from .env.example with fresh random secrets. Safe: never overwrites an existing .env.
import crypto from 'node:crypto';
import fs from 'node:fs';

if (fs.existsSync('.env')) {
  console.log('.env already exists, leaving it untouched.');
  process.exit(0);
}
let text = fs.readFileSync('.env.example', 'utf8');
const secret = crypto.randomBytes(32).toString('hex');
const adminPass = crypto.randomBytes(9).toString('base64url');
text = text
  .replace(/^SESSION_SECRET=.*$/m, `SESSION_SECRET=${secret}`)
  .replace(/^ADMIN_PASSWORD=.*$/m, `ADMIN_PASSWORD=${adminPass}`);
fs.writeFileSync('.env', text, { mode: 0o600 });
console.log('Created .env');
console.log(`Admin URL:      http://localhost:3000/admin`);
console.log(`Admin password: ${adminPass}   (change it in .env if you like)`);
console.log('Next: run npm run dev');
