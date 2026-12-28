import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from '../lib/register.js';
import { createTeam, setIcon } from '../lib/teams.js';
import { addSamples } from '../lib/samples.js';
import { groupOf } from '../lib/rules.js';
import { fillPlaces, showSquads, sellPlayer, undoSale } from '../lib/squads.js';
import { ok, man, setup, ask, join, mark, login } from './helpers.js';

const cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
const call = (action, d, q = '', body = {}) => action(new Request('http://x/api/x' + q, { method: 'POST', headers: { cookie }, body: JSON.stringify(body) }), d);
const show = async d => (await showSquads(ask('', cookie), d)).json();
const squad = (female, senior, open) => Object.entries({ female, senior, open }).flatMap(([group, n]) => Array.from({ length: n }, (_, i) => ({ id: group + i, group })));
const sizes = ({ places, over }) => [places.female.length, places.senior.length, places.open.length, over.length];

test('every woman is in the female group, and men are 47+ or open', () => {
  const group = (gender, dob, membership) => groupOf({ membership, gender, dob }, '2026-12-24');
  assert.equal(group('Female', '1950-01-01', 'Ann'), 'female');
  assert.equal(group('Female', '1995-01-01', 'Rotarian'), 'female'); // whatever her membership
  assert.equal(group('Male', '1978-12-24', 'Rotarian'), 'senior'); // 48 today
  assert.equal(group('Male', '1978-12-25', 'Rotarian'), 'open'); // 48 tomorrow, so still 47
  assert.equal(group('Male', '1995-01-01', 'Ann'), 'open');
});
test('players take the places of their group', () => {
  assert.deepEqual(sizes(fillPlaces(squad(3, 2, 6))), [3, 2, 6, 0]);
  assert.deepEqual(sizes(fillPlaces(squad(0, 0, 0))), [0, 0, 0, 0]);
  assert.deepEqual(sizes(fillPlaces(squad(5, 0, 1))), [3, 0, 1, 2]); // more women don't take open places
  const owner = { id: 'owner', group: 'senior', retained: true };
  assert.equal(fillPlaces([...squad(0, 2, 0), owner]).places.senior[0], owner);
  assert.deepEqual(sizes(fillPlaces(squad(0, 3, 0))), [0, 2, 0, 1]); // a third 47+ man has no place
  assert.deepEqual(sizes(fillPlaces(squad(1, 1, 8))), [1, 1, 6, 2]);
});
test('shows each team, without its icon player in a place, and who is left', async () => {
  const d = setup();
  assert.equal((await showSquads(ask(''), d)).status, 401);
  assert.deepEqual((await show(d)).teams, []);
  for (const p of [{ ...man, name: 'Icon', dob: '1960-01-01' }, { ...ok, name: 'Ann' }, { ...man, name: 'Senior', dob: '1960-01-01' }, { ...man, name: 'Open' }, { ...ok, name: 'Ann left' }]) await register(p, d);
  await call(createTeam, d, '', { name: 'Team', owners: [{ name: 'Owner' }] });
  await call(createTeam, d, '', { name: 'Empty', owners: [{ name: 'Owner' }] });
  await mark(d, 1);
  await call(setIcon, d, '?id=1', { icon: 1 });
  await join(d, 1, [2, 3]);
  const { teams: [team, empty], groups, samples } = await show(d);
  assert.equal(team.lead.name, 'Icon');
  assert.deepEqual(Object.values(team.places).map(l => l.map(p => p.name)), [['Ann'], ['Senior'], []]);
  assert.deepEqual(Object.keys(team.lead).sort(), ['crop', 'group', 'id', 'name', 'photo', 'points', 'retained']); // no phone number or birth date
  assert.deepEqual([empty.lead, sizes(empty)], [null, [0, 0, 0, 0]]);
  assert.deepEqual(groups.map(g => [g.key, g.size, g.left]), [['female', 3, 1], ['senior', 2, 0], ['open', 6, 1]]);
  assert.equal(samples, false);
});
test('the samples have one complete squad', async () => {
  const d = setup();
  await call(addSamples, d);
  const { teams, samples } = await show(d);
  assert.deepEqual(teams.map(sizes), [[3, 2, 6, 0], [2, 1, 6, 0], [3, 2, 3, 0], [0, 0, 0, 0]]);
  assert.equal(samples, true);
});
const market = async (names = ['Icon', 'One', 'Two', 'Free']) => {
  const d = setup();
  for (const name of names) await register({ ...(name === names[0] ? man : ok), name }, d);
  for (const n of [1, 2]) await call(createTeam, d, '', { name: 'Team ' + n, owners: [{ name: 'Owner' }] });
  await mark(d, 1);
  await call(setIcon, d, '?id=1', { icon: 1 });
  return { d, sell: async (id, team, points) => (await call(sellPlayer, d, '?id=' + id, { team, points })).status,
    undo: async id => (await call(undoSale, d, '?id=' + id)).status, left: async () => (await show(d)).teams.map(t => t.left) };
};
test('a sale takes points from the team, and can be corrected or undone', async () => {
  const { d, sell, undo, left } = await market();
  await d.sql`ALTER TABLE team_players DROP COLUMN points`; // as in tables made before points were added
  assert.deepEqual(await left(), [100000, 100000]);
  assert.deepEqual([await sell(2, 1, 60000), await left()], [200, [40000, 100000]]);
  assert.deepEqual([await sell(3, 1, 40001), await left()], [409, [40000, 100000]]); // more than the team has
  assert.deepEqual([await sell(3, 1, 40000), await left()], [200, [0, 100000]]);
  assert.deepEqual([await sell(2, 1, 50000), await left()], [200, [10000, 100000]]); // other points
  assert.deepEqual([await sell(2, 2, 50000), await left()], [200, [60000, 50000]]); // another team
  assert.deepEqual([await undo(2), await undo(2), await left()], [200, 404, [60000, 100000]]);
  assert.deepEqual((await show(d)).teams.map(t => t.places.female.map(p => p.name)), [['Two'], []]);
});
test('refuses wrong sales', async () => {
  const { d, sell, undo } = await market();
  for (const bad of [-1, 1.5, '5', null, undefined, 100001]) assert.equal(await sell(2, 1, bad), 400);
  for (const team of [null, '1', 0]) assert.equal(await sell(2, team, 5), 400);
  assert.deepEqual([await sell(2, 99, 5), await sell(99, 1, 5), await sell('x', 1, 5)], [404, 404, 404]);
  assert.deepEqual([await sell(1, 2, 5), await undo(1)], [409, 404]); // the icon player
  for (const action of [sellPlayer, undoSale]) assert.equal((await action(new Request('http://x/api/x?id=2', { method: 'POST', body: '{"team":1,"points":1}' }), d)).status, 401);
  assert.deepEqual((await show(d)).teams.map(sizes), [[0, 0, 0, 0], [0, 0, 0, 0]]);
});
test('a team can only buy the players it still has a place for', async () => {
  const { d, sell, undo } = await market(Array.from({ length: 20 }, (_, i) => 'Player ' + i));
  await d.sql`UPDATE players SET membership = 'Rotarian', gender = 'Male', dob = CASE WHEN id < 10 THEN '1950-01-01' ELSE '1995-01-01' END WHERE id > 5`;
  // 2 to 5 are women, 6 to 9 are 47+ men, 10 to 20 are open. Team 2 has no icon player yet.
  const buy = async ids => { const got = []; for (const id of ids) got.push(await sell(id, 2, 1)); return got; };
  assert.deepEqual(await buy([2, 3, 4, 5]), [200, 200, 200, 409]);
  assert.deepEqual(await buy([6, 7, 8]), [200, 200, 409]);
  assert.deepEqual(await buy([10, 11, 12, 13, 14, 15, 16]), [200, 200, 200, 200, 200, 200, 409]);
  assert.match((await (await call(sellPlayer, d, '?id=8', { team: 2, points: 1 })).json()).message, /^Team 2 already has its 2 men aged over 47\.$/);
  assert.equal(await sell(7, 2, 9), 200); // points can be corrected in a full team
  assert.equal(await sell(8, 1, 1), 200);
  assert.equal(await sell(8, 2, 1), 409); // moving a player follows the same rule
  await mark(d, 9);
  assert.equal((await call(setIcon, d, '?id=2', { icon: 9 })).status, 200); // the icon player takes none of these places
  assert.deepEqual((await show(d)).teams.map(sizes), [[0, 1, 0, 0], [3, 2, 6, 0]]);
  await undo(6);
  assert.equal(await sell(8, 2, 1), 200);
  const left = async () => (await show(d)).groups.find(g => g.key === 'open').left, before = await left();
  await mark(d, 20); // an icon player with no team yet isn't there to buy for a group's place
  assert.equal(await left(), before - 1);
});
test('players who were already in a full group stay until the sale is undone', async () => {
  const { d, sell, undo, left } = await market(['Icon', 'One', 'Two', 'Three', 'Four']);
  await join(d, 1, [2, 3, 4, 5]);
  assert.deepEqual((await show(d)).teams.map(sizes)[0], [3, 0, 0, 1]);
  assert.equal(await sell(5, 1, 700), 200); // their points still count
  assert.deepEqual(await left(), [99300, 100000]);
  assert.equal(await undo(5), 200);
  assert.deepEqual((await show(d)).teams.map(sizes)[0], [3, 0, 0, 0]);
});
