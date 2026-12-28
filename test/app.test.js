import test from 'node:test';
import assert from 'node:assert/strict';
import { fullGroups, register } from '../lib/register.js';
import { listPlayers, framePlayer, editPlayer, replacePhoto, deletePlayer } from '../lib/players.js';
import { signIn } from '../lib/session.js';
import { listMembers } from '../lib/members.js';
import { titleCase } from '../lib/names.js';
import { jpeg, ok, man, setup, ask, login } from './helpers.js';

test('saves, numbers, and refuses the same player twice', async () => {
  const d = setup();
  assert.deepEqual(await register(ok, d), { ok: true, regNo: 'CM26-001', name: 'Asha Patil' });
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
test('a full category takes no more players, and the others still do', async () => {
  const d = setup(), cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
  const senior = { ...man, dob: '1960-01-01' };
  const fill = (n, p, from) => d.sql`INSERT INTO players (id, name, name_key, dob, gender, whatsapp, membership, style, size, photo, payment_mode)
    SELECT ${from}::int + i, 'P', 'p' || i, ${p.dob}, ${p.gender}, ${String(from)}, 'Rotarian', 'Bowler', 'M', 'x', 'Online' FROM generate_series(1, ${n}::int) i`;
  assert.deepEqual(await fullGroups(d), []);
  await fill(15, senior, 1000); await fill(55, man, 2000); await fill(23, ok, 3000);
  await fill(30, senior, 900000); // samples don't take real places
  assert.deepEqual(await fullGroups(d), []);
  // Two people go for each last place at the same moment.
  for (const [p, who] of [[senior, 'men older than 46'], [{ ...man, whatsapp: '9000000002' }, 'men aged 46 or under'], [{ ...ok, whatsapp: '9000000003' }, 'women']]) {
    const before = d.files.size, r = await Promise.all(['One Person', 'Two Person'].map(name => register({ ...p, name }, d)));
    assert.equal(r.filter(x => x.ok).length, 1);
    assert.match(r.find(x => !x.ok).message, new RegExp(`^Registration is full for ${who}\\.`));
    assert.equal(d.files.size, before + 2); // no stray pictures
    assert.ok((await fullGroups(d)).some(g => g.who === who));
    assert.match((await register({ ...p, name: r.find(x => x.ok).name }, d)).message, /already registered/);
  }
  const [{ id }] = await d.sql`SELECT id FROM players WHERE dob = '1960-01-01' AND id < 900000 LIMIT 1`;
  assert.equal((await deletePlayer(ask('?id=' + id, cookie, 'DELETE'), d)).status, 200);
  assert.deepEqual((await fullGroups(d)).map(g => g.key), ['female', 'open']);
  assert.equal((await register({ ...senior, name: 'Takes The Place' }, d)).ok, true);
  // An icon player over 46 isn't one of the 16, and takes one of the 56 places for icon players and men aged 46 or under.
  await d.sql`UPDATE players SET icon_player = true WHERE id IN (2001, 2002)`;
  assert.deepEqual((await fullGroups(d)).map(g => g.key), ['female', 'senior', 'open']);
  await d.sql`UPDATE players SET icon_player = true WHERE id = (SELECT min(id) FROM players WHERE dob = '1960-01-01')`;
  assert.equal((await register({ ...senior, name: 'Seventeenth' }, d)).ok, true);
  assert.match((await register({ ...senior, name: 'Eighteenth' }, d)).message, /^Registration is full/);
  await d.sql`DELETE FROM players WHERE id = 2003`; // the icon player over 46 still fills the 56
  assert.deepEqual((await fullGroups(d)).map(g => g.key), ['female', 'senior', 'open']);
  await d.sql`DELETE FROM players WHERE id = 2004`;
  assert.deepEqual((await fullGroups(d)).map(g => g.key), ['female', 'senior']);
});
test('the admin can correct a name and date of birth', async () => {
  const d = setup(), cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
  await register(man, d); await register({ ...man, name: 'Ravi Patil' }, d);
  const edit = async (id, body, c = cookie) => { const r = await editPlayer(new Request('http://x/api/players?id=' + id, { method: 'POST', headers: { cookie: c }, body: JSON.stringify(body) }), d); return [r.status, await r.json()]; };
  assert.equal((await edit(1, { name: 'Asha', dob: '1980-01-25' }, 'x=1'))[0], 401);
  assert.deepEqual(await edit(1, { name: ' laxman  biyani ', dob: '1960-01-25' }), [200, { ok: true, name: 'Laxman Biyani', dob: '1960-01-25', category: '46+' }]);
  for (const bad of [null, { name: 'A', dob: '1980-01-25' }, { name: 'Asha', dob: '1980-02-31' }, { name: 'Asha', dob: '25/01/1980' }]) assert.equal((await edit(1, bad))[0], 400);
  assert.equal((await edit(99, { name: 'Asha', dob: '1980-01-25' }))[0], 404);
  assert.equal((await edit(1, { name: 'ravi patil', dob: '1980-01-25' }))[0], 409); // same number and name as player 2
  assert.deepEqual(await d.sql`SELECT name, name_key, dob, gender FROM players WHERE id = 1`, [{ name: 'Laxman Biyani', name_key: 'laxman biyani', dob: '1960-01-25', gender: 'Male' }]);
});
test('names are saved in Title Case, and initials are kept', async () => {
  for (const [typed, saved] of [['SUBHASH G KUTTE', 'Subhash G Kutte'], ['nilesh kutte', 'Nilesh Kutte'], ['Rtn Ashish Bhosale', 'Rtn Ashish Bhosale'], ['RTN DR OM RAUT', 'Rtn Dr Om Raut'],
    ['sk sharma', 'SK Sharma'], ['AB Patil', 'AB Patil'], ['a.b. PATIL', 'A.B. Patil'], ["JOEL D'SOUZA", "Joel D'Souza"], ['Ian McDonald', 'Ian McDonald'], ['anne-marie', 'Anne-Marie'], ['हर्षद ढाले', 'हर्षद ढाले']])
    assert.equal(titleCase(typed), saved);
  const d = setup();
  assert.equal((await register({ ...ok, name: ' MANISH  harlalka ' }, d)).name, 'Manish Harlalka');
  assert.match((await register({ ...ok, name: 'Manish Harlalka' }, d)).message, /already registered/);
});
test('names saved before that are converted when the public or admin list opens', async () => {
  const cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
  for (const open of [d => listMembers(new Request('http://x/api/members'), d), d => listPlayers(ask('', cookie), d)]) {
    const d = setup();
    await register(ok, d);
    await d.sql`UPDATE players SET name = 'ASHA PATIL'`;
    assert.match(await (await open(d)).text(), /"Asha Patil"/);
    assert.deepEqual(await d.sql`SELECT name, name_key FROM players`, [{ name: 'Asha Patil', name_key: 'asha patil' }]);
  }
});
test('refuses bad input', async () => {
  const d = setup();
  for (const bad of [null, 'x', { ...ok, name: 'A' }, { ...ok, dob: '2020-02-31' }, { ...ok, dob: '2999-01-01' }, { ...ok, whatsapp: '123' },
    { ...ok, size: '9XL' }, { ...ok, gender: '' }, { ...ok, membership: 'RSSK Staff' }, { ...ok, photo: 'data:image/svg+xml;base64,AAAA' }, { ...ok, payment: '' }, { ...ok, payment: '', paymentMode: 'Cash' }])
    assert.equal((await register(bad, d)).ok, false);
  assert.equal(d.files.size, 0);
});
test('players who chose cash while it was offered stay listed, and can be deleted', async () => {
  const d = setup(), cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
  await register(ok, d);
  await d.sql`UPDATE players SET payment = NULL, payment_mode = 'Cash'`;
  assert.equal((await (await listPlayers(ask('', cookie), d)).json()).players[0].payment, null);
  assert.equal((await deletePlayer(ask('?id=1', cookie, 'DELETE'), d)).status, 200);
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
test('admin can replace a photo with a turned copy', async () => {
  const d = setup(), cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
  await register(ok, d);
  const player = async () => (await (await listPlayers(ask('', cookie), d)).json()).players[0];
  const { photo: was, payment } = await player(), good = { was, photo: jpeg, crop: [0, 0, 1, 0.75] };
  const turn = (id, body, c = cookie) => replacePhoto(new Request('http://x/api/photo?id=' + id, { method: 'POST', headers: c ? { cookie: c } : {}, body: JSON.stringify(body) }), d);
  assert.equal((await turn(1, good, null)).status, 401);
  for (const bad of [null, { ...good, photo: 'x' }, { ...good, crop: null }, { ...good, was: undefined }, { ...good, was: 'samples/player-1.svg' }]) assert.equal((await turn(1, bad)).status, 400);
  for (const [id, body] of [[99, good], [1, { ...good, was: payment }]]) assert.equal((await turn(id, body)).status, 409);
  assert.deepEqual([...d.files.keys()].sort(), [was, payment].sort());
  const { photo } = await (await turn(1, good)).json(), now = await player();
  assert.notEqual(photo, was);
  assert.deepEqual([now.photo, now.crop], [photo, good.crop]);
  assert.deepEqual([...d.files.keys()].sort(), [photo, payment].sort());
  assert.equal((await turn(1, good)).status, 409); // already replaced
});
test('tables made by the first live version still work', async () => {
  for (const first of ['list', 'register']) {
    const d = setup(), cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
    await register(ok, d);
    await d.sql`ALTER TABLE players DROP COLUMN crop, DROP COLUMN payment_mode, ALTER COLUMN payment SET NOT NULL`;
    if (first === 'list') await listPlayers(ask('', cookie), d);
    assert.equal((await register({ ...ok, name: 'Ravi' }, d)).ok, true);
    assert.equal((await (await listPlayers(ask('', cookie), d)).json()).players.length, 2);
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
  await register({ ...ok, name: '=<b>asha' }, d);
  await register({ ...ok, name: 'Ravi' }, d);
  const { players } = await (await listPlayers(ask('', cookie), d)).json();
  assert.deepEqual(players.map(p => p.regNo), ['CM26-002', 'CM26-001']);
  assert.ok((await (await listPlayers(ask('?csv', cookie), d)).text()).includes(`"'=<b>asha"`));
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
