import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from '../lib/register.js';
import { listPlayers, deletePlayer } from '../lib/players.js';
import { createTeam, updateTeam, changePlayers, deleteTeam } from '../lib/teams.js';
import { ok, setup, ask, login } from './helpers.js';

const png = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]).toString('base64');
const cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
const call = (action, d, q, body, c = cookie) => action(new Request('http://x/api/teams' + q, { method: 'POST', headers: c ? { cookie: c } : {}, body: JSON.stringify(body) }), d);
const list = async d => (await listPlayers(ask('', cookie), d)).json();
const team = (n, extra) => ({ name: 'Team ' + n, owner: 'Owner ' + n, ...extra });

test('only the admin can change teams', async () => {
  const d = setup();
  for (const action of [createTeam, updateTeam, changePlayers, deleteTeam]) assert.equal((await call(action, d, '?id=1', team(1), null)).status, 401);
  assert.deepEqual((await list(d)).teams, []);
});
test('teams can be added beyond ten and deleted, and names stay unique', async () => {
  const d = setup();
  const r = await Promise.all([...Array(12).keys(), 0].map(i => call(createTeam, d, '', team(i, { logo: png }))));
  assert.equal(r.filter(x => x.ok).length, 12);
  assert.equal(d.files.size, 12); // the refused duplicate leaves no logo behind
  const { teams } = await list(d);
  assert.equal(teams.length, 12);
  assert.equal((await call(deleteTeam, d, '?id=' + teams[3].id)).status, 200);
  assert.equal((await call(deleteTeam, d, '?id=' + teams[3].id)).status, 404);
  assert.equal(d.files.size, 11);
  assert.equal((await call(createTeam, d, '', { ...team(0), name: teams[3].name })).status, 200);
  assert.equal((await list(d)).teams.length, 12);
});
test('teams can be added to the table made by the first live version', async () => {
  const d = setup();
  await d.sql`CREATE TABLE teams (id serial PRIMARY KEY, slot int NOT NULL UNIQUE CHECK (slot BETWEEN 1 AND 10), name text NOT NULL, name_key text NOT NULL UNIQUE, owner text NOT NULL, logo text)`;
  await d.sql`INSERT INTO teams (slot, name, name_key, owner) SELECT s, 'Old ' || s, 'old ' || s, 'Owner' FROM generate_series(1, 10) s`;
  for (const n of [11, 12]) assert.equal((await call(createTeam, d, '', team(n))).status, 200);
  assert.equal((await list(d)).teams.length, 12);
});
test('checks details, and edits keep, replace or remove the logo', async () => {
  const d = setup();
  for (const bad of [null, team(1, { name: ' ' }), team(1, { owner: '' }), team(1, { logo: 'data:image/svg+xml;base64,AAAA' }), team(1, { logo: 'data:image/png;base64,' }), team(1, { logo: 5 })])
    assert.equal((await call(createTeam, d, '', bad)).status, 400);
  const { id } = await (await call(createTeam, d, '', team(1, { logo: png }))).json();
  assert.equal((await call(createTeam, d, '', team(1, { name: 'team  1', logo: png }))).status, 409);
  assert.equal(d.files.size, 1);
  const logo = async () => (await list(d)).teams[0].logo;
  const first = await logo();
  assert.equal((await listPlayers(ask('?file=' + first, cookie), d)).headers.get('content-type'), 'image/png');
  assert.equal((await listPlayers(ask('?file=' + first), d)).status, 401);
  assert.equal((await call(updateTeam, d, '?id=' + id, team(2))).status, 200);
  assert.equal(await logo(), first);
  await call(updateTeam, d, '?id=' + id, team(2, { logo: png }));
  assert.notEqual(await logo(), first);
  assert.deepEqual([...d.files.keys()], [await logo()]);
  await call(updateTeam, d, '?id=' + id, team(2, { logo: null }));
  assert.equal(await logo(), null);
  assert.equal(d.files.size, 0);
  assert.equal((await call(updateTeam, d, '?id=99', team(3, { logo: png }))).status, 404);
  assert.equal(d.files.size, 0);
});
test('a player can be in one team, and is freed when removed or when the team is deleted', async () => {
  const d = setup();
  for (const n of ['One', 'Two', 'Three']) await register({ ...ok, name: 'Player ' + n }, d);
  for (const n of [1, 2]) await call(createTeam, d, '', team(n));
  const squads = async () => Object.fromEntries((await list(d)).players.map(p => [p.id, p.team]));
  const pick = async (id, add, remove = []) => (await call(changePlayers, d, '?id=' + id, { add, remove })).json();
  assert.deepEqual(await pick(1, [1, 2]), { ok: true });
  assert.deepEqual(await pick(1, [1, 2]), { ok: true }); // a repeated save is harmless
  assert.match((await pick(2, [2, 3, 99])).warning, /^CM26-002, CM26-099 /);
  assert.deepEqual(await squads(), { 1: 'Team 1', 2: 'Team 1', 3: 'Team 2' });
  await pick(2, [], [1]); // team 2 can't remove team 1's player
  await pick(1, [], [2]);
  assert.deepEqual(await squads(), { 1: 'Team 1', 2: null, 3: 'Team 2' });
  for (const bad of [null, {}, { add: ['1'], remove: [] }, { add: [1.5], remove: [] }]) assert.equal((await call(changePlayers, d, '?id=1', bad)).status, 400);
  assert.equal((await call(changePlayers, d, '?id=99', { add: [2], remove: [] })).status, 404);
  assert.match(await (await listPlayers(ask('?csv', cookie), d)).text(), /"Player One".*"Team 1"/);
  assert.equal((await deletePlayer(ask('?id=1', cookie, 'DELETE'), d)).status, 200);
  await call(deleteTeam, d, '?id=2');
  assert.deepEqual(await squads(), { 2: null, 3: null });
});
test('a team has at most one captain, who must be one of its players', async () => {
  const d = setup();
  for (const n of ['One', 'Two', 'Three']) await register({ ...ok, name: 'Player ' + n }, d);
  for (const n of [1, 2]) await call(createTeam, d, '', team(n));
  const save = async (id, change) => (await call(changePlayers, d, '?id=' + id, { add: [], remove: [], ...change })).status;
  const captains = async () => (await list(d)).teams.map(t => t.captain);
  await save(1, { add: [1, 2], captain: 1 });
  await save(2, { add: [3], captain: 1 }); // plays for team 1
  assert.deepEqual(await captains(), [1, null]);
  await save(1, { captain: 2 });
  await save(1, {}); // keeps the captain
  assert.deepEqual(await captains(), [2, null]);
  await save(1, { remove: [2] });
  await save(1, { add: [2] }); // coming back doesn't make them captain again
  assert.deepEqual(await captains(), [null, null]);
  await save(1, { captain: 2 });
  await save(1, { captain: null });
  assert.deepEqual(await captains(), [null, null]);
  await save(1, { captain: 1 });
  assert.equal((await deletePlayer(ask('?id=1', cookie, 'DELETE'), d)).status, 200);
  assert.deepEqual(await captains(), [null, null]);
  for (const captain of ['1', 1.5, 0, {}]) assert.equal(await save(1, { captain }), 400);
});
test('the icon player is kept apart from the captain, and must be in the team', async () => {
  const d = setup();
  for (const n of ['One', 'Two', 'Three']) await register({ ...ok, name: 'Player ' + n }, d);
  await call(createTeam, d, '', team(1));
  const save = async change => (await call(changePlayers, d, '?id=1', { add: [], remove: [], ...change })).status;
  const roles = async () => { const [t] = (await list(d)).teams; return [t.icon, t.captain]; };
  await save({ add: [1, 2], icon: 1, captain: 1 });
  assert.deepEqual(await roles(), [1, 1]);
  await save({ captain: 2 });
  assert.deepEqual(await roles(), [1, 2]);
  await save({ icon: 3 }); // not in the team
  assert.deepEqual(await roles(), [null, 2]);
  await save({ icon: 1 });
  await save({ remove: [1] });
  assert.deepEqual(await roles(), [null, 2]);
  assert.equal(await save({ icon: '1' }), 400);
});
test('captains can be set on teams saved before captains were added', async () => {
  for (const first of ['list', 'save']) {
    const d = setup();
    await register(ok, d);
    await call(createTeam, d, '', team(1));
    await d.sql`ALTER TABLE teams DROP COLUMN captain, DROP COLUMN icon`;
    if (first === 'list') assert.equal((await list(d)).teams[0].captain, null);
    assert.equal((await call(changePlayers, d, '?id=1', { add: [1], remove: [], captain: 1 })).status, 200);
    assert.equal((await list(d)).teams[0].captain, 1);
  }
});
test('a team holds 12 players, and a larger one from before keeps its players', async () => {
  const d = setup();
  await register(ok, d);
  await d.sql`INSERT INTO players (name, name_key, dob, gender, whatsapp, membership, style, size, photo, payment_mode)
    SELECT 'P' || n, 'p' || n, '1990-01-01', 'Male', '1', 'Ann', 'Bowler', 'M', 'photos/x.jpg', 'Cash' FROM generate_series(2, 20) n`;
  await call(createTeam, d, '', team(1));
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const save = async change => (await call(changePlayers, d, '?id=1', { add: [], remove: [], ...change })).status;
  const size = async () => (await list(d)).players.filter(p => p.team_id === 1).length;
  assert.equal(await save({ add: range(1, 13) }), 409);
  assert.equal(await size(), 0);
  assert.equal(await save({ add: range(1, 12), captain: 1 }), 200);
  assert.equal(await save({ add: range(1, 12) }), 200); // the same players again
  assert.equal(await save({ add: [13] }), 409);
  assert.equal(await save({ add: [13], remove: [12] }), 200); // a swap
  assert.equal(await size(), 12);
  await d.sql`INSERT INTO team_players SELECT n, 1 FROM generate_series(14, 16) n`;
  assert.equal(await save({ captain: 2 }), 200);
  assert.equal(await save({ add: [17] }), 409);
  assert.equal(await save({ remove: [16] }), 200);
  assert.equal(await size(), 14);
});
