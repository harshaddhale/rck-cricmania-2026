import { randomUUID } from 'node:crypto';
import { regNo } from './register.js';
import { isUpload, reply, ID } from './players.js';
import { signedIn } from './session.js';
import { withTables } from './tables.js';

export const SQUAD_SIZE = 12; // including the captain

const text = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const STORE = { access: 'private', contentType: 'image/png' };

/** The logo is optional: undefined keeps the current one, null removes it. */
function clean(input) {
  input = input && typeof input === 'object' ? input : {};
  const t = { name: text(input.name), owner: text(input.owner), logo: input.logo };
  if (t.name.length < 2 || t.name.length > 40 || t.name.includes('\0')) return { error: 'Please enter a team name of 2 to 40 letters.' };
  if (t.owner.length < 2 || t.owner.length > 80 || t.owner.includes('\0')) return { error: "Please enter the owner's name." };
  if (t.logo != null) {
    const prefix = 'data:image/png;base64,';
    const bytes = typeof t.logo === 'string' && t.logo.startsWith(prefix) && Buffer.from(t.logo.slice(prefix.length), 'base64');
    if (!bytes || bytes.subarray(0, 4).toString('hex') !== '89504e47') return { error: 'Please add the logo again.' };
    t.logo = bytes;
  }
  return t;
}

const taken = name => reply({ message: `There is already a team called ${name}.` }, 409);
const gone = () => reply({ message: 'This team no longer exists. Please refresh the page.' }, 404);
const body = request => request.json().catch(() => null);
const teamId = request => { const id = new URL(request.url).searchParams.get('id') || ''; return ID.test(id) ? Number(id) : 0; };

/** Runs a change with the new logo uploaded first, and removes the logo again if the change isn't saved. */
async function withLogo(bytes, { put, del }, change) {
  const logo = bytes ? `logos/${randomUUID()}.png` : null;
  let saved = false;
  try {
    if (logo) await put(logo, bytes, STORE);
    const response = await change(logo);
    saved = response.ok;
    return response;
  } finally {
    if (logo && !saved) await del([logo]).catch(() => {});
  }
}

export async function createTeam(request, { sql, put, del, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const t = clean(await body(request));
  if (t.error) return reply({ message: t.error }, 400);
  return withLogo(t.logo, { put, del }, async logo => {
    try {
      const [row] = await withTables(sql, () => sql`INSERT INTO teams (name, name_key, owner, logo)
        VALUES (${t.name}, ${t.name.toLowerCase()}, ${t.owner}, ${logo}) RETURNING id`);
      return reply({ ok: true, id: row.id });
    } catch (err) {
      if (err.code === '23505') return taken(t.name);
      throw err;
    }
  });
}

export async function updateTeam(request, { sql, put, del, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const id = teamId(request), t = clean(await body(request));
  if (t.error) return reply({ message: t.error }, 400);
  let old;
  const response = await withLogo(t.logo, { put, del }, async logo => {
    try {
      const [row] = await withTables(sql, () => sql`UPDATE teams t SET name = ${t.name}, name_key = ${t.name.toLowerCase()}, owner = ${t.owner},
          logo = CASE WHEN ${t.logo === undefined}::boolean THEN t.logo ELSE ${logo}::text END
        FROM (SELECT id, logo FROM teams WHERE id = ${id} FOR UPDATE) was WHERE t.id = was.id RETURNING was.logo AS old`);
      if (!row) return gone();
      old = row.old;
      return reply({ ok: true, id });
    } catch (err) {
      if (err.code === '23505') return taken(t.name);
      throw err;
    }
  });
  if (isUpload(old) && t.logo !== undefined) await del([old]).catch(err => console.error('Logo left behind', old, err));
  return response;
}

/**
 * Adds and removes players, and sets the captain and the icon player. A player who is already in another team stays there.
 * The captain and icon player must be in the team: undefined keeps the current one, null means none.
 */
export async function changePlayers(request, { sql, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const id = teamId(request), { add, remove, captain, icon } = (await body(request)) || {};
  const player = n => Number.isInteger(n) && ID.test(String(n));
  const valid = list => Array.isArray(list) && list.length <= 2000 && list.every(player);
  if (!valid(add) || !valid(remove) || [captain, icon].some(n => n != null && !player(n))) return reply({ message: 'Please choose the players again.' }, 400);
  const [team] = await withTables(sql, () => sql`SELECT id FROM teams WHERE id = ${id}`);
  if (!team) return gone();
  const ids = list => `{${[...new Set(list)].join(',')}}`;
  // A team that is already too large keeps its players, but can't take more.
  const [size] = await sql`SELECT count(*) FILTER (WHERE team_id = ${id})::int AS now, count(*)::int AS after FROM (
      SELECT player_id, team_id FROM team_players WHERE team_id = ${id} AND player_id <> ALL(${ids(remove)}::text::int[])
      UNION ALL SELECT id, NULL FROM players WHERE id = ANY(${ids(add)}::text::int[]) AND id NOT IN (SELECT player_id FROM team_players)) s`;
  if (size.after > SQUAD_SIZE && size.after > size.now) return reply({ message: `A team can have ${SQUAD_SIZE} players, including the captain. This would make ${size.after}.` }, 409);
  const rows = await sql`WITH removed AS (
      DELETE FROM team_players WHERE team_id = ${id} AND player_id = ANY(${ids(remove)}::text::int[]) AND player_id <> ALL(${ids(add)}::text::int[])
    ) INSERT INTO team_players (player_id, team_id)
      SELECT p.id, t.id FROM players p, teams t WHERE t.id = ${id} AND p.id = ANY(${ids(add)}::text::int[])
      ON CONFLICT (player_id) DO UPDATE SET team_id = excluded.team_id WHERE team_players.team_id = excluded.team_id
      RETURNING player_id`;
  // Also clears a captain or icon player who has just left the team.
  await withTables(sql, () => sql`UPDATE teams t SET
    captain = (SELECT player_id FROM team_players WHERE team_id = t.id AND player_id = CASE WHEN ${captain === undefined}::boolean THEN t.captain ELSE ${captain ?? null}::int END),
    icon = (SELECT player_id FROM team_players WHERE team_id = t.id AND player_id = CASE WHEN ${icon === undefined}::boolean THEN t.icon ELSE ${icon ?? null}::int END)
    WHERE t.id = ${id}`);
  const saved = new Set(rows.map(r => r.player_id));
  const missed = [...new Set(add)].filter(n => !saved.has(n));
  return reply({ ok: true, ...(missed.length && { warning: `${missed.map(regNo).join(', ')} couldn't be added: already in another team, or deleted.` }) });
}

/** Deletes the team and its logo. Its players stay registered and become available again. */
export async function deleteTeam(request, { sql, del, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const [row] = await withTables(sql, () => sql`DELETE FROM teams WHERE id = ${teamId(request)} RETURNING logo`);
  if (!row) return reply({ message: 'This team was already deleted.' }, 404);
  if (isUpload(row.logo)) await del([row.logo]).catch(err => console.error('Logo left behind', row.logo, err));
  return reply({ ok: true });
}
