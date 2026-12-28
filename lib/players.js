import { randomUUID } from 'node:crypto';
import { tidyNames } from './names.js';
import { cleanPerson, isCrop, regNo, toJpeg } from './register.js';
import { GROUPS, ICONS, RETAIN_POINTS, categoryOf } from './rules.js';
import { signedIn } from './session.js';
import { withTables } from './tables.js';

// A leading =, +, - or @ would run as a formula when the file opens in Excel.
const cell = s => `"${String(s).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
const PRIVATE = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' };
export const reply = (body, status = 200) => Response.json(body, { status, headers: PRIVATE });

export const ID = /^[1-9]\d{0,8}$/;

/** Sample pictures are part of the site, not of the picture storage. */
export const isUpload = path => Boolean(path) && !path.startsWith('samples/');

const COLUMNS = [['Reg No', r => regNo(r.id)],
  ['Registered', r => new Date(r.registered_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })],
  ['Name', r => r.name], ['Date of birth', r => r.dob], ['Gender', r => r.gender], ['WhatsApp', r => r.whatsapp],
  ['Category', r => r.icon_player ? 'Icon Player' : categoryOf(r)], ['Membership', r => r.membership], ['Playing style', r => r.style], ['T-shirt', r => r.size], ['Team', r => r.team ?? '']];

export async function listPlayers(request, { sql, get, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const params = new URL(request.url).searchParams;
  const file = params.get('file');
  if (file) {
    if (!/^((photos|payments)\/[0-9a-f-]{36}\.jpg|logos\/[0-9a-f-]{36}\.png)$/.test(file)) return reply({ message: 'Not found' }, 404);
    const found = await get(file, { access: 'private' });
    if (found?.statusCode !== 200) return reply({ message: 'Not found' }, 404);
    // Photos and logos repeat in the lists, so the admin's own browser may keep them for ten minutes.
    const cache = file.startsWith('payments/') ? PRIVATE['cache-control'] : 'private, max-age=600';
    return new Response(found.stream, { headers: { ...PRIVATE, 'cache-control': cache, 'content-type': file.endsWith('.png') ? 'image/png' : 'image/jpeg' } });
  }
  const rows = await withTables(sql, () => sql`SELECT p.*, p.crop, p.icon_player, t.id AS team_id, t.name AS team FROM players p
    LEFT JOIN team_players tp ON tp.player_id = p.id LEFT JOIN teams t ON t.id = tp.team_id ORDER BY p.id DESC`);
  await tidyNames(sql, rows);
  if (params.has('csv')) {
    const lines = [COLUMNS.map(c => cell(c[0])), ...rows.reverse().map(r => COLUMNS.map(c => cell(c[1](r))))].map(l => l.join(','));
    return new Response('\ufeff' + lines.join('\r\n'), { headers: { ...PRIVATE, 'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="cricmania-players.csv"' } });
  }
  const teams = await withTables(sql, () => sql`SELECT t.id, t.name, t.logo, c.player_id AS captain, i.player_id AS icon,
      t.owner, t.owner_player, o1.retained AS retained, t.owner2, t.owner2_player, o2.retained AS retained2 FROM teams t
    LEFT JOIN team_players c ON c.team_id = t.id AND c.player_id = t.captain
    LEFT JOIN team_players i ON i.team_id = t.id AND i.player_id = t.icon
    LEFT JOIN team_players o1 ON o1.team_id = t.id AND o1.player_id = t.owner_player
    LEFT JOIN team_players o2 ON o2.team_id = t.id AND o2.player_id = t.owner2_player ORDER BY t.id`);
  const owners = t => [{ name: t.owner, player: t.owner_player, retained: Boolean(t.retained) }, ...(t.owner2 ? [{ name: t.owner2, player: t.owner2_player, retained: Boolean(t.retained2) }] : [])];
  return reply({ retainPoints: RETAIN_POINTS, most: Object.fromEntries([...GROUPS.map(g => [g.one, g.most]), ['icon', ICONS]]), teams: teams.map(({ id, name, logo, captain, icon, ...t }) => ({ id, name, logo, captain, icon, owners: owners(t) })), players: rows.map(({ name_key, ...r }) => ({ ...r, regNo: regNo(r.id), category: categoryOf(r) })) });
}

/** Saves which part of a player's photo to show. */
export async function framePlayer(request, { sql, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const id = new URL(request.url).searchParams.get('id') || '';
  const { crop } = await request.json().catch(() => null) || {};
  if (!ID.test(id) || !isCrop(crop)) return reply({ message: 'Please try again.' }, 400);
  const [row] = await withTables(sql, () => sql`UPDATE players SET crop = ${JSON.stringify(crop)} WHERE id = ${Number(id)} RETURNING id`);
  return row ? reply({ ok: true }) : reply({ message: 'Player not found.' }, 404);
}

/** Replaces a player's photo with a turned copy or another picture. The new one gets a new file name, so that no browser shows the old one. */
export async function replacePhoto(request, { sql, put, del, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const id = new URL(request.url).searchParams.get('id') || '';
  const { was, photo, crop } = await request.json().catch(() => null) || {}, bytes = toJpeg(photo);
  if (!ID.test(id) || !bytes || !isCrop(crop) || typeof was !== 'string' || !isUpload(was)) return reply({ message: 'Please try again.' }, 400);
  const path = `photos/${randomUUID()}.jpg`;
  let row;
  try {
    await put(path, bytes, { access: 'private', contentType: 'image/jpeg' });
    // Only if the photo is still the one that the admin saw, so that two people can't undo each other's change unseen.
    [row] = await withTables(sql, () => sql`UPDATE players SET photo = ${path}, crop = ${JSON.stringify(crop)} WHERE id = ${Number(id)} AND photo = ${was} RETURNING id`);
  } catch (err) {
    await del([path]).catch(() => {});
    throw err;
  }
  await del([row ? was : path]).catch(err => console.error('Picture left behind', row ? was : path, err));
  return row ? reply({ ok: true, photo: path }) : reply({ message: 'This photo has changed. Refresh the page and try again.' }, 409);
}

/** Corrects a player's name and date of birth. A new date can move them to another category, even a full one: the form's limits are for new players. */
export async function editPlayer(request, { sql, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const id = new URL(request.url).searchParams.get('id') || '', p = cleanPerson(await request.json().catch(() => null));
  if (!ID.test(id)) return reply({ message: 'Player not found.' }, 404);
  if (p.error) return reply({ message: p.error }, 400);
  try {
    const [row] = await withTables(sql, () => sql`UPDATE players SET name = ${p.name}, name_key = ${p.name.toLowerCase()}, dob = ${p.dob} WHERE id = ${Number(id)} RETURNING gender`);
    return row ? reply({ ok: true, ...p, category: categoryOf({ ...p, ...row }) }) : reply({ message: 'Player not found.' }, 404);
  } catch (err) {
    if (err.code === '23505') return reply({ message: 'Another player is already registered with this name and WhatsApp number.' }, 409);
    throw err;
  }
}

/** Marks a player as an icon player, or takes the mark away. Only marked players can be chosen as a team's icon player (setIcon in teams.js). */
export async function markIconPlayer(request, { sql, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const id = new URL(request.url).searchParams.get('id') || '';
  const { iconPlayer } = await request.json().catch(() => null) || {};
  if (!ID.test(id) || typeof iconPlayer !== 'boolean') return reply({ message: 'Please try again.' }, 400);
  const [player] = await withTables(sql, () => sql`SELECT name, gender, icon_player, (SELECT name FROM teams WHERE icon = p.id LIMIT 1) AS icon_of FROM players p WHERE id = ${Number(id)}`);
  if (!player) return reply({ message: 'Player not found.' }, 404);
  if (iconPlayer && player.gender === 'Female') return reply({ message: 'The icon player must be a man.' }, 409);
  if (!iconPlayer && player.icon_of) return reply({ message: `${player.name} is the icon player of ${player.icon_of}. Choose another one for that team first.` }, 409);
  await sql`UPDATE players SET icon_player = ${iconPlayer} WHERE id = ${Number(id)}`;
  return reply({ ok: true });
}

/** Permanently deletes one player and their pictures. */
export async function deletePlayer(request, { sql, del, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!ID.test(id)) return reply({ message: 'Player not found.' }, 404);
  const [row] = await withTables(sql, () => sql`DELETE FROM players WHERE id = ${Number(id)} RETURNING photo, payment`);
  if (!row) return reply({ message: 'This player was already deleted.' }, 404);
  try {
    await del([row.photo, row.payment].filter(isUpload));
  } catch (err) {
    console.error('Pictures left behind', row, err);
    return reply({ ok: true, warning: "The player was deleted, but their pictures couldn't be removed from Vercel's storage." });
  }
  return reply({ ok: true });
}
