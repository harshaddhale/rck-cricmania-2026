import { randomUUID } from 'node:crypto';
import { isUpload, reply, ID } from './players.js';
import { signedIn } from './session.js';
import { withTables } from './tables.js';

export const SQUAD_SIZE = 12; // including the icon player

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
 * Chooses the team's icon player, who is also its captain. null means none yet. Icon players join their team without being bought,
 * so a previous icon player leaves the team. All other players come from the auction: see sellPlayer in squads.js.
 */
export async function setIcon(request, { sql, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const id = teamId(request), { icon } = (await body(request)) || {};
  if (icon !== null && !(Number.isInteger(icon) && ID.test(String(icon)))) return reply({ message: 'Please choose the icon player again.' }, 400);
  const [team] = await withTables(sql, () => sql`SELECT id, icon FROM teams WHERE id = ${id}`);
  if (!team) return gone();
  if (icon !== null) {
    const [player] = await withTables(sql, () => sql`SELECT p.name, t.id AS team_id, t.name AS team FROM players p
      LEFT JOIN team_players tp ON tp.player_id = p.id LEFT JOIN teams t ON t.id = tp.team_id WHERE p.id = ${icon}`);
    if (!player) return reply({ message: 'This player is no longer registered. Please refresh the page.' }, 404);
    if (player.team_id && player.team_id !== id) return reply({ message: `${player.name} is already in ${player.team}.` }, 409);
    const [{ others }] = await sql`SELECT count(*)::int AS others FROM team_players WHERE team_id = ${id} AND player_id <> ${icon} AND player_id IS DISTINCT FROM ${team.icon}::int`;
    if (others >= SQUAD_SIZE) return reply({ message: `This team already has ${SQUAD_SIZE} players.` }, 409);
  }
  await withTables(sql, () => sql`WITH freed AS (
      DELETE FROM team_players WHERE team_id = ${id} AND player_id = ${team.icon}::int AND player_id IS DISTINCT FROM ${icon}::int
    ), joined AS (
      INSERT INTO team_players (player_id, team_id) SELECT ${icon}::int, ${id} WHERE ${icon}::int IS NOT NULL
      ON CONFLICT (player_id) DO UPDATE SET points = NULL WHERE team_players.team_id = excluded.team_id
    ) UPDATE teams SET icon = ${icon}::int, captain = ${icon}::int WHERE id = ${id}`);
  return reply({ ok: true });
}

/** Deletes the team and its logo. Its players stay registered and become available again. */
export async function deleteTeam(request, { sql, del, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const [row] = await withTables(sql, () => sql`DELETE FROM teams WHERE id = ${teamId(request)} RETURNING logo`);
  if (!row) return reply({ message: 'This team was already deleted.' }, 404);
  if (isUpload(row.logo)) await del([row.logo]).catch(err => console.error('Logo left behind', row.logo, err));
  return reply({ ok: true });
}
