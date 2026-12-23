import { regNo, withTable } from './register.js';
import { signedIn } from './session.js';

// A leading =, +, - or @ would run as a formula when the file opens in Excel.
const cell = s => `"${String(s).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
const PRIVATE = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' };
const reply = (body, status = 200) => Response.json(body, { status, headers: PRIVATE });

const COLUMNS = [['Reg No', r => regNo(r.id)],
  ['Registered', r => new Date(r.registered_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })],
  ['Name', r => r.name], ['Date of birth', r => r.dob], ['Gender', r => r.gender], ['WhatsApp', r => r.whatsapp],
  ['Membership', r => r.membership], ['Playing style', r => r.style], ['T-shirt', r => r.size]];

export async function listPlayers(request, { sql, get, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const params = new URL(request.url).searchParams;
  const file = params.get('file');
  if (file) {
    if (!/^(photos|payments)\/[0-9a-f-]{36}\.jpg$/.test(file)) return reply({ message: 'Not found' }, 404);
    const found = await get(file, { access: 'private' });
    if (found?.statusCode !== 200) return reply({ message: 'Not found' }, 404);
    // Photos repeat in the list, so the admin's own browser may keep them for ten minutes.
    const cache = file.startsWith('photos/') ? 'private, max-age=600' : PRIVATE['cache-control'];
    return new Response(found.stream, { headers: { ...PRIVATE, 'cache-control': cache, 'content-type': 'image/jpeg' } });
  }
  const rows = await withTable(sql, () => sql`SELECT * FROM players ORDER BY id DESC`);
  if (params.has('csv')) {
    const lines = [COLUMNS.map(c => cell(c[0])), ...rows.reverse().map(r => COLUMNS.map(c => cell(c[1](r))))].map(l => l.join(','));
    return new Response('\ufeff' + lines.join('\r\n'), { headers: { ...PRIVATE, 'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="cricmania-players.csv"' } });
  }
  return reply({ players: rows.map(({ name_key, ...r }) => ({ ...r, regNo: regNo(r.id) })) });
}

/** Permanently deletes one player and their two pictures. */
export async function deletePlayer(request, { sql, del, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!/^[1-9]\d{0,8}$/.test(id)) return reply({ message: 'Player not found.' }, 404);
  const [row] = await withTable(sql, () => sql`DELETE FROM players WHERE id = ${Number(id)} RETURNING photo, payment`);
  if (!row) return reply({ message: 'This player was already deleted.' }, 404);
  try {
    await del([row.photo, row.payment]);
  } catch (err) {
    console.error('Pictures left behind', row, err);
    return reply({ ok: true, warning: "The player was deleted, but their pictures couldn't be removed from Vercel's storage." });
  }
  return reply({ ok: true });
}
