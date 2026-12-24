import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from '../lib/register.js';
import { listPlayers, framePlayer, deletePlayer } from '../lib/players.js';
import { signIn } from '../lib/session.js';
import { ok, setup, ask, login } from './helpers.js';

test('saves, numbers, and refuses the same player twice', async () => {
  const d = setup();
  assert.deepEqual(await register(ok, d), { ok: true, regNo: 'CM26-001' });
  assert.match((await register({ ...ok, name: 'asha patil' }, d)).message, /CM26-001/);
  assert.equal((await register({ ...ok, name: 'Ravi Patil' }, d)).regNo, 'CM26-002');
  assert.equal(d.files.size, 4);
});
test('two taps at once save one player and leave no stray pictures', async () => {
  const d = setup();
  const r = await Promise.all([register(ok, d), register(ok, d)]);
  assert.equal(r.filter(x => x.ok).length, 1);
  assert.equal(d.files.size, 2);
});
test('a failed upload saves nothing', async () => {
  const d = setup();
  const put = d.put;
  await assert.rejects(register(ok, { ...d, put: (n, ...a) => n.startsWith('payments') ? Promise.reject(new Error('down')) : put(n, ...a) }));
  assert.equal((await register(ok, d)).ok, true);
});
test('refuses bad input', async () => {
  const d = setup();
  for (const bad of [null, 'x', { ...ok, name: 'A' }, { ...ok, dob: '2020-02-31' }, { ...ok, dob: '2999-01-01' }, { ...ok, whatsapp: '123' },
    { ...ok, size: '9XL' }, { ...ok, gender: '' }, { ...ok, photo: 'data:image/svg+xml;base64,AAAA' }, { ...ok, payment: '' }, { ...ok, paymentMode: '' }, { ...ok, paymentMode: 'Card' }])
    assert.equal((await register(bad, d)).ok, false);
  assert.equal(d.files.size, 0);
});
test('cash needs no screenshot, and shows in the list and download', async () => {
  const d = setup(), cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
  assert.equal((await register({ ...ok, paymentMode: 'Cash' }, d)).ok, true); // a leftover screenshot is ignored
  assert.equal((await register({ ...ok, name: 'Ravi', paymentMode: 'Cash', payment: '' }, d)).ok, true);
  const { paymentMode, ...older } = ok;
  assert.equal((await register({ ...older, name: 'Older form' }, d)).ok, true);
  assert.equal(d.files.size, 4);
  const { players } = await (await listPlayers(ask('', cookie), d)).json();
  assert.deepEqual(players.map(p => [p.payment_mode, !!p.payment]), [['Online', true], ['Cash', false], ['Cash', false]]);
  assert.match(await (await listPlayers(ask('?csv', cookie), d)).text(), /"Ravi".*"Cash"/);
  assert.equal((await deletePlayer(ask('?id=1', cookie, 'DELETE'), d)).status, 200);
  assert.equal(d.files.size, 3);
});
test('photo framing is saved with the player, or later by the admin', async () => {
  const d = setup(), cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
  await register({ ...ok, crop: [0.1, 0, 0.5, 0.375] }, d);
  await register({ ...ok, name: 'Ravi', crop: [0.9, 0, 0.5, 0.5] }, d); // outside the photo, so ignored
  const crops = async () => (await (await listPlayers(ask('', cookie), d)).json()).players.map(p => p.crop);
  assert.deepEqual(await crops(), [null, [0.1, 0, 0.5, 0.375]]);
  const save = async (id, crop, c = cookie) => (await framePlayer(new Request('http://x/api/players?id=' + id, { method: 'PATCH', headers: c ? { cookie: c } : {}, body: JSON.stringify({ crop }) }), d)).status;
  assert.equal(await save(2, [0, 0, 1, 0.75], null), 401);
  for (const bad of [null, 'x', [0, 0, 0, 1], [0, 0, 1], [0, 0, 1, '1'], [-1, 0, 1, 1]]) assert.equal(await save(2, bad), 400);
  assert.equal(await save(99, [0, 0, 1, 0.75]), 404);
  assert.equal(await save(2, [0, 0, 1, 0.75]), 200);
  assert.deepEqual(await crops(), [[0, 0, 1, 0.75], [0.1, 0, 0.5, 0.375]]);
});
test('players saved before cash was offered show as Online', async () => {
  for (const first of ['list', 'register']) {
    const d = setup(), cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
    await register(ok, d);
    await d.sql`ALTER TABLE players DROP COLUMN crop, DROP COLUMN payment_mode, ALTER COLUMN payment SET NOT NULL`;
    if (first === 'list') await listPlayers(ask('', cookie), d);
    assert.equal((await register({ ...ok, name: 'Ravi', paymentMode: 'Cash' }, d)).regNo.slice(0, 5), 'CM26-');
    const { players } = await (await listPlayers(ask('', cookie), d)).json();
    assert.deepEqual(players.map(p => p.payment_mode), ['Cash', 'Online']);
    assert.equal(d.files.size, 3);
  }
});
test('sign-in needs the right password and an unexpired, untampered cookie', async () => {
  const d = setup();
  assert.equal((await login('nope')).status, 401);
  assert.equal((await signIn(new Request('http://x', { method: 'POST', body: '{"password":""}' }), undefined)).status, 503);
  const header = (await login('p:w')).headers.get('set-cookie');
  assert.match(header, /HttpOnly; Secure; SameSite=Strict/);
  const cookie = header.split(';')[0], [name, value] = cookie.split('='), [exp, mac] = value.split('.');
  assert.equal((await listPlayers(ask('', cookie), d)).status, 200);
  for (const bad of [undefined, name + '=', `${name}=${Number(exp) + 1}.${mac}`, `${name}=1.${mac}`])
    assert.equal((await listPlayers(ask('', bad), d)).status, 401);
  assert.equal((await listPlayers(ask('', cookie), { ...d, password: 'changed' })).status, 401);
  assert.equal((await listPlayers(ask('', cookie), { ...d, password: undefined })).status, 401);
});
test('admin can list, download, see pictures and delete', async () => {
  const d = setup(), cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
  await register({ ...ok, name: '=<b>Asha' }, d);
  await register({ ...ok, name: 'Ravi' }, d);
  const { players } = await (await listPlayers(ask('', cookie), d)).json();
  assert.deepEqual(players.map(p => p.regNo), ['CM26-002', 'CM26-001']);
  assert.ok((await (await listPlayers(ask('?csv', cookie), d)).text()).includes(`"'=<b>Asha"`));
  const q = '?file=' + players[0].photo;
  assert.equal((await listPlayers(ask(q), d)).status, 401);
  assert.equal((await listPlayers(ask(q, cookie), d)).headers.get('content-type'), 'image/jpeg');
  assert.equal((await listPlayers(ask('?file=../x', cookie), d)).status, 404);

  assert.equal((await deletePlayer(ask('?id=1', undefined, 'DELETE'), d)).status, 401);
  assert.equal(d.files.size, 4);
  for (const id of ['', '0', 'x', '1 OR 1=1', '99']) assert.equal((await deletePlayer(ask('?id=' + encodeURIComponent(id), cookie, 'DELETE'), d)).status, 404);
  assert.equal((await deletePlayer(ask('?id=1', cookie, 'DELETE'), d)).status, 200);
  assert.equal(d.files.size, 2);
  assert.deepEqual((await (await listPlayers(ask('', cookie), d)).json()).players.map(p => p.name), ['Ravi']);
  assert.equal((await register({ ...ok, name: 'New' }, d)).regNo, 'CM26-003'); // numbers are never reused
});
