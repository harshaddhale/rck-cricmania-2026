import test from 'node:test';
import assert from 'node:assert/strict';
import { listMembers } from '../lib/members.js';
import { register } from '../lib/register.js';
import { addSamples } from '../lib/samples.js';
import { ok, setup, ask, login } from './helpers.js';

const list = async d => (await listMembers(new Request('http://x/api/members'), d)).json();

test('anyone can see the members, with only their CM number, name and player type', async () => {
  const d = setup();
  assert.deepEqual(await list(d), { members: [] });
  await register(ok, d);
  await register({ ...ok, name: 'Ravi', style: 'Bowler' }, d);
  assert.deepEqual(await list(d), { members: [
    { cmNo: 'CM26-001', name: 'Asha Patil', type: 'All Rounder' }, { cmNo: 'CM26-002', name: 'Ravi', type: 'Bowler' }] });
});
test('sample players are not shown to the public', async () => {
  const d = setup(), cookie = (await login('p:w')).headers.get('set-cookie').split(';')[0];
  assert.equal((await addSamples(ask('', cookie, 'POST'), d)).status, 200);
  assert.deepEqual(await list(d), { members: [] });
});
