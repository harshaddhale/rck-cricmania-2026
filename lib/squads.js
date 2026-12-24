import { ageOn, today } from './auction.js';
import { SAMPLES_FROM } from './register.js';
import { reply } from './players.js';
import { signedIn } from './session.js';
import { withTables } from './tables.js';

/** The 11 players each team must buy in the auction. The icon player is the 12th and takes none of these places. */
export const GROUPS = [
  { key: 'ann', label: 'Anns', size: 3 },
  { key: 'senior', label: '55+ men', size: 2 },
  { key: 'open', label: 'Open', size: 6 },
];
const SENIOR_AGE = 55;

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

/** Every team with its places, and how many players of each group are still without a team. No phone numbers or birth dates are sent. */
export async function showSquads(request, { sql, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const date = today();
  const teams = await withTables(sql, () => sql`SELECT id, name, owner, logo, captain, icon FROM teams ORDER BY id`);
  const rows = await withTables(sql, () => sql`SELECT p.id, p.name, p.dob, p.gender, p.membership, p.photo, p.crop, tp.team_id
    FROM players p LEFT JOIN team_players tp ON tp.player_id = p.id ORDER BY p.id`);
  const players = rows.map(({ dob, gender, membership, ...p }) => ({ ...p, group: groupOf({ dob, gender, membership }, date) }));
  return reply({
    groups: GROUPS.map(g => ({ ...g, left: players.filter(p => !p.team_id && p.group === g.key).length })),
    teams: teams.map(({ captain, icon, ...t }) => {
      const squad = players.filter(p => p.team_id === t.id).map(({ team_id, ...p }) => p);
      // Until an icon player is chosen, the captain stands in, because the icon player is captain by default.
      const lead = squad.find(p => p.id === icon) ?? squad.find(p => p.id === captain) ?? null;
      return { ...t, lead, ...fillPlaces(squad.filter(p => p !== lead)) };
    }),
    samples: teams.some(t => t.id > SAMPLES_FROM) || rows.some(p => p.id > SAMPLES_FROM),
  });
}
