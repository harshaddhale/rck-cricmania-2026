import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from '../lib/register.js';
import { createTeam, setIcon } from '../lib/teams.js';
import { addSamples } from '../lib/samples.js';
import { groupOf, fillPlaces, showSquads, sellPlayer, undoSale } from '../lib/squads.js';
import { ok, setup, ask, join, login } from './helpers.js';

const cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
const call = (action, d, q = '', body = {}) => action(new Request('http://x/api/x' + q, { method: 'POST', headers: { cookie }, body: JSON.stringify(body) }), d);
const show = async d => (await showSquads(ask('', cookie), d)).json();
const squad = (ann, senior, open) => Object.entries({ ann, senior, open }).flatMap(([group, n]) => Array.from({ length: n }, (_, i) => ({ id: group + i, group })));
const sizes = ({ places, over }) => [places.ann.length, places.senior.length, places.open.length, over.length];

test('an Ann stays an Ann at any age, and 55+ is only for men', () => {
  const group = (membership, gender, dob) => groupOf({ membership, gender, dob }, '2026-12-24');
  assert.equal(group('Ann', 'Female', '1950-01-01'), 'ann');
  assert.equal(group('Ann', 'Female', '1995-01-01'), 'ann');
  assert.equal(group('Rotarian', 'Male', '1971-12-24'), 'senior'); // 55 today
  assert.equal(group('Rotarian', 'Male', '1971-12-25'), 'open'); // 55 tomorrow
  assert.equal(group('Rotarian', 'Female', '1950-01-01'), 'open');
});
test('players take the places of their group', () => {
  assert.deepEqual(sizes(fillPlaces(squad(3, 2, 6))), [3, 2, 6, 0]);
  assert.deepEqual(sizes(fillPlaces(squad(0, 0, 0))), [0, 0, 0, 0]);
  assert.deepEqual(sizes(fillPlaces(squad(5, 0, 1))), [3, 0, 3, 0]); // more Anns take open places
  assert.deepEqual(sizes(fillPlaces(squad(5, 0, 5))), [3, 0, 6, 1]);
  assert.deepEqual(sizes(fillPlaces(squad(0, 3, 0))), [0, 2, 0, 1]); // a third 55+ man has no place
  assert.deepEqual(sizes(fillPlaces(squad(1, 1, 8))), [1, 1, 6, 2]);
});
test('shows each team, without its icon player in a place, and who is left', async () => {
  const d = setup();
  assert.equal((await showSquads(ask(''), d)).status, 401);
  assert.deepEqual((await show(d)).teams, []);
  const man = { ...ok, gender: 'Male', membership: 'Rotarian' };
  for (const p of [{ ...man, name: 'Icon', dob: '1960-01-01' }, { ...ok, name: 'Ann' }, { ...man, name: 'Senior', dob: '1960-01-01' }, { ...man, name: 'Open' }, { ...ok, name: 'Ann left' }]) await register(p, d);
  await call(createTeam, d, '', { name: 'Team', owners: [{ name: 'Owner' }] });
  await call(createTeam, d, '', { name: 'Empty', owners: [{ name: 'Owner' }] });
  await call(setIcon, d, '?id=1', { icon: 1 });
  await join(d, 1, [2, 3]);
  const { teams: [team, empty], groups, samples } = await show(d);
  assert.equal(team.lead.name, 'Icon');
  assert.deepEqual(Object.values(team.places).map(l => l.map(p => p.name)), [['Ann'], ['Senior'], []]);
  assert.deepEqual(Object.keys(team.lead).sort(), ['crop', 'group', 'id', 'name', 'photo', 'points', 'retained']); // no phone number or birth date
  assert.deepEqual([empty.lead, sizes(empty)], [null, [0, 0, 0, 0]]);
  assert.deepEqual(groups.map(g => [g.key, g.size, g.left]), [['ann', 3, 1], ['senior', 2, 0], ['open', 6, 1]]);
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
  for (const name of names) await register({ ...ok, name }, d);
  for (const n of [1, 2]) await call(createTeam, d, '', { name: 'Team ' + n, owners: [{ name: 'Owner' }] });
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
  assert.deepEqual((await show(d)).teams.map(t => t.places.ann.map(p => p.name)), [['Two'], []]);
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
test('a team can buy 11 players, also before its icon player is chosen', async () => {
  const { d, sell } = await market(Array.from({ length: 14 }, (_, i) => 'Player ' + i));
  for (const id of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) assert.equal(await sell(id, 2, 1), 200);
  assert.equal(await sell(13, 2, 1), 409);
  assert.equal(await sell(12, 2, 2), 200); // a correction in a full team
  assert.equal((await call(setIcon, d, '?id=2', { icon: 13 })).status, 200);
  assert.equal(await sell(14, 2, 1), 409);
});
