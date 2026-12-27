import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { register } from '../lib/register.js';
import { listPlayers, deletePlayer } from '../lib/players.js';
import { createTeam, updateTeam, setIcon } from '../lib/teams.js';
import { addSamples, removeSamples } from '../lib/samples.js';
import { ok, man, setup, ask, join, mark, login } from './helpers.js';

const png = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]).toString('base64');
const cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
const call = (action, d, q = '', body = {}, c = cookie) => action(new Request('http://x/api/x' + q, { method: 'POST', headers: c ? { cookie: c } : {}, body: JSON.stringify(body) }), d);
const list = async d => (await listPlayers(ask('', cookie), d)).json();

test('samples need the admin, and can be added twice without doubling', async () => {
  const d = setup();
  for (const action of [addSamples, removeSamples]) assert.equal((await call(action, d, '', {}, null)).status, 401);
  for (let i = 0; i < 2; i++) assert.equal((await call(addSamples, d)).status, 200);
  const { players, teams } = await list(d);
  assert.equal(players.length, 45);
  assert.deepEqual(teams.map(t => players.filter(p => p.team_id === t.id).length), [12, 10, 8, 0]);
  assert.deepEqual(teams.map(t => !!t.captain), [true, true, false, false]);
  assert.deepEqual(teams.map(t => t.icon), [900001, 900013, null, null]);
  assert.deepEqual(players.filter(p => p.icon_player).map(p => [p.id, p.gender]), [900036, 900033, 900031, 900013, 900001].map(id => [id, 'Male']));
  assert.equal(players.at(-1).regNo, 'SAMPLE-01');
  for (const f of new Set([...players.flatMap(p => [p.photo, p.payment]), ...teams.map(t => t.logo)].filter(Boolean))) assert.ok(existsSync(new URL('../public/' + f, import.meta.url)), f);
  assert.equal((await register(ok, d)).regNo, 'CM26-001'); // samples use up no real number
});
test('removing samples leaves every real player, team, captain and picture', async () => {
  const d = setup();
  await register(man, d);
  await register({ ...man, name: 'Ravi' }, d);
  await call(createTeam, d, '', { name: 'Real', owners: [{ name: 'Owner' }], logo: png });
  await mark(d, 1);
  await call(setIcon, d, '?id=1', { icon: 1 });
  const before = await list(d), files = [...d.files.keys()];
  await call(addSamples, d);
  // Mixed on purpose: a sample in the real team, a real player in a sample team, and an uploaded logo on a sample team.
  await join(d, 1, [900045]);
  await mark(d, 2);
  await call(setIcon, d, '?id=900004', { icon: 2 });
  await call(updateTeam, d, '?id=900004', { name: 'Sample Warriors', owners: [{ name: 'Owner' }], logo: png });
  assert.equal((await deletePlayer(ask('?id=900001', cookie, 'DELETE'), { ...d, del: async l => { assert.deepEqual(l, []); } })).status, 200);
  assert.equal((await call(removeSamples, d)).status, 200);
  await d.sql`UPDATE players SET icon_player = false WHERE id = 2`; // marked above
  assert.deepEqual(await list(d), before);
  assert.deepEqual([...d.files.keys()], files);
  assert.equal((await call(removeSamples, d)).status, 200);
  assert.equal((await register({ ...man, name: 'New' }, d)).regNo, 'CM26-003');
});
test('samples can be added to tables made by the first live version', async () => {
  const d = setup();
  await register(ok, d);
  await call(createTeam, d, '', { name: 'Real', owners: [{ name: 'Owner' }] });
  await d.sql`ALTER TABLE players DROP COLUMN crop, DROP COLUMN payment_mode, ALTER COLUMN payment SET NOT NULL`;
  await d.sql`ALTER TABLE teams DROP COLUMN captain, DROP COLUMN icon, ADD COLUMN slot int UNIQUE CHECK (slot BETWEEN 1 AND 10)`;
  await d.sql`UPDATE teams SET slot = 1`;
  await d.sql`ALTER TABLE teams ALTER COLUMN slot SET NOT NULL`;
  assert.equal((await call(addSamples, d)).status, 200);
  assert.deepEqual((await list(d)).teams.map(t => t.captain), [null, 900001, 900013, null, null]);
});
