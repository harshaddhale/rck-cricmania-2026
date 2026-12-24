import { ageOn, today } from './auction.js';
import { SAMPLES_FROM } from './register.js';
import { ID, reply } from './players.js';
import { signedIn } from './session.js';
import { withTables } from './tables.js';

/** The 11 players each team must buy in the auction. The icon player is the 12th and takes none of these places. */
export const GROUPS = [
  { key: 'ann', label: 'Anns', size: 3 },
  { key: 'senior', label: '55+ men', size: 2 },
  { key: 'open', label: 'Open', size: 6 },
];
const SENIOR_AGE = 55;

/** The points each team starts with. The icon player isn't bought, so costs nothing. */
export const BUDGET = 100000;

/** An Ann is always an Ann, whatever her age. The 55+ group is only for men. Everyone else is open. */
export function groupOf({ membership, gender, dob }, date) {
  if (membership === 'Ann') return 'ann';
  return gender === 'Male' && ageOn(dob, date) >= SENIOR_AGE ? 'senior' : 'open';
}

/**
 * Puts a team's players in its places. Anns beyond the third take open places that are still free.
 * Open places are for other age groups, so a third 55+ man has no place, and is listed in `over`.
 */
export function fillPlaces(players) {
  const places = {}, extra = {};
  for (const { key, size } of GROUPS) {
    const all = players.filter(p => p.group === key);
    places[key] = all.slice(0, size);
    extra[key] = all.slice(size);
  }
  const free = GROUPS.find(g => g.key === 'open').size - places.open.length;
  places.open.push(...extra.ann.slice(0, free));
  return { places, over: [...extra.ann.slice(free), ...extra.senior, ...extra.open] };
}

const leadOf = (team, squad) => squad.find(p => p.id === team.icon) ?? squad.find(p => p.id === team.captain) ?? null;
const number = n => n.toLocaleString('en-US');
const spent = players => players.reduce((sum, p) => sum + (p.points ?? 0), 0);

/** Every team with its places and points, and how many players of each group are still without a team. No phone numbers or birth dates are sent. */
export async function showSquads(request, { sql, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const date = today();
  const teams = await withTables(sql, () => sql`SELECT id, name, owner, logo, captain, icon FROM teams ORDER BY id`);
  const rows = await withTables(sql, () => sql`SELECT p.id, p.name, p.dob, p.gender, p.membership, p.photo, p.crop, tp.team_id, tp.points
    FROM players p LEFT JOIN team_players tp ON tp.player_id = p.id ORDER BY p.id`);
  const players = rows.map(({ dob, gender, membership, ...p }) => ({ ...p, group: groupOf({ dob, gender, membership }, date) }));
  return reply({
    groups: GROUPS.map(g => ({ ...g, left: players.filter(p => !p.team_id && p.group === g.key).length })),
    budget: BUDGET,
    teams: teams.map(({ captain, icon, ...t }) => {
      const squad = players.filter(p => p.team_id === t.id).map(({ team_id, ...p }) => p);
      // Until an icon player is chosen, the captain stands in, because the icon player is captain by default.
      const lead = leadOf({ captain, icon }, squad), bought = squad.filter(p => p !== lead);
      return { ...t, lead, left: BUDGET - spent(bought), ...fillPlaces(bought) };
    }),
    samples: teams.some(t => t.id > SAMPLES_FROM) || rows.some(p => p.id > SAMPLES_FROM),
  });
}

/** Saves what a team paid for one of its players. null clears it. A team can't spend more than it has. */
export async function savePoints(request, { sql, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const id = new URL(request.url).searchParams.get('id') || '';
  const { points } = await request.json().catch(() => null) || {};
  if (points !== null && !(Number.isInteger(points) && points >= 0 && points <= BUDGET)) return reply({ message: `Please enter a whole number from 0 to ${number(BUDGET)}.` }, 400);
  const squad = ID.test(id) ? await withTables(sql, () => sql`SELECT tp.player_id AS id, tp.points, tp.team_id, t.name, t.captain, t.icon FROM team_players tp
    JOIN teams t ON t.id = tp.team_id WHERE tp.team_id = (SELECT team_id FROM team_players WHERE player_id = ${Number(id)})`) : [];
  const player = squad.find(p => p.id === Number(id));
  if (!player) return reply({ message: 'This player is no longer in a team.' }, 404);
  const lead = leadOf(player, squad);
  if (player === lead) return reply({ message: "The icon player isn't bought, so has no points." }, 409);
  const left = BUDGET - spent(squad.filter(p => p !== lead && p !== player));
  if (points > left) return reply({ message: `${player.name} has only ${number(left)} points for this player.` }, 409);
  await sql`UPDATE team_players SET points = ${points} WHERE player_id = ${player.id} AND team_id = ${player.team_id}`;
  return reply({ ok: true });
}
