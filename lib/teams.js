import { randomUUID } from 'node:crypto';
import { isUpload, reply, ID } from './players.js';
import { BUDGET, PLACES, RETAIN_POINTS } from './rules.js';
import { signedIn } from './session.js';
import { boughtBy, fullGroup, number, spent } from './squads.js';
import { withTables } from './tables.js';

const SQUAD_SIZE = PLACES + 1; // with the icon player

const text = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const STORE = { access: 'private', contentType: 'image/png' };

/** The logo is optional: undefined keeps the current one, null removes it. */
function clean(input) {
  input = input && typeof input === 'object' ? input : {};
  const t = { name: text(input.name), logo: input.logo,
    owners: Array.isArray(input.owners) ? input.owners.map(o => ({ name: text(o?.name), player: o?.player ?? null, retain: Boolean(o?.retain) })) : [] };
  if (t.name.length < 2 || t.name.length > 40 || t.name.includes('\0')) return { error: 'Please enter a team name of 2 to 40 letters.' };
  if (t.owners.length < 1 || t.owners.length > 2 || t.owners.some(({ name }) => name.length < 2 || name.length > 80 || name.includes('\0'))) return { error: "Please enter the owner's name." };
  if (t.owners.some(o => o.player !== null && !(Number.isInteger(o.player) && ID.test(String(o.player))))) return { error: 'Please choose the owner in the list of players again.' };
  if (t.owners.some(o => o.retain && !o.player)) return { error: 'Only an owner who has registered as a player can be retained.' };
  if (t.owners.filter(o => o.retain).length > 1) return { error: 'A team can retain only one owner. The other one goes into the draw.' };
  if (t.owners.length === 2 && t.owners[0].player && t.owners[0].player === t.owners[1].player) return { error: 'The two owners are the same player.' };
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

/** Why the owners can't be linked or retained as asked, or undefined. team is undefined for a new team. */
async function ownerProblem(sql, owners, team) {
  const linked = owners.filter(o => o.player), retain = owners.find(o => o.retain);
  if (!linked.length) return;
  const found = await withTables(sql, () => sql`SELECT p.id, p.name, p.dob, p.gender, tp.team_id, tp.retained, t.name AS team FROM players p
    LEFT JOIN team_players tp ON tp.player_id = p.id LEFT JOIN teams t ON t.id = tp.team_id WHERE p.id IN (${linked[0].player}, ${linked.at(-1).player})`);
  if (linked.some(o => !found.some(p => p.id === o.player))) return 'This player is no longer registered. Please refresh the page.';
  if (!retain) return;
  const p = found.find(x => x.id === retain.player);
  if (p.team_id && p.team_id !== team?.id) return `${p.name} is already in ${p.team}.`;
  if (p.id === team?.icon) return `${p.name} is the icon player, so is already in the team.`;
  if (p.team_id && !p.retained) return `${p.name} was already bought by this team. Undo that sale first.`;
  if (!team || p.retained) return; // a new team has room, and a retained owner already has a place
  const others = (await boughtBy(sql, team)).filter(o => !o.retained), full = fullGroup(p, others);
  if (full) return `This team already has ${full.full}, so has no place for ${p.name}.`;
  const left = BUDGET - spent(others);
  if (RETAIN_POINTS > left) return `This team has only ${number(left)} points left to retain an owner.`;
}
/** The player id of the retained owner, or null. */
const retainedId = owners => owners.find(o => o.retain)?.player ?? null;

export async function createTeam(request, { sql, put, del, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const t = clean(await body(request));
  if (t.error) return reply({ message: t.error }, 400);
  const wrong = await ownerProblem(sql, t.owners);
  if (wrong) return reply({ message: wrong }, 409);
  const [one, two] = t.owners;
  return withLogo(t.logo, { put, del }, async logo => {
    try {
      const [row] = await withTables(sql, () => sql`WITH added AS (
          INSERT INTO teams (name, name_key, owner, owner_player, owner2, owner2_player, logo)
          VALUES (${t.name}, ${t.name.toLowerCase()}, ${one.name}, ${one.player}, ${two?.name ?? null}, ${two?.player ?? null}, ${logo}) RETURNING id
        ), kept AS (
          INSERT INTO team_players (player_id, team_id, points, retained) SELECT ${retainedId(t.owners)}::int, id, ${RETAIN_POINTS}::int, true FROM added WHERE ${retainedId(t.owners)}::int IS NOT NULL
        ) SELECT id FROM added`);
      return reply({ ok: true, id: row.id });
    } catch (err) {
      if (err.code === '23505') return taken(t.name);
      throw err;
    }
  });
}

/** Changes the details and owners. Retaining an owner puts them in the team, and no longer retaining them takes them out. */
export async function updateTeam(request, { sql, put, del, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const id = teamId(request), t = clean(await body(request));
  if (t.error) return reply({ message: t.error }, 400);
  const [team] = await withTables(sql, () => sql`SELECT id, icon FROM teams WHERE id = ${id}`);
  if (!team) return gone();
  const wrong = await ownerProblem(sql, t.owners, team);
  if (wrong) return reply({ message: wrong }, 409);
  const [one, two] = t.owners;
  let old;
  const response = await withLogo(t.logo, { put, del }, async logo => {
    try {
      const [row] = await withTables(sql, () => sql`WITH freed AS (
          DELETE FROM team_players WHERE team_id = ${id} AND retained AND player_id IS DISTINCT FROM ${retainedId(t.owners)}::int
        ), kept AS (
          INSERT INTO team_players (player_id, team_id, points, retained) SELECT ${retainedId(t.owners)}::int, ${id}, ${RETAIN_POINTS}::int, true WHERE ${retainedId(t.owners)}::int IS NOT NULL
          ON CONFLICT (player_id) DO NOTHING
        ) UPDATE teams t SET name = ${t.name}, name_key = ${t.name.toLowerCase()},
          owner = ${one.name}, owner_player = ${one.player}, owner2 = ${two?.name ?? null}, owner2_player = ${two?.player ?? null},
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
 * so a previous icon player leaves the team. Only players the admin marked as icon players (markIconPlayer in players.js) can be chosen. Other players come from the auction (sellPlayer in squads.js), or are owners whom the team retains.
 */
export async function setIcon(request, { sql, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const id = teamId(request), { icon } = (await body(request)) || {};
  if (icon !== null && !(Number.isInteger(icon) && ID.test(String(icon)))) return reply({ message: 'Please choose the icon player again.' }, 400);
  const [team] = await withTables(sql, () => sql`SELECT id, icon FROM teams WHERE id = ${id}`);
  if (!team) return gone();
  if (icon !== null) {
    const [player] = await withTables(sql, () => sql`SELECT p.name, p.gender, p.icon_player, t.id AS team_id, t.name AS team FROM players p
      LEFT JOIN team_players tp ON tp.player_id = p.id LEFT JOIN teams t ON t.id = tp.team_id WHERE p.id = ${icon}`);
    if (!player) return reply({ message: 'This player is no longer registered. Please refresh the page.' }, 404);
    if (player.gender === 'Female') return reply({ message: 'The icon player must be a man.' }, 409);
    if (!player.icon_player) return reply({ message: `${player.name} isn't set as an Icon Player. Do that on the Players page first.` }, 409);
    if (player.team_id && player.team_id !== id) return reply({ message: `${player.name} is already in ${player.team}.` }, 409);
    const [{ others }] = await sql`SELECT count(*)::int AS others FROM team_players WHERE team_id = ${id} AND player_id <> ${icon} AND player_id IS DISTINCT FROM ${team.icon}::int`;
    if (others >= SQUAD_SIZE) return reply({ message: `This team already has ${SQUAD_SIZE} players.` }, 409);
  }
  await withTables(sql, () => sql`WITH freed AS (
      DELETE FROM team_players WHERE team_id = ${id} AND player_id = ${team.icon}::int AND player_id IS DISTINCT FROM ${icon}::int
    ), joined AS (
      INSERT INTO team_players (player_id, team_id) SELECT ${icon}::int, ${id} WHERE ${icon}::int IS NOT NULL
      ON CONFLICT (player_id) DO UPDATE SET points = NULL, retained = false WHERE team_players.team_id = excluded.team_id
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
