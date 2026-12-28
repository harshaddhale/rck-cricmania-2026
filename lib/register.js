import { randomUUID } from 'node:crypto';
import { today } from './age.js';
import { titleCase } from './names.js';
import { GROUPS, ICONS, groupOf, seniorBornBy } from './rules.js';
import { withTables } from './tables.js';

export const OPTIONS = {
  gender: ['Male', 'Female'],
  membership: ['Rotarian', 'Rotaractor', 'Ann'],
  style: ['Batsman', 'Bowler', 'All Rounder'],
  size: ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'],
};

// Samples are the players and teams numbered above this. They skip the normal numbering, so they never use up
// a real registration number, and can be removed together.
export const SAMPLES_FROM = 900000;
export const regNo = id => id > SAMPLES_FROM ? 'SAMPLE-' + String(id - SAMPLES_FROM).padStart(2, '0') : 'CM26-' + String(id).padStart(3, '0');

const no = message => ({ ok: false, message });

/** The part of the photo to show, as [x, y, width, height] fractions of it. See public/faces/framing.js. */
export const isCrop = c => Array.isArray(c) && c.length === 4 && c.every(n => Number.isFinite(n) && n >= 0 && n <= 1) &&
  c[2] > 0 && c[3] > 0 && c[0] + c[2] < 1.001 && c[1] + c[3] < 1.001;

export function toJpeg(dataUrl) {
  const prefix = 'data:image/jpeg;base64,';
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(prefix)) return null;
  const bytes = Buffer.from(dataUrl.slice(prefix.length), 'base64');
  return bytes[0] === 0xff && bytes[1] === 0xd8 ? bytes : null;
}

/** A name and date of birth, checked. The admin can correct these two later (editPlayer in players.js). */
export function cleanPerson(input) {
  const p = { name: titleCase(String(input?.name ?? '').replace(/\s+/g, ' ').trim()), dob: String(input?.dob ?? '') };
  if (p.name.length < 2 || p.name.length > 80 || p.name.includes('\0')) return { error: "Please enter the player's full name." };
  const d = new Date(p.dob + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.dob) || isNaN(d) || d.toISOString().slice(0, 10) !== p.dob ||
      d > new Date() || d.getUTCFullYear() < 1920) return { error: 'Please check the date of birth.' };
  return p;
}

export function clean(input) {
  input = input && typeof input === 'object' ? input : {};
  const p = cleanPerson(input);
  if (p.error) return p;
  p.whatsapp = String(input.whatsapp ?? '');
  if (!/^\d{10}$/.test(p.whatsapp)) return { error: 'The WhatsApp number must have 10 digits.' };
  for (const key in OPTIONS) {
    if (!OPTIONS[key].includes(input[key])) return { error: 'Please choose an option for every question.' };
    p[key] = input[key];
  }
  p.photo = toJpeg(input.photo);
  p.payment = toJpeg(input.payment);
  if (!p.photo) return { error: "Please add the player's photo again." };
  // The refresh is for forms opened while cash was offered, which may not be showing the screenshot box.
  if (!p.payment) return { error: "Please add the payment screenshot. If you can't see where to add it, refresh the page." };
  p.crop = isCrop(input.crop) ? JSON.stringify(input.crop) : null; // without one, the admin page works it out later
  return p;
}

// The icon players' places are kept with the open ones, whatever their age, because the admin marks them after they register.
const mostOf = g => g.most + (g.key === 'open' ? ICONS : 0);
// How many places are taken in each group, otherwise by the same rule as groupOf. Samples don't take real places.
const counts = (sql, date) => sql`SELECT CASE WHEN gender = 'Female' THEN 'female' WHEN dob <= ${seniorBornBy(date)} AND NOT icon_player THEN 'senior' ELSE 'open' END AS key, count(*)::int AS n
  FROM players WHERE id <= ${SAMPLES_FROM} GROUP BY 1`;

/** The groups that take no more players, for the form. It is public, so it doesn't say how many have registered. */
export async function fullGroups({ sql }) {
  const rows = await withTables(sql, () => counts(sql, today()));
  return GROUPS.filter(g => rows.find(r => r.key === g.key)?.n >= mostOf(g)).map(({ key, who }) => ({ key, who }));
}

/** Same name and number means the same player. Families may share one number. A group that has reached its most players takes no more. */
export async function register(input, { sql, put, del }) {
  const p = clean(input);
  if (p.error) return no(p.error);
  const key = p.name.toLowerCase();
  const existing = async () => {
    const [row] = await sql`SELECT id FROM players WHERE whatsapp = ${p.whatsapp} AND name_key = ${key}`;
    return row && no(`This player is already registered with this WhatsApp number. The registration number is ${regNo(row.id)}.`);
  };

  const date = today(), group = GROUPS.find(g => g.key === groupOf(p, date));
  const full = { ...no(`Registration is full for ${group.who}. If you have already paid, please contact the organisers.`), full: true };

  const found = await withTables(sql, existing);
  if (found) return found;
  if ((await fullGroups({ sql })).some(g => g.key === group.key)) return full;

  const id = randomUUID();
  const photo = `photos/${id}.jpg`, payment = `payments/${id}.jpg`;
  const paths = [photo, payment];
  const store = { access: 'private', contentType: 'image/jpeg' };
  try {
    await Promise.all([put(photo, p.photo, store), put(payment, p.payment, store)]);
    // The lock makes people who register at the same moment take turns, so that only one gets the last place.
    const [, [row]] = await withTables(sql, () => sql.transaction(tx => [tx`SELECT pg_advisory_xact_lock(202627)`, tx`INSERT INTO players (name, name_key, dob, gender, whatsapp, membership, style, size, photo, payment, payment_mode, crop)
      SELECT ${p.name}, ${key}, ${p.dob}, ${p.gender}, ${p.whatsapp}, ${p.membership}, ${p.style}, ${p.size}, ${photo}, ${payment}, 'Online', ${p.crop}::jsonb
      WHERE ${mostOf(group)} > (SELECT count(*) FROM players WHERE id <= ${SAMPLES_FROM} AND
        CASE WHEN gender = 'Female' THEN 'female' WHEN dob <= ${seniorBornBy(date)} AND NOT icon_player THEN 'senior' ELSE 'open' END = ${group.key})
      ON CONFLICT (whatsapp, name_key) DO NOTHING RETURNING id`]));
    if (row) return { ok: true, regNo: regNo(row.id), name: p.name };
  } catch (err) {
    await del(paths).catch(() => {});
    throw err;
  }
  await del(paths).catch(() => {});
  return await existing() ?? full;
}
