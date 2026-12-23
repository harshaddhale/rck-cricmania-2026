import { createHash, timingSafeEqual } from 'node:crypto';
import { regNo, withTable } from './register.js';

const hash = s => createHash('sha256').update(s).digest();
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
// A leading =, +, - or @ would run as a formula when the file opens in Excel.
const cell = s => `"${String(s).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;

export function allowed(request, password) {
  const [scheme, value] = (request.headers.get('authorization') || '').split(' ');
  if (!password || scheme !== 'Basic' || !value) return false;
  const given = Buffer.from(value, 'base64').toString().split(':').slice(1).join(':');
  return timingSafeEqual(hash(given), hash(password));
}

const COLUMNS = [['Reg No', r => regNo(r.id)],
  ['Registered', r => new Date(r.registered_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })],
  ['Name', r => r.name], ['Date of birth', r => r.dob], ['Gender', r => r.gender], ['WhatsApp', r => r.whatsapp],
  ['Membership', r => r.membership], ['Playing style', r => r.style], ['T-shirt', r => r.size]];

export async function players(request, { sql, get, password }) {
  const headers = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' };
  if (!allowed(request, password)) {
    return new Response(password ? 'Password needed.' : 'Set ADMIN_PASSWORD in Vercel, then redeploy.',
      { status: 401, headers: { ...headers, 'www-authenticate': 'Basic realm="CricMania organisers"' } });
  }
  const params = new URL(request.url).searchParams;
  const file = params.get('file');
  if (file) {
    if (!/^(photos|payments)\/[0-9a-f-]{36}\.jpg$/.test(file)) return new Response('Not found', { status: 404, headers });
    const found = await get(file, { access: 'private' });
    if (found?.statusCode !== 200) return new Response('Not found', { status: 404, headers });
    return new Response(found.stream, { headers: { ...headers, 'content-type': 'image/jpeg' } });
  }
  const rows = await withTable(sql, () => sql`SELECT * FROM players ORDER BY id`);
  if (params.has('csv')) {
    const lines = [COLUMNS.map(c => cell(c[0])), ...rows.map(r => COLUMNS.map(c => cell(c[1](r))))].map(l => l.join(','));
    return new Response('\ufeff' + lines.join('\r\n'), { headers: { ...headers, 'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="cricmania-players.csv"' } });
  }
  const link = (path, text) => `<a href="/api/players?file=${encodeURIComponent(path)}" target="_blank">${text}</a>`;
  return new Response(`<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Registered players</title>
<style>body{margin:0;padding:24px;font:15px/1.5 Montserrat,system-ui,sans-serif;color:#15201a}h1{margin:0 0 4px;font-size:26px}a{color:#0b8418;font-weight:600}
.t{overflow-x:auto;margin-top:18px}table{border-collapse:collapse;white-space:nowrap}th{background:#0b8418;color:#fff;text-align:left}td,th{padding:10px 14px}tr:nth-child(even){background:#f3f4f3}</style>
<h1>Registered players: ${rows.length}</h1><a href="/api/players?csv">Download for Excel</a>
<div class="t"><table><tr>${COLUMNS.map(c => `<th>${c[0]}</th>`).join('')}<th>Photo</th><th>Payment</th></tr>
${rows.map(r => `<tr>${COLUMNS.map(c => `<td>${esc(c[1](r))}</td>`).join('')}<td>${link(r.photo, 'Photo')}</td><td>${link(r.payment, 'Payment')}</td></tr>`).join('\n')}
</table></div></html>`, { headers: { ...headers, 'content-type': 'text/html; charset=utf-8' } });
}
