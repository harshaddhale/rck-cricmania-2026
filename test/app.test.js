import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { register } from '../lib/register.js';
import { players } from '../lib/players.js';

const jpeg = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64');
const ok = { name: 'Asha  Patil', dob: '1990-05-14', gender: 'Female', whatsapp: '9876543210', membership: 'Ann', style: 'All Rounder', size: '3XL', photo: jpeg, payment: jpeg };
function setup() {
  const db = new PGlite(), files = new Map();
  return { files, password: 'p:w', sql: async (...a) => (await db.sql(...a)).rows,
    put: async (n, b, o) => { assert.equal(o.access, 'private'); files.set(n, b); },
    del: async l => l.forEach(n => files.delete(n)),
    get: async n => files.has(n) ? { statusCode: 200, stream: files.get(n) } : null };
}
const ask = (q, pw) => new Request('http://x/api/players' + q, { headers: pw ? { authorization: 'Basic ' + Buffer.from('me:' + pw).toString('base64') } : {} });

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
test('organiser list needs the password, escapes names and serves pictures', async () => {
  const d = setup();
  assert.equal((await players(ask('', 'p:w'), d)).status, 200); // before any registration
  await register({ ...ok, name: '=<b>Asha' }, d);
  assert.equal((await players(ask(''), d)).status, 401);
  assert.equal((await players(ask('', 'nope'), d)).status, 401);
  assert.equal((await players(ask('', 'x'), { ...d, password: undefined })).status, 401);
  const html = await (await players(ask('', 'p:w'), d)).text();
  assert.ok(html.includes('=&#60;b&#62;Asha') && !html.includes('<b>'));
  assert.ok((await (await players(ask('?csv', 'p:w'), d)).text()).includes(`"'=<b>Asha"`));
  const file = [...d.files.keys()][0];
  assert.equal((await players(ask('?file=' + file), d)).status, 401);
  assert.equal((await players(ask('?file=' + file, 'p:w'), d)).headers.get('content-type'), 'image/jpeg');
  assert.equal((await players(ask('?file=../x', 'p:w'), d)).status, 404);
});
