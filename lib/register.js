import { randomUUID } from 'node:crypto';

export const OPTIONS = {
  gender: ['Male', 'Female'],
  membership: ['Rotarian', 'Rotaractor', 'Ann', 'RSSK Staff'],
  style: ['Batsman', 'Bowler', 'All Rounder'],
  size: ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'],
};

export const regNo = id => 'CM26-' + String(id).padStart(3, '0');

const no = message => ({ ok: false, message });

function toJpeg(dataUrl) {
  const prefix = 'data:image/jpeg;base64,';
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(prefix)) return null;
  const bytes = Buffer.from(dataUrl.slice(prefix.length), 'base64');
  return bytes[0] === 0xff && bytes[1] === 0xd8 ? bytes : null;
}

export function clean(input) {
  input = input && typeof input === 'object' ? input : {};
  const p = {
    name: String(input.name ?? '').replace(/\s+/g, ' ').trim(),
    dob: String(input.dob ?? ''),
    whatsapp: String(input.whatsapp ?? ''),
  };
  if (p.name.length < 2 || p.name.length > 80 || p.name.includes('\0')) return { error: "Please enter the player's full name." };
  const d = new Date(p.dob + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.dob) || isNaN(d) || d.toISOString().slice(0, 10) !== p.dob ||
      d > new Date() || d.getUTCFullYear() < 1920) return { error: 'Please check the date of birth.' };
  if (!/^\d{10}$/.test(p.whatsapp)) return { error: 'The WhatsApp number must have 10 digits.' };
  for (const key in OPTIONS) {
    if (!OPTIONS[key].includes(input[key])) return { error: 'Please choose an option for every question.' };
    p[key] = input[key];
  }
  p.photo = toJpeg(input.photo);
  p.payment = toJpeg(input.payment);
  if (!p.photo) return { error: "Please add the player's photo again." };
  if (!p.payment) return { error: 'Please add the payment screenshot again.' };
  return p;
}

/** Creates the table the first time it is needed. */
export async function withTable(sql, query) {
  try {
    return await query();
  } catch (err) {
    if (err.code !== '42P01') throw err; // 42P01: table does not exist
    try {
      await sql`CREATE TABLE IF NOT EXISTS players (
        id serial PRIMARY KEY,
        registered_at timestamptz NOT NULL DEFAULT now(),
        name text NOT NULL,
        name_key text NOT NULL,
        dob text NOT NULL,
        gender text NOT NULL,
        whatsapp text NOT NULL,
        membership text NOT NULL,
        style text NOT NULL,
        size text NOT NULL,
        photo text NOT NULL,
        payment text NOT NULL,
        UNIQUE (whatsapp, name_key)
      )`;
    } catch (e) {
      if (!['23505', '42P07'].includes(e.code)) throw e; // another request created it first
    }
    return query();
  }
}

/** Same name and number means the same player. Families may share one number. */
export async function register(input, { sql, put, del }) {
  const p = clean(input);
  if (p.error) return no(p.error);
  const key = p.name.toLowerCase();
  const existing = async () => {
    const [row] = await sql`SELECT id FROM players WHERE whatsapp = ${p.whatsapp} AND name_key = ${key}`;
    return row && no(`This player is already registered with this WhatsApp number. The registration number is ${regNo(row.id)}.`);
  };

  const found = await withTable(sql, existing);
  if (found) return found;

  const id = randomUUID();
  const photo = `photos/${id}.jpg`, payment = `payments/${id}.jpg`;
  const store = { access: 'private', contentType: 'image/jpeg' };
  try {
    await Promise.all([put(photo, p.photo, store), put(payment, p.payment, store)]);
    const [row] = await sql`INSERT INTO players (name, name_key, dob, gender, whatsapp, membership, style, size, photo, payment)
      VALUES (${p.name}, ${key}, ${p.dob}, ${p.gender}, ${p.whatsapp}, ${p.membership}, ${p.style}, ${p.size}, ${photo}, ${payment})
      ON CONFLICT (whatsapp, name_key) DO NOTHING RETURNING id`;
    if (row) return { ok: true, regNo: regNo(row.id) };
  } catch (err) {
    await del([photo, payment]).catch(() => {});
    throw err;
  }
  await del([photo, payment]).catch(() => {});
  return existing();
}
