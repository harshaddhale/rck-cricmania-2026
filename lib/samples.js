import { OPTIONS, SAMPLES_FROM } from './register.js';
import { isUpload, reply } from './players.js';
import { signedIn } from './session.js';
import { withTables } from './tables.js';

const NAMES = ['Aarav Shah', 'Nakul Kulkarni', 'Rohan Mehta', 'Kabir Joshi', 'Isha Rao', 'Vikram Desai', 'Sameer Khan', 'Priya Nair', 'Aditya Deshpande',
  'Farhan Ali', 'Meera Iyer', 'Harish Bhat', 'Nikhil Jain', 'Anjali Patil', 'Manav Sethi', 'Arjun Reddy', 'Pushkar Gokhale', 'Siddharth Venkataraman',
  'Omkar Pawar', 'Tara Singh', 'Yash Agarwal', 'Imran Shaikh', 'Gauri Phadke', 'Karan Malhotra', 'Dev Chatterjee', 'Leena Shinde', 'Raj Thakur',
  'Aniket More', 'Sana Qureshi', 'Pranav Limaye', 'Varun Hegde', 'Kiran Menon', 'Tejas Jadhav', 'Joel Fernandes', 'Ritu Bansal', 'Suresh Naik',
  'Akash Yadav', 'Divya Krishnan', 'Mihir Apte', 'Zubin Irani', 'Nandini Bose', 'Parth Trivedi', 'Om Raut', 'Shreya Dixit', 'Ganesh Kale'];
// Different sizes on purpose: a full team, a usual one, one with no captain, and an empty one.
// The icon player is the captain. The rest of the players have no team.
const TEAMS = [['Sample Strikers', 'Rajesh Sample', 12, 0, 0], ['Sample Royals', 'Sunita Sample', 10, 0, 0], ['Sample Titans', 'Anil Sample', 8], ['Sample Warriors', 'Kiran Sample', 0]];

// Men older than 46, for the 46+ places. With the women below, the first team has a complete squad and the others still need players.
const SENIORS = [3, 8, 17, 24, 27, 33, 36, 41, 44];
// Marked as icon players: those of the first two teams, and some who can be chosen for the other two.
const ICONS = [0, 12, 30, 32, 35];
const isWoman = i => i % 3 === 1 && i % 15 !== 1;
const MEMBERSHIPS = OPTIONS.membership.filter(m => m !== 'Ann');

const pick = (list, i) => list[i % list.length];
const players = NAMES.map((name, i) => ({ id: SAMPLES_FROM + i + 1, name, name_key: name.toLowerCase(), dob: `${SENIORS.includes(i) ? 1960 + i % 8 : 1980 + (i * 7) % 26}-${String(1 + i % 12).padStart(2, '0')}-15`,
    gender: isWoman(i) ? 'Female' : 'Male', whatsapp: String(i + 1).padStart(10, '0'), // no real number starts with 0
    membership: isWoman(i) && i % 4 ? 'Ann' : pick(MEMBERSHIPS, i), style: pick(OPTIONS.style, i + (i >> 2)), size: pick(OPTIONS.size, i * 3 + (i >> 3)),
    photo: `samples/player-${(i % 3 === 1 && !isWoman(i) ? i + 1 : i) % 12 + 1}.svg`, payment: 'samples/payment.svg', payment_mode: 'Online', icon_player: ICONS.includes(i) }));
const teams = TEAMS.map(([name, owner], i) => ({ id: SAMPLES_FROM + i + 1, name, name_key: name.toLowerCase(), owner, logo: `samples/logo-${i + 1}.svg` }));
let next = 0;
const squads = TEAMS.flatMap(([, , size, captain, icon], i) => players.slice(next, next += size).map((p, n) => ({ player_id: p.id, team_id: teams[i].id, captain: n === captain, icon: n === icon,
  points: n === icon || n === size - 1 ? null : 3000 + (n * 3500) % 11000 }))); // the last one is left to enter

/** Safe to repeat: samples that are already there are left alone. */
export async function addSamples(request, { sql, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  await withTables(sql, () => sql`INSERT INTO players (id, name, name_key, dob, gender, whatsapp, membership, style, size, photo, payment, payment_mode, icon_player, crop)
    SELECT id, name, name_key, dob, gender, whatsapp, membership, style, size, photo, payment, payment_mode, icon_player, '[0.05, 0.1, 0.9, 0.675]'::jsonb
    FROM jsonb_to_recordset(${JSON.stringify(players)}::text::jsonb) AS s(id int, name text, name_key text, dob text, gender text, whatsapp text,
      membership text, style text, size text, photo text, payment text, payment_mode text, icon_player boolean) ON CONFLICT DO NOTHING`);
  await withTables(sql, () => sql`INSERT INTO teams (id, name, name_key, owner, logo)
    SELECT id, name, name_key, owner, logo FROM jsonb_to_recordset(${JSON.stringify(teams)}::text::jsonb) AS s(id int, name text, name_key text, owner text, logo text)
    ON CONFLICT DO NOTHING`);
  await withTables(sql, () => sql`INSERT INTO team_players (player_id, team_id, points) SELECT p.id, t.id, s.points
    FROM jsonb_to_recordset(${JSON.stringify(squads)}::text::jsonb) AS s(player_id int, team_id int, points int) JOIN players p ON p.id = s.player_id JOIN teams t ON t.id = s.team_id
    ON CONFLICT DO NOTHING`);
  await withTables(sql, () => sql`UPDATE teams t SET captain = COALESCE(t.captain, s.captain), icon = COALESCE(t.icon, s.icon)
    FROM (SELECT team_id, max(player_id) FILTER (WHERE captain) AS captain, max(player_id) FILTER (WHERE icon) AS icon
      FROM jsonb_to_recordset(${JSON.stringify(squads)}::text::jsonb) AS x(player_id int, team_id int, captain boolean, icon boolean)
      WHERE player_id IN (SELECT id FROM players) GROUP BY team_id) s WHERE t.id = s.team_id`);
  return reply({ ok: true });
}

/** Removes only the samples. Real players in a sample team become available again. */
export async function removeSamples(request, { sql, del, password }) {
  if (!signedIn(request, password)) return reply({ message: 'Please sign in.' }, 401);
  const removed = await withTables(sql, () => sql`DELETE FROM teams WHERE id > ${SAMPLES_FROM} RETURNING logo`);
  await sql`DELETE FROM players WHERE id > ${SAMPLES_FROM}`;
  const uploaded = removed.map(t => t.logo).filter(isUpload); // a logo the admin gave to a sample team
  if (uploaded.length) await del(uploaded).catch(err => console.error('Logos left behind', uploaded, err));
  return reply({ ok: true, message: 'The sample data was removed.' });
}
