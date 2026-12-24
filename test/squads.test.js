import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from '../lib/register.js';
import { createTeam, changePlayers } from '../lib/teams.js';
import { addSamples } from '../lib/samples.js';
import { groupOf, fillPlaces, showSquads, savePoints } from '../lib/squads.js';
import { ok, setup, ask, login } from './helpers.js';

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
  await call(createTeam, d, '', { name: 'Team', owner: 'Owner' });
  await call(createTeam, d, '', { name: 'Empty', owner: 'Owner' });
  await call(changePlayers, d, '?id=1', { add: [1, 2, 3], remove: [], captain: 2, icon: 1 });
  const { teams: [team, empty], groups, samples } = await show(d);
  assert.equal(team.lead.name, 'Icon');
  assert.deepEqual(Object.values(team.places).map(l => l.map(p => p.name)), [['Ann'], ['Senior'], []]);
  assert.deepEqual(Object.keys(team.lead).sort(), ['crop', 'group', 'id', 'name', 'photo', 'points']); // no phone number or birth date
  assert.deepEqual([empty.lead, sizes(empty)], [null, [0, 0, 0, 0]]);
  assert.deepEqual(groups.map(g => [g.key, g.size, g.left]), [['ann', 3, 1], ['senior', 2, 0], ['open', 6, 1]]);
  assert.equal(samples, false);
  await call(changePlayers, d, '?id=1', { add: [], remove: [], icon: null });
  assert.equal((await show(d)).teams[0].lead.name, 'Ann'); // the captain stands in
});
test('the samples have one complete squad', async () => {
  const d = setup();
  await call(addSamples, d);
  const { teams, samples } = await show(d);
  assert.deepEqual(teams.map(sizes), [[3, 2, 6, 0], [2, 1, 6, 0], [3, 2, 3, 0], [0, 0, 0, 0]]);
  assert.equal(samples, true);
});
test('a player\'s points come off what the team has left', async () => {
  const d = setup(), pay = async (id, points) => (await call(savePoints, d, '?id=' + id, { points })).status;
  const left = async () => (await show(d)).teams[0].left;
  for (const name of ['Icon', 'One', 'Two', 'Free']) await register({ ...ok, name }, d);
  await call(createTeam, d, '', { name: 'Team', owner: 'Owner' });
  await call(changePlayers, d, '?id=1', { add: [1, 2, 3], remove: [], captain: 1, icon: 1 });
  await d.sql`ALTER TABLE team_players DROP COLUMN points`; // as on the live site before this version
  assert.equal(await left(), 100000);
  assert.deepEqual([await pay(2, 60000), await left()], [200, 40000]);
  assert.deepEqual([await pay(3, 40001), await left()], [409, 40000]); // more than the team has
  assert.deepEqual([await pay(3, 40000), await left()], [200, 0]);
  assert.deepEqual([await pay(2, 50000), await left()], [200, 10000]); // a correction
  for (const bad of [-1, 1.5, '5', undefined, 100001]) assert.equal(await pay(2, bad), 400);
  assert.deepEqual([await pay(1, 5), await pay(4, 5), await pay(99, 5), await pay('x', 5)], [409, 404, 404, 404]);
  assert.equal((await savePoints(new Request('http://x/api/x?id=2', { method: 'PATCH', body: '{"points":1}' }), d)).status, 401);
  assert.deepEqual([await pay(2, null), await left()], [200, 60000]);
  await call(changePlayers, d, '?id=1', { add: [], remove: [3] }); // points come back when a player leaves
  assert.equal(await left(), 100000);
});
