import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from '../lib/register.js';
import { listPlayers, deletePlayer } from '../lib/players.js';
import { createTeam, updateTeam, setIcon, deleteTeam } from '../lib/teams.js';
import { sellPlayer } from '../lib/squads.js';
import { ok, setup, ask, join, login } from './helpers.js';

const png = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]).toString('base64');
const cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
const call = (action, d, q, body, c = cookie) => action(new Request('http://x/api/teams' + q, { method: 'POST', headers: c ? { cookie: c } : {}, body: JSON.stringify(body) }), d);
const list = async d => (await listPlayers(ask('', cookie), d)).json();
const team = (n, extra) => ({ name: 'Team ' + n, owner: 'Owner ' + n, ...extra });

test('only the admin can change teams', async () => {
  const d = setup();
  for (const action of [createTeam, updateTeam, setIcon, deleteTeam]) assert.equal((await call(action, d, '?id=1', team(1), null)).status, 401);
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
test('players are freed when the team is deleted, and leave it when they are deleted', async () => {
  const d = setup();
  for (const n of ['One', 'Two', 'Three']) await register({ ...ok, name: 'Player ' + n }, d);
  for (const n of [1, 2]) await call(createTeam, d, '', team(n));
  await join(d, 1, [1]); await join(d, 2, [2, 3]);
  assert.match(await (await listPlayers(ask('?csv', cookie), d)).text(), /"Player One".*"Team 1"/);
  assert.equal((await deletePlayer(ask('?id=1', cookie, 'DELETE'), d)).status, 200);
  await call(deleteTeam, d, '?id=2');
  assert.deepEqual((await list(d)).players.map(p => [p.id, p.team]), [[3, null], [2, null]]);
});
test('the icon player joins the team as its captain, and the previous one leaves', async () => {
  const d = setup();
  for (const n of ['One', 'Two', 'Three']) await register({ ...ok, name: 'Player ' + n }, d);
  for (const n of [1, 2]) await call(createTeam, d, '', team(n));
  const save = async (id, icon) => (await call(setIcon, d, '?id=' + id, { icon })).status;
  const now = async () => { const { teams, players } = await list(d); return [teams.map(t => [t.icon, t.captain]), players.filter(p => p.team_id).map(p => [p.id, p.team_id])]; };
  assert.equal(await save(1, 1), 200);
  assert.equal(await save(1, 1), 200); // a repeated save is harmless
  assert.deepEqual(await now(), [[[1, 1], [null, null]], [[1, 1]]]);
  assert.equal(await save(2, 1), 409); // already in team 1
  assert.equal(await save(1, 2), 200);
  assert.deepEqual(await now(), [[[2, 2], [null, null]], [[2, 1]]]);
  await call(sellPlayer, d, '?id=3', { team: 1, points: 500 });
  assert.equal(await save(1, 3), 200); // a bought player becomes the icon player, and costs nothing
  assert.deepEqual(await now(), [[[3, 3], [null, null]], [[3, 1]]]);
  assert.equal((await d.sql`SELECT points FROM team_players`)[0].points, null);
  assert.equal(await save(1, null), 200);
  assert.deepEqual(await now(), [[[null, null], [null, null]], []]);
  for (const icon of ['1', 1.5, 0, {}, undefined]) assert.equal(await save(1, icon), 400);
  assert.deepEqual([await save(99, 1), await save(1, 99)], [404, 404]);
  await save(1, 1);
  await deletePlayer(ask('?id=1', cookie, 'DELETE'), d);
  assert.deepEqual(await now(), [[[null, null], [null, null]], []]);
});
test('icon players can be set on teams saved before they were added', async () => {
  for (const first of ['list', 'save']) {
    const d = setup();
    await register(ok, d);
    await call(createTeam, d, '', team(1));
    await d.sql`ALTER TABLE teams DROP COLUMN captain, DROP COLUMN icon`;
    if (first === 'list') assert.equal((await list(d)).teams[0].captain, null);
    assert.equal((await call(setIcon, d, '?id=1', { icon: 1 })).status, 200);
    assert.equal((await list(d)).teams[0].captain, 1);
  }
});
test('a full team from before keeps its players, and only changes who the icon player is', async () => {
  const d = setup();
  await register(ok, d);
  await d.sql`INSERT INTO players (name, name_key, dob, gender, whatsapp, membership, style, size, photo, payment_mode)
    SELECT 'P' || n, 'p' || n, '1990-01-01', 'Male', '1', 'Ann', 'Bowler', 'M', 'photos/x.jpg', 'Cash' FROM generate_series(2, 13) n`;
  await call(createTeam, d, '', team(1));
  await join(d, 1, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const save = async icon => (await call(setIcon, d, '?id=1', { icon })).status;
  assert.equal(await save(13), 409);
  assert.equal(await save(1), 200);
  assert.equal(await save(13), 200); // a swap
  assert.equal((await list(d)).players.filter(p => p.team_id === 1).length, 12);
});
