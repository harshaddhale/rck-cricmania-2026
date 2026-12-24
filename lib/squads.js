import { ageOn, today } from './age.js';
import { SAMPLES_FROM } from './register.js';
import { ID, reply } from './players.js';
import { signedIn } from './session.js';
import { withTables } from './tables.js';

/** Exactly these 11 players make up a team, besides its icon player. No group can have more. `full` is how a complete group is described. */
export const GROUPS = [
  { key: 'ann', label: 'Anns', size: 3, full: 'its 3 Anns' },
  { key: 'senior', label: '55+ men', size: 2, full: 'its 2 men aged 55+' },
  { key: 'open', label: 'Open', size: 6, full: 'its 6 open players' },
];
export const PLACES = GROUPS.reduce((n, g) => n + g.size, 0);
const SENIOR_AGE = 55;

/** The points each team starts with. The icon player isn't bought, so costs nothing. */
export const BUDGET = 100000;

/** What a team pays to keep an owner as a player. It can keep only one: a second owner goes into the draw. */
export const RETAIN_POINTS = 5000;

/** An Ann is always an Ann, whatever her age. The 55+ group is only for men. Everyone else is open. */
export function groupOf({ membership, gender, dob }, date) {
  if (membership === 'Ann') return 'ann';
  return gender === 'Male' && ageOn(dob, date) >= SENIOR_AGE ? 'senior' : 'open';
}

/**
 * Puts a team's players in its places, retained owners first. `over` lists the players who don't fit: nobody new gets there,
 * but a team filled before the groups were enforced can still hold some, until the admin undoes those sales.
 */
export function fillPlaces(players) {
  const places = {}, over = [];
  for (const { key, size } of GROUPS) {
    const all = players.filter(p => p.group === key).sort((a, b) => Boolean(b.retained) - Boolean(a.retained));
    places[key] = all.slice(0, size);
    over.push(...all.slice(size));
  }
  return { places, over };
}

/** The players a team has bought or retained, so without its icon player. */
export async function boughtBy(sql, team) {
  const rows = await withTables(sql, () => sql`SELECT p.id, p.dob, p.gender, p.membership, tp.points, tp.retained
    FROM team_players tp JOIN players p ON p.id = tp.player_id WHERE tp.team_id = ${team.id}`);
  const date = today();
  return rows.filter(p => p.id !== team.icon).map(p => ({ ...p, group: groupOf(p, date) }));
}
/** The group this player would need a place in, when the team's other players already fill it. */
export function fullGroup(player, others) {
  const group = GROUPS.find(g => g.key === groupOf(player, today()));
  return others.filter(p => p.group === group.key).length >= group.size ? group : undefined;
}

export const number = n => n.toLocaleString('en-US');
export const spent = players => players.reduce((sum, p) => sum + (p.points ?? 0), 0);

/** Every team with its places and points, and how many players of each group are still without a team. No phone numbers or birth dates are sent. */
export async function showSquads(request, { sql, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const date = today();
  const teams = await withTables(sql, () => sql`SELECT id, name, logo, icon FROM teams ORDER BY id`);
  const rows = await withTables(sql, () => sql`SELECT p.id, p.name, p.dob, p.gender, p.membership, p.photo, p.crop, tp.team_id, tp.points, tp.retained
    FROM players p LEFT JOIN team_players tp ON tp.player_id = p.id ORDER BY p.id`);
  const players = rows.map(({ dob, gender, membership, ...p }) => ({ ...p, group: groupOf({ dob, gender, membership }, date) }));
  return reply({
    groups: GROUPS.map(g => ({ ...g, left: players.filter(p => !p.team_id && p.group === g.key).length })),
    budget: BUDGET,
    teams: teams.map(({ icon, ...t }) => {
      const squad = players.filter(p => p.team_id === t.id).map(({ team_id, ...p }) => p);
      const lead = squad.find(p => p.id === icon) ?? null, bought = squad.filter(p => p !== lead);
      return { ...t, lead, left: BUDGET - spent(bought), ...fillPlaces(bought) };
    }),
    samples: teams.some(t => t.id > SAMPLES_FROM) || rows.some(p => p.id > SAMPLES_FROM),
  });
}

const playerId = request => { const id = new URL(request.url).searchParams.get('id') || ''; return ID.test(id) ? Number(id) : 0; };

/** Puts a player in the team that bought them, with the points paid. Also corrects a sale: another team, or other points. */
export async function sellPlayer(request, { sql, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const id = playerId(request), { team: teamId, points } = await request.json().catch(() => null) || {};
  if (!Number.isInteger(teamId) || !ID.test(String(teamId))) return reply({ message: 'Please choose the team.' }, 400);
  if (!Number.isInteger(points) || points < 0 || points > BUDGET) return reply({ message: `Please enter the points, from 0 to ${number(BUDGET)}.` }, 400);
  const [player] = await withTables(sql, () => sql`SELECT p.name, p.dob, p.gender, p.membership, (SELECT name FROM teams WHERE icon = p.id LIMIT 1) AS icon_of,
      (SELECT t.name FROM team_players tp JOIN teams t ON t.id = tp.team_id WHERE tp.player_id = p.id AND tp.retained) AS retained_by FROM players p WHERE p.id = ${id}`);
  if (!player) return reply({ message: 'Player not found.' }, 404);
  if (player.icon_of) return reply({ message: `${player.name} is the icon player of ${player.icon_of}, so can't be bought.` }, 409);
  if (player.retained_by) return reply({ message: `${player.name} is an owner retained by ${player.retained_by}. Change that on the Teams page.` }, 409);
  const [team] = await sql`SELECT id, name, icon FROM teams WHERE id = ${teamId}`;
  if (!team) return reply({ message: 'This team no longer exists.' }, 404);
  const bought = await boughtBy(sql, team), others = bought.filter(p => p.id !== id);
  const full = others.length === bought.length && fullGroup(player, others); // points can always be corrected
  if (full) return reply({ message: `${team.name} already has ${full.full}.` }, 409);
  const left = BUDGET - spent(others);
  if (points > left) return reply({ message: `${team.name} has only ${number(left)} points for this player.` }, 409);
  await sql`WITH sold AS (INSERT INTO team_players (player_id, team_id, points) VALUES (${id}, ${teamId}, ${points})
      ON CONFLICT (player_id) DO UPDATE SET team_id = excluded.team_id, points = excluded.points)
    UPDATE teams SET captain = NULL WHERE captain = ${id} AND id <> ${teamId}`;
  return reply({ ok: true });
}

/** Takes a player out of their team, which gets its points back. The player can be drawn again in the next round. */
export async function undoSale(request, { sql, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const id = playerId(request);
  const [row] = await withTables(sql, () => sql`WITH freed AS (DELETE FROM team_players WHERE player_id = ${id} AND NOT retained AND NOT EXISTS (SELECT FROM teams WHERE icon = ${id}) RETURNING player_id),
    cleared AS (UPDATE teams SET captain = NULL WHERE captain IN (SELECT player_id FROM freed)) SELECT player_id FROM freed`);
  return row ? reply({ ok: true }) : reply({ message: 'This player was not bought by a team.' }, 404);
}
