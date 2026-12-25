import { tidyNames } from './names.js';
import { regNo, SAMPLES_FROM } from './register.js';
import { withTables } from './tables.js';

/** The public list behind /members. Anyone can read it, so it holds only these three details, and leaves out the samples. */
export async function listMembers(request, { sql }) {
  const rows = await withTables(sql, () => sql`SELECT id, name, style FROM players WHERE id <= ${SAMPLES_FROM} ORDER BY id`);
  await tidyNames(sql, rows);
  // Vercel may repeat an answer for 30 seconds, so that many visitors at once don't each reach the database.
  return Response.json({ members: rows.map(r => ({ cmNo: regNo(r.id), name: r.name, type: r.style })) },
    { headers: { 'cache-control': 'public, max-age=0, s-maxage=30', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' } });
}
