import { randomInt } from 'node:crypto';
import { regNo, SAMPLES_FROM } from './register.js';
import { ageOn, today } from './age.js';
import { reply } from './players.js';
import { signedIn } from './session.js';
import { groupOf } from './squads.js';
import { withTables } from './tables.js';

/** The age at which each group after the first one starts: under 20, 20 to 29, and so on. */
export const AGE_GROUPS = [20, 30, 40, 50, 55];

export function ageGroup(dob, date) {
  const age = ageOn(dob, date);
  const n = AGE_GROUPS.filter(start => age >= start).length;
  if (n === 0) return `Under ${AGE_GROUPS[0]}`;
  return n === AGE_GROUPS.length ? `${AGE_GROUPS[n - 1]} and over` : `${AGE_GROUPS[n - 1]} to ${AGE_GROUPS[n] - 1}`;
}

/** The players shown so far, in order, and who is still waiting. Only what the big screen shows is sent, so no phone numbers or birth dates. */
async function state(sql) {
  const date = today();
  const shown = await withTables(sql, () => sql`SELECT p.id, p.name, p.dob, p.gender, p.style, p.membership, p.photo, p.crop, d.turn,
      t.id AS team_id, t.name AS team, t.icon, tp.points, tp.retained
    FROM auction_draws d JOIN players p ON p.id = d.player_id
    LEFT JOIN team_players tp ON tp.player_id = p.id LEFT JOIN teams t ON t.id = tp.team_id ORDER BY d.turn`);
  const waiting = await waitingPlayers(sql);
  const [{ inTeams }] = await sql`SELECT count(*)::int AS "inTeams" FROM team_players`;
  return { shown: shown.map(({ dob, gender, team_id, team, icon, points, retained, ...p }) => ({ ...p, regNo: regNo(p.id), age: ageGroup(dob, date),
      group: groupOf({ dob, gender, membership: p.membership }, date), team: team_id && { id: team_id, name: team, points, icon: icon === p.id, retained } })),
    waiting: waiting.map(p => p.name), inTeams,
    samples: [...shown, ...waiting].some(p => p.id > SAMPLES_FROM) };
}

/** Everyone who isn't in a team and hasn't been shown. Icon players and retained owners are always in a team, so they are never drawn. */
const waitingPlayers = sql => withTables(sql, () => sql`SELECT id, name FROM players p
  WHERE NOT EXISTS (SELECT FROM team_players WHERE player_id = p.id) AND NOT EXISTS (SELECT FROM auction_draws WHERE player_id = p.id) ORDER BY id`);

export async function showAuction(request, { sql, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  return reply(await state(sql));
}

/**
 * Draws one waiting player, each with the same chance. The screen sends the turn it is showing, so a double click
 * or a second open screen gets the player who was just drawn, instead of using up another one.
 */
export async function drawPlayer(request, { sql, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const { turn } = await request.json().catch(() => null) || {};
  const [{ last }] = await withTables(sql, () => sql`SELECT COALESCE(max(turn), 0)::int AS last FROM auction_draws`);
  if (turn === last) {
    const waiting = await waitingPlayers(sql);
    if (waiting.length) {
      const { id } = waiting[randomInt(waiting.length)];
      await sql`INSERT INTO auction_draws (player_id, turn) VALUES (${id}, ${last + 1}) ON CONFLICT DO NOTHING`;
    }
  }
  return reply(await state(sql));
}

/** Starts a new round: everyone who was shown and isn't in a team goes back into the draw. */
export async function restartAuction(request, { sql, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  await withTables(sql, () => sql`DELETE FROM auction_draws`);
  return reply(await state(sql));
}
