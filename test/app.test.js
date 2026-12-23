import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { register } from '../lib/register.js';
import { listPlayers, deletePlayer } from '../lib/players.js';
import { signIn } from '../lib/session.js';

const jpeg = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64');
const ok = { name: 'Asha  Patil', dob: '1990-05-14', gender: 'Female', whatsapp: '9876543210', membership: 'Ann', style: 'All Rounder', size: '3XL', photo: jpeg, payment: jpeg };
function setup() {
  const db = new PGlite(), files = new Map();
  return { files, password: 'p:w', sql: async (...a) => (await db.sql(...a)).rows,
    put: async (n, b, o) => { assert.equal(o.access, 'private'); files.set(n, b); },
    del: async l => l.forEach(n => files.delete(n)),
    get: async n => files.has(n) ? { statusCode: 200, stream: files.get(n) } : null };
}
const ask = (q, cookie, method = 'GET') => new Request('http://x/api/players' + q, { method, headers: cookie ? { cookie } : {} });
const login = password => signIn(new Request('http://x/api/session', { method: 'POST', body: JSON.stringify({ password }) }), 'p:w');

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
    { ...ok, size: '9XL' }, { ...ok, gender: '' }, { ...ok, photo: 'data:image/svg+xml;base64,AAAA' }, { ...ok, payment: '' }])
    assert.equal((await register(bad, d)).ok, false);
  assert.equal(d.files.size, 0);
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
