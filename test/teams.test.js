import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from '../lib/register.js';
import { listPlayers, markIconPlayer, deletePlayer } from '../lib/players.js';
import { createTeam, updateTeam, setIcon, deleteTeam } from '../lib/teams.js';
import { sellPlayer, undoSale, showSquads } from '../lib/squads.js';
import { ok, man, setup, ask, join, mark, login } from './helpers.js';

const png = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]).toString('base64');
const cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
const call = (action, d, q, body, c = cookie) => action(new Request('http://x/api/teams' + q, { method: 'POST', headers: c ? { cookie: c } : {}, body: JSON.stringify(body) }), d);
const list = async d => (await listPlayers(ask('', cookie), d)).json();
const team = (n, extra) => ({ name: 'Team ' + n, owners: [{ name: 'Owner ' + n }], ...extra });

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
  for (const bad of [null, team(1, { name: ' ' }), team(1, { owners: [] }), team(1, { logo: 'data:image/svg+xml;base64,AAAA' }), team(1, { logo: 'data:image/png;base64,' }), team(1, { logo: 5 })])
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
  for (const n of ['One', 'Two', 'Three']) await register({ ...man, name: 'Player ' + n }, d);
  for (const n of [1, 2]) await call(createTeam, d, '', team(n));
  await mark(d, 1, 2, 3);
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
  await register({ ...ok, name: 'Woman' }, d);
  assert.equal(await save(1, 4), 409);
  await save(1, 1);
  await deletePlayer(ask('?id=1', cookie, 'DELETE'), d);
  assert.deepEqual(await now(), [[[null, null], [null, null]], []]);
});
test('only players the admin set as icon players can be chosen for a team', async () => {
  const d = setup();
  for (const n of ['One', 'Two']) await register({ ...man, name: 'Player ' + n }, d);
  await register({ ...ok, name: 'Woman' }, d);
  await call(createTeam, d, '', team(1));
  const set = (id, iconPlayer, c) => call(markIconPlayer, d, '?id=' + id, { iconPlayer }, c), choose = async icon => (await call(setIcon, d, '?id=1', { icon })).status;
  const marked = async () => (await list(d)).players.filter(p => p.icon_player).map(p => p.id);
  assert.equal((await set(1, true, null)).status, 401);
  assert.deepEqual([(await set(1, 'yes')).status, (await set('x', true)).status, (await set(99, true)).status, (await set(3, true)).status], [400, 400, 404, 409]);
  assert.equal(await choose(1), 409);
  for (let i = 0; i < 2; i++) assert.equal((await set(1, true)).status, 200);
  assert.deepEqual(await marked(), [1]);
  assert.deepEqual([await choose(1), await choose(2)], [200, 409]);
  assert.match((await (await set(1, false)).json()).message, /icon player of Team 1/); // not while a team has him
  assert.equal(await choose(null), 200);
  assert.deepEqual(await marked(), [1]); // still there for another team
  assert.equal((await set(1, false)).status, 200);
  assert.deepEqual(await marked(), []);
});
test('icon players chosen before players could be marked stay, and are marked', async () => {
  for (const first of ['list', 'save']) {
    const d = setup();
    for (const n of ['One', 'Two']) await register({ ...man, name: 'Player ' + n }, d);
    await call(createTeam, d, '', team(1));
    await mark(d, 1);
    await call(setIcon, d, '?id=1', { icon: 1 });
    await d.sql`ALTER TABLE players DROP COLUMN icon_player`; // the table of the version before
    if (first === 'save') assert.equal((await call(setIcon, d, '?id=1', { icon: 2 })).status, 409);
    const { teams, players } = await list(d);
    assert.equal(teams[0].icon, 1);
    assert.deepEqual(players.map(p => [p.id, p.icon_player]), [[2, false], [1, true]]);
    assert.equal((await register({ ...man, name: 'Player Three' }, d)).regNo, 'CM26-003');
  }
});
test('icon players can be set on teams saved before they were added', async () => {
  for (const first of ['list', 'save']) {
    const d = setup();
    await register(man, d);
    await call(createTeam, d, '', team(1));
    await d.sql`ALTER TABLE teams DROP COLUMN captain, DROP COLUMN icon`;
    await mark(d, 1);
    if (first === 'list') assert.equal((await list(d)).teams[0].captain, null);
    assert.equal((await call(setIcon, d, '?id=1', { icon: 1 })).status, 200);
    assert.equal((await list(d)).teams[0].captain, 1);
  }
});
test('a full team from before keeps its players, and only changes who the icon player is', async () => {
  const d = setup();
  await register(man, d);
  await d.sql`INSERT INTO players (name, name_key, dob, gender, whatsapp, membership, style, size, photo, payment_mode)
    SELECT 'P' || n, 'p' || n, '1990-01-01', 'Male', '1', 'Ann', 'Bowler', 'M', 'photos/x.jpg', 'Cash' FROM generate_series(2, 13) n`;
  await call(createTeam, d, '', team(1));
  await join(d, 1, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  await mark(d, 1, 13);
  const save = async icon => (await call(setIcon, d, '?id=1', { icon })).status;
  assert.equal(await save(13), 409);
  assert.equal(await save(1), 200);
  assert.equal(await save(13), 200); // a swap
  assert.equal((await list(d)).players.filter(p => p.team_id === 1).length, 12);
});
test('a team has one or two owners, and can retain one who is a player for 5,000 points', async () => {
  const d = setup();
  for (const n of ['One', 'Two', 'Three', 'Four']) await register({ ...man, name: 'Player ' + n }, d);
  const owners = (...list) => ({ owners: list.map(([name, player, retain]) => ({ name, player, retain })) });
  const save = async (id, list, n = id) => (await call(updateTeam, d, '?id=' + id, team(n, owners(...list)))).status;
  const squads = async () => (await (await showSquads(ask('', cookie), d)).json()).teams.map(t => [t.left, ...Object.values(t.places).flat().map(p => [p.id, p.retained])]);
  assert.equal((await call(createTeam, d, '', team(1, owners(['Asha', 1, true], ['Ravi', null, false])))).status, 200);
  assert.equal((await call(createTeam, d, '', team(2))).status, 200);
  assert.deepEqual((await list(d)).teams[0].owners, [{ name: 'Asha', player: 1, retained: true }, { name: 'Ravi', player: null, retained: false }]);
  assert.deepEqual(await squads(), [[95000, [1, true]], [100000]]);
  assert.equal(await save(1, [['Asha', 1, true], ['Ravi', 2, true]]), 400); // only one
  assert.equal(await save(1, [['Asha', 1, false], ['Ravi', 2, true]]), 200); // the other one instead
  assert.deepEqual(await squads(), [[95000, [2, true]], [100000]]);
  for (let i = 0; i < 2; i++) assert.equal(await save(1, [['Asha', 1, true], ['Ravi', 2, false]]), 200); // a repeated save is harmless
  assert.deepEqual(await squads(), [[95000, [1, true]], [100000]]);
  // A retained owner can't be sold, freed as a sale, or retained by another team.
  assert.deepEqual([(await call(sellPlayer, d, '?id=1', { team: 2, points: 9 })).status, (await call(undoSale, d, '?id=1')).status, await save(2, [['Asha', 1, true]])], [409, 404, 409]);
  assert.equal(await save(1, [['Ravi', 2, false]]), 200); // neither is retained now
  assert.deepEqual(await squads(), [[100000], [100000]]);
  await call(sellPlayer, d, '?id=2', { team: 2, points: 700 }); // so another team can buy the owner
  assert.equal(await save(1, [['Ravi', 2, false]]), 200);
  await call(sellPlayer, d, '?id=3', { team: 1, points: 95001 });
  assert.equal(await save(1, [['Four', 4, true]]), 409); // 4,999 points left
  assert.equal(await save(1, [['Three', 3, true]]), 409); // bought in the auction
  await mark(d, 4);
  await call(setIcon, d, '?id=2', { icon: 4 });
  assert.equal(await save(2, [['Four', 4, true]]), 409); // the icon player is free already
  assert.equal(await save(2, [['Four', 4, false]]), 200);
  for (const bad of [[], [['A', null, true]], [['Asha', 1], ['Ravi', 1]], [['Asha', '1']], [['Asha'], ['Ravi'], ['Tara']], [['Asha'], ['']]]) assert.equal(await save(2, bad), 400, JSON.stringify(bad));
  assert.equal(await save(2, [['Asha', 99]]), 409);
  assert.deepEqual(await squads(), [[4999, [3, false]], [99300, [2, false]]]);
});
test('a retained owner who becomes the icon player costs nothing', async () => {
  const d = setup();
  await register(man, d);
  await call(createTeam, d, '', team(1, { owners: [{ name: 'Asha', player: 1, retain: true }] }));
  await mark(d, 1);
  assert.equal((await call(setIcon, d, '?id=1', { icon: 1 })).status, 200);
  const { teams: [t] } = await (await showSquads(ask('', cookie), d)).json();
  assert.deepEqual([t.left, t.lead.id, t.places.open], [100000, 1, []]);
  assert.equal((await list(d)).teams[0].owners[0].retained, false);
  await deletePlayer(ask('?id=1', cookie, 'DELETE'), d);
  assert.deepEqual((await list(d)).teams[0].owners, [{ name: 'Asha', player: null, retained: false }]);
});
test('owners work on tables made before there could be two', async () => {
  const d = setup();
  await register(ok, d);
  await call(createTeam, d, '', team(1));
  await d.sql`ALTER TABLE teams DROP COLUMN owner2, DROP COLUMN owner_player, DROP COLUMN owner2_player`;
  await d.sql`ALTER TABLE team_players DROP COLUMN retained`;
  assert.equal((await call(updateTeam, d, '?id=1', team(1, { owners: [{ name: 'Asha', player: 1, retain: true }] }))).status, 200);
  assert.equal((await list(d)).players[0].team, 'Team 1');
});
test('an owner can only be retained while the team has a place in their group', async () => {
  const d = setup();
  for (const n of ['One', 'Two', 'Three', 'Four']) await register({ ...ok, name: 'Player ' + n }, d); // all women
  await call(createTeam, d, '', team(1));
  const retain = async (player, name = 'Asha') => (await call(updateTeam, d, '?id=1', team(1, { owners: [{ name, player, retain: true }] }))).status;
  for (const id of [1, 2]) await call(sellPlayer, d, '?id=' + id, { team: 1, points: 1 });
  assert.equal(await retain(3), 200);
  assert.equal((await call(sellPlayer, d, '?id=4', { team: 1, points: 1 })).status, 409); // the retained owner takes the third place
  assert.equal(await retain(3, 'Renamed'), 200);
  assert.equal(await retain(4), 200); // instead of the other owner
  await call(updateTeam, d, '?id=1', team(1));
  await call(sellPlayer, d, '?id=3', { team: 1, points: 1 });
  assert.equal(await retain(4), 409);
});
