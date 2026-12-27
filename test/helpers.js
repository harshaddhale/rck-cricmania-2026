import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { signIn } from '../lib/session.js';

export const jpeg = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64');
export const ok = { name: 'Asha  Patil', dob: '1990-05-14', gender: 'Female', whatsapp: '9876543210', membership: 'Ann', style: 'All Rounder', size: '3XL', photo: jpeg, payment: jpeg };
export const man = { ...ok, gender: 'Male', membership: 'Rotarian' }; // icon players can only be men
export function setup() {
  const db = new PGlite(), files = new Map();
  const sql = async (...a) => (await db.sql(...a)).rows;
  sql.transaction = queries => db.transaction(t => Promise.all(queries(async (...a) => (await t.sql(...a)).rows))); // like the one in @neondatabase/serverless
  return { files, password: 'p:w', sql,
    put: async (n, b, o) => { assert.equal(o.access, 'private'); files.set(n, b); },
    del: async l => l.forEach(n => files.delete(n)),
    get: async n => files.has(n) ? { statusCode: 200, stream: files.get(n) } : null };
}
/** Puts players in a team directly, for tests that aren't about how they got there. */
export const join = async (d, team, ids) => { for (const id of ids) await d.sql`INSERT INTO team_players (player_id, team_id) VALUES (${id}, ${team})`; };
/** Marks players as icon players directly, for tests that aren't about that. */
export const mark = async (d, ...ids) => { for (const id of ids) await d.sql`UPDATE players SET icon_player = true WHERE id = ${id}`; };
export const ask = (q, cookie, method = 'GET') => new Request('http://x/api/players' + q, { method, headers: cookie ? { cookie } : {} });
export const login = password => signIn(new Request('http://x/api/session', { method: 'POST', body: JSON.stringify({ password }) }), 'p:w');
