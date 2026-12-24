import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from '../lib/register.js';
import { deletePlayer } from '../lib/players.js';
import { createTeam, setIcon } from '../lib/teams.js';
import { sellPlayer, undoSale } from '../lib/squads.js';
import { ageGroup, showAuction, drawPlayer, restartAuction } from '../lib/auction.js';
import { ok, setup, ask, login } from './helpers.js';

const cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
const call = (action, d, q = '', body = {}, c = cookie) => action(new Request('http://x/api/x' + q, { method: 'POST', headers: c ? { cookie: c } : {}, body: JSON.stringify(body) }), d);
const draw = async (d, turn) => (await call(drawPlayer, d, '', { turn })).json();
const show = async d => (await showAuction(ask('', cookie), d)).json();
/** Registers players 1 to n, with player 1 as the icon player of a team. */
async function pool(n) {
  const d = setup();
  for (let i = 1; i <= n; i++) await register({ ...ok, name: 'Player ' + i }, d);
  await call(createTeam, d, '', { name: 'Team', owners: [{ name: 'Owner' }] });
  await call(setIcon, d, '?id=1', { icon: 1 });
  return d;
}

test('only the admin can see or run the auction', async () => {
  const d = setup();
  for (const action of [showAuction, drawPlayer, restartAuction]) assert.equal((await action(ask(''), d)).status, 401);
  assert.deepEqual(await show(d), { shown: [], waiting: [], inTeams: 0, samples: false });
  assert.deepEqual((await draw(d, 0)).shown, []);
});
test('shows everyone without a team exactly once, then starts a new round', async () => {
  const d = await pool(8);
  for (let turn = 0; turn < 7; turn++) assert.equal((await draw(d, turn)).shown.length, turn + 1);
  const { shown, waiting } = await draw(d, 7);
  assert.deepEqual(shown.map(p => p.id).sort(), [2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(waiting, []);
  assert.deepEqual(await show(d), { shown, waiting, inTeams: 1, samples: false }); // a refreshed page shows the same
  for (const id of [2, 3]) await call(sellPlayer, d, '?id=' + id, { team: 1, points: 10 });
  assert.deepEqual((await (await call(restartAuction, d)).json()).waiting, ['Player 4', 'Player 5', 'Player 6', 'Player 7', 'Player 8']);
});
test('a double click or a second screen uses up one player', async () => {
  const d = await pool(6);
  await Promise.all([draw(d, 0), draw(d, 0), draw(d, 0)]);
  const { shown } = await draw(d, 0);
  assert.equal(shown.length, 1);
  assert.equal((await draw(d, undefined)).shown.length, 1);
  await deletePlayer(ask('?id=' + shown[0].id, cookie, 'DELETE'), d);
  assert.equal((await draw(d, 0)).shown.length, 1);
});
test('sends no phone number or birth date to the big screen', async () => {
  const d = await pool(2);
  const { shown: [p] } = await draw(d, 0);
  assert.deepEqual(Object.keys(p).sort(), ['age', 'crop', 'group', 'id', 'membership', 'name', 'photo', 'regNo', 'style', 'team', 'turn']);
});
test('every waiting player has the same chance', async () => {
  const d = await pool(4), first = { 2: 0, 3: 0, 4: 0 };
  for (let i = 0; i < 900; i++) { first[(await draw(d, 0)).shown[0].id]++; await call(restartAuction, d); }
  for (const n of Object.values(first)) assert.ok(n > 210 && n < 390, JSON.stringify(first)); // 300 each, give or take 6 standard deviations
});
test('age groups change on the birthday', () => {
  const on = dob => ageGroup(dob, '2026-12-24');
  assert.deepEqual(['2006-12-25', '2006-12-24', '1996-12-25', '1996-12-24', '1976-12-25', '1976-12-24', '1971-12-25', '1971-12-24', '1950-01-01'].map(on),
    ['Under 20', '20 to 29', '20 to 29', '30 to 39', '40 to 49', '50 to 54', '50 to 54', '55 and over', '55 and over']);
});
test('shows who bought the player, until the sale is undone', async () => {
  const d = await pool(2);
  assert.equal((await draw(d, 0)).shown[0].team, null);
  await call(sellPlayer, d, '?id=2', { team: 1, points: 7500 });
  assert.deepEqual((await show(d)).shown[0].team, { id: 1, name: 'Team', points: 7500, icon: false, retained: false });
  await call(undoSale, d, '?id=2');
  assert.equal((await show(d)).shown[0].team, null);
  assert.deepEqual((await (await call(restartAuction, d)).json()).waiting, ['Player 2']);
});
test('a retained owner is not drawn, and an owner who is not retained is', async () => {
  const d = await pool(3);
  await call(createTeam, d, '', { name: 'Other', owners: [{ name: 'Two', player: 2, retain: true }, { name: 'Three', player: 3 }] });
  assert.deepEqual((await show(d)).waiting, ['Player 3']);
});
